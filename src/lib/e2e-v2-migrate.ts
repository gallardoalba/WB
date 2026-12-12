/**
 * Integración C2.4: migración del dispositivo local y reconciliación con el
 * servidor.
 *
 * No cambia el camino de mensajes por sí solo: deja el estado v2 persistido y
 * las operaciones de publicación/OTK listas para que C2.5 active la escritura.
 * La migración corre bajo el lock de la cuenta; la persistencia es la atómica
 * de `indexedDbV2Store`.
 */
import { withLock } from "./e2e-locks";
import { newDeviceId } from "./e2e-v2-device";
import { revokeAccountDevice } from "./e2e-v2-server";
import {
  markOperationFailed,
  markOperationSent,
  newPendingOperation,
  newRecoveryState,
  retryRecovery,
  runRecovery,
} from "./e2e-recovery";
import {
  migrateDeviceState,
  type ContinuityProbe,
  type DeviceStateV1,
  type DeviceStateV2,
  type MigrationBackends,
  type MigrationNotice,
  type RecoveryState,
} from "./e2e-migration";
import { VerificationError, type DeviceApi } from "./e2e-v2-device";
import { StateRestoreError, type DeviceStoreV2 } from "./e2e-v2-idb";
import {
  bundleMessage,
  oneTimeKeyMessage,
  stateGenerationMessage,
} from "./e2e-v2-format";
import { RatchetError, type RatchetAccount, type SignedOneTimeKey } from "./e2e-ratchet";

type OwnDevice = Awaited<ReturnType<DeviceApi["ownDevices"]>>[number];

/**
 * El dispositivo local ya no sirve: el servidor no lo publica o publica otras
 * claves para él. Es un fallo de verificación, no un sobre roto.
 */
export class OwnDeviceError extends VerificationError {
  constructor(
    readonly reason: "device-not-published" | "identity-mismatch",
    message: string,
  ) {
    super(message);
  }
}

/** Se puede inyectar en pruebas para no depender de navigator.locks. */
export type MigrationLock = <T>(userId: string, run: () => Promise<T>) => Promise<T>;

export type ClientMigrationReason =
  | "no-device"
  | "device-not-published"
  | "account-import-failed"
  | "identity-mismatch"
  | "rollout-disabled"
  | "message-path-unavailable"
  | "recovery-blocked"
  | "state-restore"
  | "storage"
  | "internal";

export type ClientMigrationResult =
  | { ok: true; state: DeviceStateV2; notices: MigrationNotice[] }
  | {
      ok: false;
      reason: ClientMigrationReason;
      error?: string;
      recovery?: RecoveryState;
    };

class MigrationAbort extends Error {
  constructor(
    readonly reason: ClientMigrationReason,
    message: string,
    readonly recovery?: RecoveryState,
  ) {
    super(message);
  }
}

function failure(error: unknown, reason: ClientMigrationReason = "internal"): ClientMigrationResult {
  if (error instanceof MigrationAbort) {
    return { ok: false, reason: error.reason, error: error.message, recovery: error.recovery };
  }
  return {
    ok: false,
    reason,
    error: error instanceof Error ? error.message : "Error de migración.",
  };
}

function noticesFor(report: { receiveOnly: number; unverified: number }): MigrationNotice[] {
  const notices: MigrationNotice[] = [];
  if (report.receiveOnly > 0) {
    notices.push({
      kind: "receive-only",
      message:
        "Algunas sesiones antiguas solo pueden recibir; los mensajes nuevos abrirán una sesión nueva.",
    });
  }
  if (report.unverified > 0) {
    notices.push({
      kind: "sessions-unverified",
      message:
        "Algunas sesiones migradas no se han podido probar con el otro extremo; si fallan, se abrirá una nueva.",
    });
  }
  return notices;
}

async function verifyRemote(
  state: DeviceStateV1,
  api: DeviceApi,
  backends: MigrationBackends,
): Promise<void> {
  let account;
  try {
    account = await backends.libolm.unpickleAccount(state.account, state.pickleKey);
  } catch (error) {
    throw new MigrationAbort(
      "account-import-failed",
      error instanceof Error ? error.message : "No se pudo abrir la cuenta local.",
      newRecoveryState(state.deviceId),
    );
  }
  let keys: { identityKey: string; signingKey: string };
  try {
    keys = account.identityKeys();
  } finally {
    account.free();
  }
  const devices = await api.ownDevices(state.userId);
  const mine = devices.find((device) => device.deviceId === state.deviceId);
  if (!mine) {
    throw new MigrationAbort(
      "device-not-published",
      "El servidor ya no publica este dispositivo.",
      newRecoveryState(state.deviceId),
    );
  }
  if (mine.identityKey !== keys.identityKey || mine.signingKey !== keys.signingKey) {
    throw new MigrationAbort(
      "identity-mismatch",
      "La identidad local no coincide con la publicada.",
      newRecoveryState(state.deviceId),
    );
  }
}

/**
 * Persiste una recuperación pendiente para que sobreviva a una recarga.
 *
 * Si ya hay un estado v2 se conserva y se le añade `recovery`; si solo hay v1
 * se escribe el estado v2 mínimo con la cuenta libolm y las sesiones legacy.
 * Un fallo de persistencia no impide devolver la recuperación, que la interfaz
 * puede ofrecer igualmente.
 */
async function persistV2Recovery(
  store: DeviceStoreV2,
  userId: string,
  oldDeviceId: string,
  fallback?: DeviceStateV2,
): Promise<RecoveryState> {
  const recovery = newRecoveryState(oldDeviceId);
  let current: DeviceStateV2 | null = fallback ?? null;
  if (!current) {
    try {
      current = await store.load(userId);
    } catch {
      current = null;
    }
  }
  try {
    if (current) {
      if (current.recovery && current.recovery.state !== "completed") {
        return current.recovery;
      }
      await store.save({
        ...current,
        recovery,
        stateGeneration: current.stateGeneration + 1,
      });
      return recovery;
    }
    const v1 = await store.loadV1(userId);
    if (v1) {
      const { account, sessions, ...rest } = v1;
      await store.save({
        ...rest,
        stateVersion: 2,
        stateGeneration: 1,
        accounts: { libolm: account },
        sessions: {},
        legacySessions: sessions,
        recovery,
      });
    }
  } catch {
    // La recuperación se devuelve igualmente; sin persistencia no sobrevive a
    // una recarga, pero el fallo original no se oculta.
  }
  return recovery;
}

/**
 * Migra un dispositivo v1 y reconcilia sus OTK con el servidor.
 *
 * Si la cuenta no se puede importar o la identidad no coincide, devuelve
 * `recovery` con el estado inicial; no crea una identidad nueva por su cuenta.
 */
export async function migrateClientDevice(input: {
  userId: string;
  store: DeviceStoreV2;
  api: DeviceApi;
  backends: MigrationBackends;
  password?: string;
  code?: string;
  continuity?: ContinuityProbe;
  lock?: MigrationLock;
}): Promise<ClientMigrationResult> {
  const lock = input.lock ?? withLock;
  try {
    return await lock(input.userId, async () => {
      let migrated: DeviceStateV2 | null;
      try {
        migrated = await input.store.migrate(input.userId, async (v1) => {
          await verifyRemote(v1, input.api, input.backends);
          const result = await migrateDeviceState({
            state: v1,
            backends: input.backends,
            continuity: input.continuity,
          });
          if (!result.ok) {
            throw new MigrationAbort(
              result.reason,
              result.error ?? "No se pudo importar la cuenta.",
              newRecoveryState(v1.deviceId),
            );
          }
          return {
            ...result.state,
            notices: noticesFor(result.report),
          };
        });
      } catch (error) {
        const result = failure(error);
        if (!result.ok && error instanceof MigrationAbort && error.recovery) {
          await persistV2Recovery(
            input.store,
            input.userId,
            error.recovery.oldDeviceId,
          );
        }
        return result;
      }
      if (!migrated) return { ok: false as const, reason: "no-device" as const };
      let current: DeviceStateV2 = migrated;

      try {
        current = await reconcileStoredOneTimeKeys({
          state: current,
          api: input.api,
          backends: input.backends,
          store: input.store,
          password: input.password,
          code: input.code,
        });
      } catch (error) {
        if (error instanceof StateRestoreError) {
          // El servidor ya vio un estado más nuevo: restaurar aquí en silencio
          // haría retroceder el ratchet. Se falla cerrado y se deja preparada
          // una recuperación que sobrevive a la recarga.
          const recovery = await persistV2Recovery(
            input.store,
            input.userId,
            current.deviceId,
            current,
          );
          return {
            ok: false as const,
            reason: "state-restore" as const,
            error: error.message,
            recovery,
          };
        }
        if (error instanceof OwnDeviceError) {
          const recovery = await persistV2Recovery(
            input.store,
            input.userId,
            current.deviceId,
            current,
          );
          return {
            ok: false as const,
            reason: error.reason,
            error: error.message,
            recovery,
          };
        }
        if (error instanceof RatchetError) {
          // La cuenta vodozemac recién importada no se puede abrir: no es un
          // fallo de red y no se puede seguir como si nada. La recuperación
          // nueva no necesita la cuenta rota.
          const recovery = await persistV2Recovery(
            input.store,
            input.userId,
            current.deviceId,
            {
              ...current,
              accounts: { libolm: current.accounts.libolm },
            },
          );
          return {
            ok: false as const,
            reason: "storage" as const,
            error: error.message,
            recovery,
          };
        }
        // Fallo de red u otro: la migración ya está guardada. El aviso se
        // persiste sobre el estado realmente almacenado (que puede tener una
        // generación posterior a la de `current`).
        try {
          const stored = (await input.store.load(input.userId)) ?? current;
          const notice: MigrationNotice = {
            kind: "otk-pending",
            message:
              "El dispositivo se migró, pero no se pudieron reponer sus claves de un solo uso. Se reintentará.",
          };
          current = {
            ...stored,
            notices: [
              ...(stored.notices ?? []).filter((item) => item.kind !== "otk-pending"),
              notice,
            ],
            stateGeneration: stored.stateGeneration + 1,
          };
          await input.store.save(current);
        } catch {
          // La migración ya está guardada; el aviso no impide seguir.
        }
        void error;
      }
      return { ok: true as const, state: current, notices: current.notices ?? [] };
    });
  } catch (error) {
    return failure(error, "storage");
  }
}

/**
 * Reconcilia el estado v2 con el servidor: identidad propia, checkpoint de
 * generación, operaciones OTK pendientes y reposición.
 *
 * `persist: true` (migración/recuperación) guarda cada transición. En el camino
 * de mensajes (`persist: false`) solo se guarda el estado con la operación
 * pendiente antes de publicar; el llamador guarda el resultado final bajo el
 * mismo lock.
 *
 * Un fallo de red al consultar el dispositivo propio no bloquea el uso (se
 * devuelve el estado tal cual). Una identidad que no cuadra, un dispositivo
 * retirado o una generación del servidor más nueva fallan cerrado.
 */
export async function reconcileOneTimeKeys(input: {
  state: DeviceStateV2;
  account: RatchetAccount;
  api: DeviceApi;
  store: Pick<DeviceStoreV2, "save">;
  password?: string;
  code?: string;
  persist: boolean;
}): Promise<DeviceStateV2> {
  let state = input.state;
  const { account, api, store, persist } = input;
  const save = async (): Promise<void> => {
    state = {
      ...state,
      stateGeneration: state.stateGeneration + 1,
      accounts: { ...state.accounts, vodozemac: account.pickle(state.pickleKey) },
    };
    await store.save(state);
  };

  const previous = state.pendingOps?.find((operation) => operation.kind === "publish-otk");
  let pendingIds: string[] = [];
  if (previous) {
    try {
      const parsed = JSON.parse(previous.payload) as unknown;
      pendingIds = Array.isArray(parsed)
        ? parsed.filter((keyId): keyId is string => typeof keyId === "string")
        : [];
    } catch {
      pendingIds = [];
    }
  }

  let mine: OwnDevice | undefined;
  try {
    const devices = await api.ownDevices(state.userId, { usedKeyIds: pendingIds });
    mine = devices.find((device) => device.deviceId === state.deviceId);
  } catch {
    // Sin red no se puede reconciliar; no se toca el estado del ratchet.
    return state;
  }
  if (!mine) {
    throw new OwnDeviceError(
      "device-not-published",
      "El servidor ya no publica este dispositivo. Vuelve a activar el cifrado en «Mi cuenta».",
    );
  }
  const local = account.identityKeys();
  if (mine.identityKey !== local.identityKey || mine.signingKey !== local.signingKey) {
    throw new OwnDeviceError(
      "identity-mismatch",
      "El servidor publica otras claves para este dispositivo. No se usa el cifrado hasta verificar la cuenta.",
    );
  }
  if (mine.stateGeneration !== undefined && mine.stateGeneration > state.stateGeneration) {
    throw new StateRestoreError("El servidor tiene una generación más nueva que la local.");
  }

  if (previous) {
    // Si el servidor ya tiene alguna de las claves, la publicación llegó y se
    // confirman; si no, se descartan las locales para no reutilizar ninguna.
    account.markKeysAsPublished();
    const available = new Set(mine.oneTimeKeyIds ?? []);
    const used = new Set(mine.usedOneTimeKeyIds ?? []);
    const applied = pendingIds.some((keyId) => available.has(keyId) || used.has(keyId));
    state = {
      ...state,
      pendingOps: state.pendingOps?.filter((operation) => operation !== previous),
    };
    if (applied) {
      if (persist) await save();
      return state;
    }
  }

  if (mine.oneTimeKeys > 5) {
    if (persist && previous) await save();
    return state;
  }
  if (account.oneTimeKeys().length === 0) account.generateOneTimeKeys(20);
  const keys = account.oneTimeKeys();
  if (keys.length === 0) return state;
  const identity = account.identityKeys();
  const oneTimeKeys: SignedOneTimeKey[] = keys.map((key) => ({
    ...key,
    signature: account.sign(oneTimeKeyMessage(state.deviceId, key.keyId, key.key)),
  }));
  const signature = account.sign(
    bundleMessage(state.deviceId, identity.identityKey, identity.signingKey),
  );
  const operation = newPendingOperation({
    kind: "publish-otk",
    payload: JSON.stringify(oneTimeKeys.map((key) => key.keyId)),
    idempotencyKey: `${state.deviceId}:otk:${state.stateGeneration + 1}`,
  });
  state = {
    ...state,
    pendingOps: [...(state.pendingOps ?? []), markOperationSent(operation)],
  };
  // Antes de publicar: si se pierde la respuesta, la operación queda a medias y
  // la siguiente reconciliación confirma por keyId en vez de reutilizar claves.
  await save();
  try {
    await api.publish({
      deviceId: state.deviceId,
      identityKey: identity.identityKey,
      signingKey: identity.signingKey,
      signature,
      oneTimeKeys,
      stateGeneration: state.stateGeneration,
      stateSignature: account.sign(
        stateGenerationMessage(state.deviceId, state.stateGeneration),
      ),
      password: input.password,
      code: input.code,
    });
  } catch (error) {
    state = {
      ...state,
      pendingOps: (state.pendingOps ?? []).map((item) =>
        item.id === operation.id
          ? markOperationFailed(item, error instanceof Error ? error.message : "publish")
          : item,
      ),
    };
    if (persist) {
      await save();
      throw error;
    }
    // En el camino de mensajes una reposición fallida no puede impedir cifrar
    // o descifrar: la operación queda pendiente y se confirma/reintenta en la
    // siguiente reconciliación.
    return state;
  }
  account.markKeysAsPublished();
  state = {
    ...state,
    pendingOps: (state.pendingOps ?? []).filter((item) => item.id !== operation.id),
  };
  if (persist) await save();
  return state;
}

/** Abre la cuenta del estado v2, reconcilia y libera el handle. */
async function reconcileStoredOneTimeKeys(input: {
  state: DeviceStateV2;
  api: DeviceApi;
  backends: MigrationBackends;
  store: DeviceStoreV2;
  password?: string;
  code?: string;
}): Promise<DeviceStateV2> {
  const pickle = input.state.accounts.vodozemac;
  if (!pickle) return input.state;
  const account = await input.backends.vodozemac.unpickleAccount(pickle, input.state.pickleKey);
  try {
    return await reconcileOneTimeKeys({
      state: input.state,
      account,
      api: input.api,
      store: input.store,
      password: input.password,
      code: input.code,
      persist: true,
    });
  } finally {
    account.free();
  }
}


/**
 * Recupera una cuenta cuya migración no pudo conservar la identidad.
 *
 * Publish-before-revoke, persistencia antes de cada llamada de red y
 * reanudación: el estado v2 con `recovery` se guarda antes de publicar; si el
 * navegador se cierra, `runRecovery` continúa desde ahí.
 */
export async function recoverClientDevice(input: {
  userId: string;
  store: DeviceStoreV2;
  api: DeviceApi;
  backends: MigrationBackends;
  createAccount: () => Promise<RatchetAccount>;
  password?: string;
  code?: string;
  lock?: MigrationLock;
  revokeDevice?: (deviceId: string, password?: string, code?: string) => Promise<void>;
}): Promise<ClientMigrationResult> {
  const lock = input.lock ?? withLock;
  try {
    return await lock(input.userId, async () => {
      let account: RatchetAccount | null = null;
      let state: DeviceStateV2;
      let resuming = false;
      let existing: DeviceStateV2 | null = null;
      let loadError: unknown = null;
      try {
        existing = await input.store.load(input.userId);
      } catch (error) {
        // Un estado v1 hace que `load` falle a propósito; se intenta `loadV1`
        // antes de darlo por roto.
        loadError = error;
      }
      try {
        if (existing) {
          if (existing.recovery?.state === "completed") {
            return {
              ok: true as const,
              state: existing,
              notices: existing.notices ?? [],
            };
          }
          if (!existing.recovery) {
            return {
              ok: false as const,
              reason: "no-device" as const,
              error: "El dispositivo ya está migrado; no hay una recuperación pendiente.",
            };
          }
          state = existing;
          resuming = true;
          const pickle = existing.accounts.vodozemac;
          if (pickle) {
            account = await input.backends.vodozemac.unpickleAccount(
              pickle,
              existing.pickleKey,
            );
          }
          if (
            existing.recovery.state !== "pending" &&
            existing.recovery.state !== "blocked" &&
            !account
          ) {
            return {
              ok: false as const,
              reason: "storage" as const,
              error: "No se pudo abrir la identidad nueva de la recuperación.",
            };
          }
        } else {
          const v1 = await input.store.loadV1(input.userId);
          if (!v1) {
            if (loadError) return failure(loadError, "storage");
            return { ok: false as const, reason: "no-device" as const };
          }
          const { account: legacyAccount, sessions: legacySessions, ...rest } = v1;
          state = {
            ...rest,
            stateVersion: 2,
            stateGeneration: 1,
            accounts: { libolm: legacyAccount },
            sessions: {},
            legacySessions,
            recovery: newRecoveryState(v1.deviceId),
          };
        }
      } catch (error) {
        return failure(loadError ?? error, "storage");
      }

      const persist = async (recovery: typeof state.recovery): Promise<void> => {
        state = {
          ...state,
          recovery,
          stateGeneration: state.stateGeneration + 1,
          ...(account
            ? { accounts: { ...state.accounts, vodozemac: account.pickle(state.pickleKey) } }
            : {}),
        };
        await input.store.save(state);
      };

      const oldDeviceId = state.recovery!.oldDeviceId;
      let final: RecoveryState;
      try {
        final = await runRecovery(resuming ? retryRecovery(state.recovery!) : state.recovery!, {
          async createIdentity() {
            account?.free();
            account = await input.createAccount();
            const deviceId = newDeviceId();
            state = {
              ...state,
              deviceId,
              accounts: { ...state.accounts, vodozemac: account.pickle(state.pickleKey) },
            };
            return { newDeviceId: deviceId };
          },
          async publish() {
            if (!account) throw new Error("No hay identidad nueva.");
            const identity = account.identityKeys();
            if (account.oneTimeKeys().length === 0) account.generateOneTimeKeys(20);
            const oneTimeKeys: SignedOneTimeKey[] = account.oneTimeKeys().map(
              (key: { keyId: string; key: string }) => ({
                ...key,
                signature: account!.sign(
                  oneTimeKeyMessage(state.deviceId, key.keyId, key.key),
                ),
              }),
            );
            const signature = account.sign(
              bundleMessage(state.deviceId, identity.identityKey, identity.signingKey),
            );
            await input.api.publish({
              deviceId: state.deviceId,
              identityKey: identity.identityKey,
              signingKey: identity.signingKey,
              signature,
              oneTimeKeys,
              stateGeneration: state.stateGeneration,
              stateSignature: account.sign(
                stateGenerationMessage(state.deviceId, state.stateGeneration),
              ),
              password: input.password,
              code: input.code,
            });
            account.markKeysAsPublished();
            state = { ...state, published: true };
          },
          async revoke() {
            await (input.revokeDevice ?? revokeAccountDevice)(
              oldDeviceId,
              input.password,
              input.code,
            );
          },
          persist,
        });
      } finally {
        account?.free();
      }

      state = { ...state, recovery: final };
      if (final.state !== "completed") {
        return {
          ok: false as const,
          reason: "recovery-blocked" as const,
          error: final.lastError ?? "La recuperación no terminó.",
          recovery: final,
        };
      }
      return { ok: true as const, state, notices: state.notices ?? [] };
    });
  } catch (error) {
    return failure(error, "storage");
  }
}
