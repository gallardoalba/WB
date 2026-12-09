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
import type { DeviceApi } from "./e2e-v2-device";
import { StateRestoreError, type DeviceStoreV2 } from "./e2e-v2-idb";
import { bundleMessage, oneTimeKeyMessage } from "./e2e-v2-format";
import type { RatchetAccount, SignedOneTimeKey } from "./e2e-ratchet";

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
        return failure(error);
      }
      if (!migrated) return { ok: false as const, reason: "no-device" as const };

      const notices = [...(migrated.notices ?? [])];
      try {
        migrated = await reconcileOneTimeKeys({
          state: migrated,
          api: input.api,
          backends: input.backends,
          store: input.store,
          password: input.password,
          code: input.code,
        });
      } catch (error) {
        migrated = {
          ...migrated,
          notices: [
            ...notices,
            {
              kind: "otk-pending",
              message:
                "El dispositivo se migró, pero no se pudieron reponer sus claves de un solo uso. Se reintentará.",
            },
          ],
        };
        // No se pierde el aviso si el usuario recarga; la generación sube
        // porque el contenido cambia.
        try {
          migrated = {
            ...migrated,
            stateGeneration: migrated.stateGeneration + 1,
          };
          await input.store.save(migrated);
        } catch {
          // La migración ya está guardada; el aviso queda para la sesión.
        }
        void error;
      }
      return { ok: true as const, state: migrated, notices: migrated.notices ?? [] };
    });
  } catch (error) {
    return failure(error, "storage");
  }
}

async function reconcileOneTimeKeys(input: {
  state: DeviceStateV2;
  api: DeviceApi;
  backends: MigrationBackends;
  store: DeviceStoreV2;
  password?: string;
  code?: string;
}): Promise<DeviceStateV2> {
  const devices = await input.api.ownDevices(input.state.userId);
  const mine = devices.find((device) => device.deviceId === input.state.deviceId);
  if (mine?.stateGeneration !== undefined && mine.stateGeneration > input.state.stateGeneration) {
    throw new StateRestoreError("El servidor tiene una generación más nueva que la local.");
  }
  const pickle = input.state.accounts.vodozemac;
  if (!pickle) return input.state;
  const account = await input.backends.vodozemac.unpickleAccount(pickle, input.state.pickleKey);
  let state = input.state;
  try {
    const previous = state.pendingOps?.find((operation) => operation.kind === "publish-otk");
    if (previous) {
      // Si el servidor ya tiene claves, la publicación anterior llegó: se
      // descartan las locales sin republicarlas y se confirma la operación.
      account.markKeysAsPublished();
      let pendingIds: string[] = [];
      try {
        pendingIds = JSON.parse(previous.payload) as string[];
      } catch {
        pendingIds = [];
      }
      const available = new Set(mine?.oneTimeKeyIds ?? []);
      const used = new Set(mine?.usedOneTimeKeyIds ?? []);
      const applied = pendingIds.some((keyId) => available.has(keyId) || used.has(keyId));
      if (applied) {
        state = {
          ...state,
          pendingOps: state.pendingOps?.filter((operation) => operation !== previous),
          stateGeneration: state.stateGeneration + 1,
          accounts: {
            ...state.accounts,
            vodozemac: account.pickle(state.pickleKey),
          },
        };
        await input.store.save(state);
        return state;
      }
      state = {
        ...state,
        pendingOps: state.pendingOps?.filter((operation) => operation !== previous),
      };
    }
    if (!mine || mine.oneTimeKeys > 5) return state;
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
      stateGeneration: state.stateGeneration + 1,
      accounts: {
        ...state.accounts,
        vodozemac: account.pickle(state.pickleKey),
      },
    };
    await input.store.save(state);
    try {
      await input.api.publish({
        deviceId: state.deviceId,
        identityKey: identity.identityKey,
        signingKey: identity.signingKey,
        signature,
        oneTimeKeys,
        stateGeneration: state.stateGeneration,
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
        stateGeneration: state.stateGeneration + 1,
        accounts: {
          ...state.accounts,
          vodozemac: account.pickle(state.pickleKey),
        },
      };
      await input.store.save(state);
      throw error;
    }
    account.markKeysAsPublished();
    state = {
      ...state,
      pendingOps: (state.pendingOps ?? []).filter((item) => item.id !== operation.id),
      stateGeneration: state.stateGeneration + 1,
      accounts: {
        ...state.accounts,
        vodozemac: account.pickle(state.pickleKey),
      },
    };
    await input.store.save(state);
    return state;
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
      let v1: DeviceStateV1 | null;
      try {
        v1 = await input.store.loadV1(input.userId);
      } catch (error) {
        return failure(error, "storage");
      }
      if (!v1) return { ok: false as const, reason: "no-device" as const };
      let account: RatchetAccount | null = null;
      const { account: legacyAccount, sessions: legacySessions, ...rest } = v1;
      let state: DeviceStateV2 = {
        ...rest,
        stateVersion: 2,
        stateGeneration: 1,
        accounts: { libolm: legacyAccount },
        sessions: {},
        legacySessions,
        recovery: newRecoveryState(v1.deviceId),
      };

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

      const final = await runRecovery(state.recovery!, {
        async createIdentity() {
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
          const oneTimeKeys: SignedOneTimeKey[] = account.oneTimeKeys().map((key: { keyId: string; key: string }) => ({
            ...key,
            signature: account!.sign(oneTimeKeyMessage(state.deviceId, key.keyId, key.key)),
          }));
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
            password: input.password,
            code: input.code,
          });
          account.markKeysAsPublished();
          state = { ...state, published: true };
        },
        async revoke() {
          await (input.revokeDevice ?? revokeAccountDevice)(
            v1.deviceId,
            input.password,
            input.code,
          );
        },
        persist,
      });

      state = { ...state, recovery: final };
      if (final.state !== "completed") {
        return {
          ok: false as const,
          reason: "recovery-blocked" as const,
          error: final.lastError ?? "La recuperación no terminó.",
          recovery: final,
        };
      }
      await persist(final);
      return { ok: true as const, state, notices: state.notices ?? [] };
    });
  } catch (error) {
    return failure(error, "storage");
  }
}
