"use client";

/**
 * Puente entre la interfaz y el protocolo v2.
 *
 * La interfaz no tiene que saber de ratchets ni de claves de un solo uso: pide
 * «cifra esto para esta persona» y «descifra lo que llegue», y aquí se decide
 * con qué protocolo. Mientras convivan v1 y v2, un mensaje lleva sobres de v2
 * para los dispositivos de la otra parte y, solo si hace falta, la copia de v1
 * para quien todavía no tiene ninguno. Así nadie se queda sin leer por
 * actualizar tarde, y el día que no queden ranuras v1 se quita la mitad vieja
 * sin tocar la interfaz.
 */
import * as v2 from "./e2e-v2";
import {
  decryptThread,
  encryptForDevices,
  forgetPeerState,
  newDeviceId,
  NoDeviceError,
  openDevice,
  rememberPlaintext,
  replenishIfLow,
  VerificationError,
  type DeviceApi,
  type OutgoingEnvelope,
  type Session,
  type ThreadMessage,
} from "./e2e-v2-device";
import {
  forgetDevice,
  indexedDbStore,
  indexedDbV2Store,
  isSupported,
  StateRecordVersionError,
  StateRestoreError,
  StateVersionError,
  type DeviceStoreV2,
} from "./e2e-v2-idb";
import { withLock } from "./e2e-locks";
import { deviceApi as httpApi } from "./e2e-v2-server";
import { canMigrateToVodozemac, VODOZEMAC_MESSAGE_PATH_READY } from "./e2e-rollout";
import type { DeviceStateV2, MigrationNotice, RecoveryState } from "./e2e-migration";
import {
  bundleMessage,
  oneTimeKeyMessage,
  stateGenerationMessage,
} from "./e2e-v2-format";
import type { RatchetAccount } from "./e2e-ratchet";
import type { ClientMigrationResult } from "./e2e-v2-migrate";
import type { SessionV2 } from "./e2e-v2-device-v2";
import { formatSafetyNumber, v2SafetyNumber } from "./e2e-v2-safety";



const store = typeof window === "undefined" ? null : indexedDbStore();
const v2Store = typeof window === "undefined" ? null : indexedDbV2Store();

async function loadVodozemac() {
  return (await import("./e2e-vodozemac")).vodozemacBackend;
}

async function loadMigrationBackends() {
  const [libolm, vodozemac] = await Promise.all([
    import("./e2e-libolm"),
    import("./e2e-vodozemac"),
  ]);
  return {
    libolm: libolm.libolmBackend,
    vodozemac: {
      importAccount: vodozemac.importLibolmAccount,
      importSession: vodozemac.importLibolmSession,
      unpickleAccount: vodozemac.vodozemacBackend.unpickleAccount.bind(
        vodozemac.vodozemacBackend,
      ),
      unpickleSession: vodozemac.vodozemacBackend.unpickleSession.bind(
        vodozemac.vodozemacBackend,
      ),
    },
  };
}

/** Sesión abierta en esta pestaña. Se intenta una vez por carga. */
let session: Session | null = null;
const opening = new Map<string, Promise<Session | null>>();

export function v2Supported(): boolean {
  if (typeof window === "undefined" || !isSupported()) return false;
  // Sin cerrojo entre pestañas no se toca el estado (ver `withLock`).
  return Boolean((navigator as Navigator & { locks?: LockManager }).locks?.request);
}

/**
 * Serializa el acceso al dispositivo entre **pestañas**.
 *
 * El estado (la cuenta de libolm y sus sesiones) se guarda entero: dos pestañas
 * que cifran a la vez se pisan el ratchet y, a partir de ahí, los mensajes
 * dejan de abrirse sin ningún error visible. `navigator.locks` da un cerrojo por
 * cuenta dentro del navegador.
 *
 * Donde no exista —Safari anterior a 15.4, Firefox anterior a 96— se falla en
 * vez de seguir sin él: un ratchet pisado no da error, deja la conversación
 * muda, y eso es peor que decir que este navegador no puede. La interfaz lo
 * consulta antes con `v2Supported()`.
 */
export { withLock };

/**
 * Ejecuta una operación con el estado **más reciente** del almacén y lo guarda
 * al terminar, todo dentro del cerrojo.
 *
 * Releer dentro del cerrojo es lo que hace que la segunda pestaña no escriba
 * encima de lo que hizo la primera: la copia en memoria puede estar vieja.
 */
async function withSession<T>(userId: string, run: (session: Session) => Promise<T>): Promise<T> {
  if (!store) throw new Error("Sin almacén de dispositivo.");
  return withLock(userId, async () => {
    const state = await store.load(userId);
    // `NoDeviceError`, no un `Error` suelto: el llamador distingue «no hay
    // dispositivo» de «el dispositivo no se puede abrir».
    if (!state) throw new NoDeviceError("No hay dispositivo en este navegador.");
    if (state.userId !== userId) {
      throw new VerificationError("El estado guardado pertenece a otra cuenta.");
    }
    const account = await v2.unpickleAccount(state.account, state.pickleKey);
    const current: Session = { state, account };
    try {
      const result = await run(current);
      await store.save(current.state);
      return result;
    } finally {
      // Las cuentas viven en el heap de WASM: sin `free()` se acumula una por
      // operación. La copia en memoria también deja de ser fiable y se suelta
      // aquí para que la próxima lectura la recargue.
      v2.freeAccount(account);
      freeCachedSession();
    }
  });
}

type V2Lookup = "none" | "v1" | "v2";

/**
 * Distingue «no hay estado», «v1», «v2» y fallos reales (corrupción/restore).
 * Un fallo de IndexedDB no puede convertirse en una caída silenciosa a v1.
 */
async function v2StateKind(userId: string): Promise<V2Lookup> {
  if (!v2Store) return "none";
  try {
    return (await v2Store.load(userId)) ? "v2" : "none";
  } catch (error) {
    if (error instanceof StateRecordVersionError) throw error;
    if (error instanceof StateVersionError) return "v1";
    throw error;
  }
}

async function hasV2State(userId: string): Promise<boolean> {
  return (await v2StateKind(userId)) === "v2";
}

/**
 * Estado v2 + vodozemac bajo el mismo lock. Si la operación falla no se guarda
 * el ratchet mutado (A03). Antes de guardar se reconcilia con el servidor: eso
 * detecta un dispositivo retirado/cambiado, una restauración local más vieja
 * (A29) y repone OTK cuando quedan pocas (A04/A09).
 */
async function withV2Session<T>(
  userId: string,
  run: (session: SessionV2) => Promise<T>,
  options: { reconcile?: boolean } = {},
): Promise<T> {
  if (!v2Store) throw new Error("Sin almacén de dispositivo v2.");
  return withLock(userId, async () => {
    const state = await v2Store.load(userId);
    if (!state) throw new NoDeviceError("No hay dispositivo v2 en este navegador.");
    const pickle = state.accounts.vodozemac;
    if (!pickle) throw new Error("El estado v2 no tiene cuenta vodozemac.");
    const vodozemac = await loadVodozemac();
    const account = await vodozemac.unpickleAccount(pickle, state.pickleKey);
    try {
      const current: SessionV2 = { state, account, backend: vodozemac };
      const result = await run(current);
      let next = state;
      if (options.reconcile !== false) {
        const { reconcileOneTimeKeys } = await import("./e2e-v2-migrate");
        next = await reconcileOneTimeKeys({
          state,
          account,
          api: httpApi,
          store: v2Store,
          persist: false,
        });
      }
      next.stateGeneration += 1;
      next.accounts.vodozemac = account.pickle(next.pickleKey);
      await v2Store.save(next);
      return result;
    } finally {
      account.free();
    }
  });
}

/** Suelta la cuenta cacheada de la pestaña, si la hay. */
function freeCachedSession(): void {
  if (session) {
    v2.freeAccount(session.account);
    session = null;
  }
}

/**
 * Abre el dispositivo si ya existe. **No lo crea**: publicar la identidad de
 * este navegador es una decisión de la persona (y puede pedir contraseña), así
 * que no ocurre al abrir un hilo.
 */
export async function loadV2Session(userId: string): Promise<Session | null> {
  if (!v2Supported() || !store) return null;
  if (session?.state.userId === userId) return session;
  const pending = opening.get(userId);
  if (pending) return pending;

  // Abrir también puede publicar/repner claves y guardar el estado: tiene que
  // ocurrir dentro del mismo cerrojo que el resto de operaciones. Antes se
  // hacía fuera y dos pestañas podían pisarse el ratchet al cargar a la vez.
  const promise = withLock(userId, async () => {
    if (session?.state.userId === userId) return session;
    const existing = await store.load(userId);
    if (!existing) return null;
    const next = await openDevice({ userId, store, api: httpApi });
    if (session && session !== next) v2.freeAccount(session.account);
    session = next;
    return next;
  }).finally(() => {
    opening.delete(userId);
  });
  opening.set(userId, promise);
  return promise;
}

/** ¿Hay dispositivo v2 en este navegador? Sin abrirlo ni publicar nada. */
export async function hasV2Device(userId: string): Promise<boolean> {
  if (!v2Supported() || !store) return false;
  if (await hasV2State(userId)) return true;
  return (await store.load(userId).catch(() => null)) !== null;
}

/**
 * Crea y publica el dispositivo de este navegador.
 *
 * Lanza un error con estado 428 si el servidor pide contraseña —la cuenta ya
 * tenía identidad— para que la interfaz la pida y vuelva a llamar con ella.
 */
function newPickleKey(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

/**
 * Publica un dispositivo vodozemac nuevo (o termina un alta a medias).
 *
 * Persiste la cuenta y sus claves privadas antes de cada llamada de red: si la
 * respuesta se pierde, el lote nuevo no queda huérfano en el servidor. En un
 * reintento se descarta el lote no confirmado y se genera otro, igual que en
 * `openDevice` para libolm.
 */
export async function publishVodozemacDevice(
  userId: string,
  existing: DeviceStateV2 | null,
  password?: string,
  code?: string,
  deps: {
    store?: DeviceStoreV2;
    api?: DeviceApi;
    createAccount?: (count: number) => Promise<RatchetAccount>;
    unpickleAccount?: (pickle: string, key: string) => Promise<RatchetAccount>;
  } = {},
): Promise<DeviceStateV2> {
  const stateStore = deps.store ?? v2Store;
  if (!stateStore) throw new Error("Sin almacén de dispositivo v2.");
  const api = deps.api ?? httpApi;
  const createAccount =
    deps.createAccount ?? (async (count: number) => (await loadVodozemac()).createAccount(count));
  const unpickleAccount =
    deps.unpickleAccount ??
    (async (pickle: string, key: string) =>
      (await loadVodozemac()).unpickleAccount(pickle, key));
  const pickleKey = existing?.pickleKey ?? newPickleKey();
  const deviceId = existing?.deviceId ?? newDeviceId();
  let account: RatchetAccount | null = null;
  try {
    if (existing) {
      if (!existing.accounts.vodozemac) {
        throw new Error("El estado v2 no tiene cuenta vodozemac.");
      }
      account = await unpickleAccount(existing.accounts.vodozemac, pickleKey);
      account.markKeysAsPublished();
      account.generateOneTimeKeys(20);
    } else {
      account = await createAccount(20);
    }
    const identity = account.identityKeys();
    const oneTimeKeys = account.oneTimeKeys().map((key) => ({
      ...key,
      signature: account!.sign(oneTimeKeyMessage(deviceId, key.keyId, key.key)),
    }));
    const signature = account.sign(
      bundleMessage(deviceId, identity.identityKey, identity.signingKey),
    );
    const base: DeviceStateV2 = existing ?? {
      userId,
      deviceId,
      stateVersion: 2,
      stateGeneration: 1,
      accounts: { vodozemac: "" },
      sessions: {},
      pins: {},
      pickleKey,
      published: false,
    };
    const stateGeneration = existing ? existing.stateGeneration + 1 : 1;
    const next: DeviceStateV2 = {
      ...base,
      stateGeneration,
      accounts: { ...base.accounts, vodozemac: account.pickle(pickleKey) },
    };
    const stateSignature = account.sign(stateGenerationMessage(deviceId, stateGeneration));
    await stateStore.save(next);
    await api.publish({
      deviceId,
      identityKey: identity.identityKey,
      signingKey: identity.signingKey,
      signature,
      oneTimeKeys,
      stateGeneration,
      stateSignature,
      password,
      code,
    });
    account.markKeysAsPublished();
    const done: DeviceStateV2 = {
      ...next,
      published: true,
      stateGeneration: stateGeneration + 1,
      accounts: { ...next.accounts, vodozemac: account.pickle(pickleKey) },
    };
    await stateStore.save(done);
    return done;
  } finally {
    account?.free();
  }
}

/**
 * Crea y publica el dispositivo de este navegador.
 *
 * Los dispositivos nuevos usan vodozemac directamente. Solo si el navegador
 * conserva un estado v1 de libolm se recurre al camino antiguo para no perder
 * la identidad existente; la migración posterior la conserva.
 *
 * Lanza un error con estado 428 si el servidor pide contraseña —la cuenta ya
 * tenía identidad— para que la interfaz la pida y vuelva a llamar con ella.
 */
export async function activateV2(
  userId: string,
  password?: string,
  code?: string,
): Promise<void> {
  if (!v2Supported() || !store || !v2Store) {
    throw new Error("Este navegador no puede guardar la clave de cifrado.");
  }
  // Dentro del cerrojo: dos pestañas activando a la vez publicarían dos
  // dispositivos y la segunda pisaría el estado de la primera.
  await withLock(userId, async () => {
    let existing: DeviceStateV2 | null = null;
    try {
      existing = await v2Store.load(userId);
    } catch (error) {
      if (error instanceof StateVersionError && !(error instanceof StateRecordVersionError)) {
        const created = await openDevice({ userId, store, api: httpApi, password, code });
        if (session && session !== created) v2.freeAccount(session.account);
        session = created;
        return;
      }
      throw error;
    }
    if (existing && existing.published === true) return;
    await publishVodozemacDevice(userId, existing, password, code);
    freeCachedSession();
  });
}

/**
 * Migra este dispositivo de libolm a vodozemac y reconcilia las OTK.
 *
 * Los dispositivos nuevos ya se crean con vodozemac; esta función conserva la
 * identidad y las sesiones de los dispositivos que venían de libolm.
 */
export async function migrateV2Device(
  userId: string,
  password?: string,
  code?: string,
): Promise<ClientMigrationResult> {
  if (!v2Supported() || !v2Store) {
    return {
      ok: false,
      reason: "storage",
      error: "Este navegador no puede guardar el estado de cifrado.",
    };
  }
  if (!VODOZEMAC_MESSAGE_PATH_READY) {
    return {
      ok: false,
      reason: "message-path-unavailable",
      error:
        "La migración a vodozemac aún no puede activarse: falta el camino de envío/recepción para el estado v2.",
    };
  }
  if (!canMigrateToVodozemac(userId)) {
    return {
      ok: false,
      reason: "rollout-disabled",
      error: "La migración a vodozemac todavía no está habilitada para esta cuenta.",
    };
  }
  const [{ migrateClientDevice }, backends] = await Promise.all([
    import("./e2e-v2-migrate"),
    loadMigrationBackends(),
  ]);
  return migrateClientDevice({
    userId,
    store: v2Store,
    api: httpApi,
    backends,
    password,
    code,
  });
}

/**
 * Recupera el dispositivo si la migración no pudo conservar la identidad.
 * Publica la identidad nueva antes de revocar la anterior.
 */
export async function recoverV2Device(
  userId: string,
  password?: string,
  code?: string,
): Promise<ClientMigrationResult> {
  if (!v2Supported() || !v2Store) {
    return {
      ok: false,
      reason: "storage",
      error: "Este navegador no puede guardar el estado de cifrado.",
    };
  }
  const [{ recoverClientDevice }, backends, vodozemac] = await Promise.all([
    import("./e2e-v2-migrate"),
    loadMigrationBackends(),
    loadVodozemac(),
  ]);
  return recoverClientDevice({
    userId,
    store: v2Store,
    api: httpApi,
    backends,
    createAccount: () => vodozemac.createAccount(20),
    password,
    code,
  });
}

/** Avisos de migración pendientes de mostrar en la interfaz. */
export async function migrationNotices(userId: string): Promise<MigrationNotice[]> {
  if (!v2Supported() || !v2Store) return [];
  const state = await v2Store.load(userId).catch(() => null);
  return state?.notices ?? [];
}

/** ¿El dispositivo local ya usa el backend vodozemac? */
export async function hasVodozemacDevice(userId: string): Promise<boolean> {
  if (!v2Supported() || !v2Store) return false;
  return hasV2State(userId);
}

/** ¿El despliegue ofrece la migración a esta cuenta? */
export function migrationOffered(userId: string): boolean {
  return VODOZEMAC_MESSAGE_PATH_READY && canMigrateToVodozemac(userId);
}

/** Recuperación de identidad a medias, si la hubiera. */
export async function pendingRecovery(userId: string): Promise<RecoveryState | null> {
  if (!v2Supported() || !v2Store) return null;
  const state = await v2Store.load(userId).catch(() => null);
  const recovery = state?.recovery;
  return recovery && recovery.state !== "completed" ? recovery : null;
}

/** Marca los avisos como vistos y persiste la nueva generación. */
export async function dismissMigrationNotices(userId: string): Promise<void> {
  if (!v2Supported() || !v2Store) return;
  await withLock(userId, async () => {
    const state = await v2Store.load(userId).catch(() => null);
    if (!state?.notices?.length) return;
    await v2Store.save({
      ...state,
      notices: undefined,
      stateGeneration: state.stateGeneration + 1,
    });
  });
}

export type V2SendPayload = { senderDeviceId: string; envelopes: OutgoingEnvelope[] };

/**
 * Resultado de intentar cifrar con v2.
 *
 * «No hay dispositivo» no es un fallo: sin dispositivo en la otra punta, v1 es
 * lo correcto. Un fallo de cifrado o de verificación **sí** lo es, y no puede
 * convertirse en un envío en claro: el servidor lo rechazaría (regla
 * anti-degradación) o, peor, saldría un mensaje que la otra parte no puede leer.
 */
export type V2EncryptResult =
  | { status: "ok"; payload: V2SendPayload }
  | { status: "no-device" }
  | { status: "error"; message: string };

/** Cifra un mensaje para los dispositivos de la otra persona. */
export async function encryptV2(input: {
  userId: string;
  peerUserId: string;
  conversation: string;
  text: string;
}): Promise<V2EncryptResult> {
  if (!v2.fitsInEnvelope(input.conversation, input.text)) {
    return {
      status: "error",
      message: "El mensaje es demasiado largo para el cifrado v2: acórtalo.",
    };
  }
  let usesV2: boolean;
  try {
    usesV2 = await hasV2State(input.userId);
  } catch (error) {
    return {
      status: "error",
      message:
        error instanceof StateRestoreError
          ? "El estado de cifrado es más antiguo que el ya guardado; no se usa."
          : error instanceof Error
            ? `No se pudo abrir el dispositivo de cifrado de este navegador: ${error.message}`
            : "No se pudo abrir el dispositivo de cifrado de este navegador.",
    };
  }
  if (usesV2) {
    try {
      const { encryptForDevicesV2 } = await import("./e2e-v2-device-v2");
      const payload = await withV2Session(input.userId, (fresh) =>
        encryptForDevicesV2({
          session: fresh,
          api: httpApi,
          conversation: input.conversation,
          text: input.text,
          peerUserId: input.peerUserId,
        }),
      );
      return { status: "ok", payload };
    } catch (error) {
      if (error instanceof NoDeviceError) return { status: "no-device" };
      return {
        status: "error",
        message: error instanceof Error ? error.message : "No se pudo cifrar el mensaje.",
      };
    }
  }
  let current: Session | null;
  try {
    current = await loadV2Session(input.userId);
  } catch (error) {
    // Un dispositivo que existe pero no se puede abrir no es «no hay
    // dispositivo»: caer a v1 ahí sería degradar en silencio justo cuando algo
    // va mal (estado corrupto, IndexedDB roto, alta a medias).
    return {
      status: "error",
      message:
        error instanceof Error
          ? `No se pudo abrir el dispositivo de cifrado de este navegador: ${error.message}`
          : "No se pudo abrir el dispositivo de cifrado de este navegador.",
    };
  }
  if (!current) return { status: "no-device" };
  try {
    // El cerrojo relee y guarda: las sesiones y las claves fijadas sobreviven a
    // la recarga y a la otra pestaña.
    const payload = await withSession(input.userId, (fresh) =>
      encryptForDevices({
        session: fresh,
        api: httpApi,
        conversation: input.conversation,
        text: input.text,
        peerUserId: input.peerUserId,
      }),
    );
    return { status: "ok", payload };
  } catch (error) {
    if (error instanceof NoDeviceError) return { status: "no-device" };
    return {
      status: "error",
      message: error instanceof Error ? error.message : "No se pudo cifrar el mensaje.",
    };
  }
}

/**
 * Guarda el texto de un mensaje que acaba de enviarse desde este dispositivo.
 *
 * El sobre que se manda va a los aparatos de la otra persona, no a este: sin
 * guardarlo aquí, la propia persona dejaría de ver lo que escribió en cuanto
 * recargara la página.
 */
export async function rememberSentV2(
  userId: string,
  conversation: string,
  messageId: string,
  text: string,
): Promise<void> {
  try {
    if (await hasV2State(userId)) {
      await withV2Session(
        userId,
        async (fresh) => {
          rememberPlaintext(
            fresh.state as unknown as import("./e2e-v2-device").DeviceState,
            conversation,
            messageId,
            text,
            { senderId: userId, senderDeviceId: fresh.state.deviceId },
          );
        },
        { reconcile: false },
      );
      return;
    }
    await withSession(userId, async (fresh) => {
      rememberPlaintext(fresh.state, conversation, messageId, text, {
        senderId: userId,
        senderDeviceId: fresh.state.deviceId,
      });
    });
  } catch {
    // Sin dispositivo o sin almacén no hay nada que recordar.
  }
}

/**
 * Lo que se pudo descifrar, y cuántos sobres no se pudieron abrir.
 *
 * `failed` no es decorativo: un sobre roto o de otra sesión se anota para poder
 * avisar, en vez de devolver un mapa vacío que parece «no había nada» —lo que
 * hacía invisible un ataque o un fallo de sincronización.
 */
export type V2DecodeResult = {
  texts: Record<string, string>;
  failed: number;
  /**
   * La verificación del dispositivo remitente falló (clave cambiada, prueba del
   * directorio que no cuadra). No es lo mismo que un sobre roto: aquí no se
   * muestra nada y se avisa, porque puede ser un ataque.
   */
  blocked?: string;
};

/**
 * Descifra los mensajes del hilo: los que traigan sobre para este dispositivo y
 * los que ya se descifraron antes (libolm consume la clave al abrirlos, así que
 * el texto se guarda en el estado del dispositivo).
 *
 * Los mensajes de v1 y los de otro aparato de la misma cuenta no aparecen: esos
 * los resuelve el camino de siempre.
 */
export async function decryptV2(input: {
  userId: string;
  peerUserId: string;
  conversation: string;
  messages: ThreadMessage[];
}): Promise<V2DecodeResult> {
  let usesV2: boolean;
  try {
    usesV2 = await hasV2State(input.userId);
  } catch (error) {
    if (error instanceof StateRestoreError) {
      return { texts: {}, failed: 1, blocked: "El estado de cifrado es más antiguo que el ya guardado." };
    }
    return { texts: {}, failed: 1 };
  }
  if (usesV2) {
    if (input.messages.length === 0) return { texts: {}, failed: 0 };
    try {
      const { decryptThreadV2 } = await import("./e2e-v2-device-v2");
      const decoded = await withV2Session(input.userId, (fresh) =>
        decryptThreadV2({
          session: fresh,
          api: httpApi,
          conversation: input.conversation,
          peerUserId: input.peerUserId,
          messages: input.messages,
        }),
      );
      return {
        texts: Object.fromEntries(decoded.messages.map((item) => [item.messageId, item.text])),
        failed: decoded.failures.length,
      };
    } catch (error) {
      if (error instanceof VerificationError) {
        return { texts: {}, failed: 0, blocked: error.message };
      }
      if (error instanceof StateRestoreError) {
        return {
          texts: {},
          failed: 1,
          blocked: "El estado local es más antiguo que el que el servidor ya vio; no se descifra hasta reconciliarlo.",
        };
      }
      return { texts: {}, failed: 1 };
    }
  }
  let current: Session | null;
  try {
    current = await loadV2Session(input.userId);
  } catch (error) {
    // Un fallo de verificación no es «no había mensajes»: es una señal de
    // identidad y la interfaz debe decirla, no contarla como sobre roto.
    if (error instanceof VerificationError) {
      return { texts: {}, failed: 0, blocked: error.message };
    }
    // Un almacén roto no es «no había mensajes»: que la interfaz lo muestre en
    // vez de dejar el hilo vacío sin explicación.
    return { texts: {}, failed: 1 };
  }
  if (!current || input.messages.length === 0) return { texts: {}, failed: 0 };
  try {
    return await withSession(input.userId, async (fresh) => {
      const decrypted = await decryptThread({
        session: fresh,
        api: httpApi,
        conversation: input.conversation,
        peerUserId: input.peerUserId,
        messages: input.messages,
      });
      // Reponer al vuelo: una pestaña abierta toda la semana también consume
      // claves de un solo uso con cada sesión nueva.
      await replenishIfLow(fresh, httpApi);
      return {
        texts: Object.fromEntries(
          decrypted.messages.map((item) => [item.messageId, item.text]),
        ),
        failed: decrypted.failures.length,
      };
    });
  } catch (error) {
    // Un fallo de verificación no es «un mensaje que no abre»: es la señal de
    // que el dispositivo de la otra persona no es el que se fijó. Se dice tal
    // cual, en vez de contarlo como un sobre corrupto.
    if (error instanceof VerificationError) {
      return { texts: {}, failed: 0, blocked: error.message };
    }
    return { texts: {}, failed: 1 };
  }
}

/**
 * Número de seguridad de los dispositivos de las dos partes.
 *
 * Se calcula con el registro **del servidor**: es lo que se compara por otro
 * canal, así que tiene que reflejar lo que el servidor publica. Si alguien
 * añade un dispositivo, el número cambia y la comparación anterior deja de
 * valer.
 */
export async function safetyWith(
  userId: string,
  peerUserId: string,
): Promise<string | null> {
  try {
    const [me, peer] = await Promise.all([
      httpApi.listDevices(userId),
      httpApi.listDevices(peerUserId),
    ]);
    // Una lista del servidor no es una huella: al menos exigimos que cada
    // paquete esté firmado por la clave que dice tener. La prueba de inclusión
    // se comprueba en los caminos de sesión; aquí no se puede fingir una lista
    // entera con claves arbitrarias sin poseer sus claves privadas.
    let usesVodozemac = false;
    try {
      usesVodozemac = await hasV2State(userId);
    } catch {
      usesVodozemac = false;
    }
    const verify = usesVodozemac
      ? async (signingKey: string, message: string, signature: string): Promise<boolean> => {
          try {
            return await (await loadVodozemac()).verify(message, signature, signingKey);
          } catch {
            return false;
          }
        }
      : v2.verifySignature;
    const signatures = await Promise.all(
      [...me, ...peer].map((device) =>
        verify(
          device.signingKey,
          v2.bundleMessage(device.deviceId, device.identityKey, device.signingKey),
          device.bundleSignature,
        ),
      ),
    );
    if (signatures.some((valid) => !valid)) return null;
    return formatSafetyNumber(
      await v2SafetyNumber(me, peer, { me: userId, peer: peerUserId }),
    );
  } catch {
    return null;
  }
}

/** Descarta la sesión en memoria (al cerrar sesión o cambiar de cuenta). */
export function forgetV2Session(): void {
  freeCachedSession();
  opening.clear();
}

/**
 * Olvida el dispositivo de este navegador.
 *
 * Se usa al retirarlo desde «Mi cuenta»: la clave privada ya no sirve para nada
 * porque el servidor dejó de publicarla, y conservarla solo mantiene material
 * sensible en el perfil.
 */
export async function forgetV2Device(userId: string): Promise<void> {
  forgetV2Session();
  // Sin IndexedDB no hay estado que borrar (y el test de "sin almacén" no
  // debe romper la página).
  if (!isSupported()) return;
  // Con cerrojo si el navegador lo tiene; si no, no hay forma de coordinar
  // pestañas y borrar es más seguro que dejar el material privado.
  const locks = (navigator as Navigator & { locks?: LockManager }).locks;
  if (locks) await withLock(userId, () => forgetDevice(userId));
  else await forgetDevice(userId);
}

/**
 * Olvida solo los dispositivos de una cuenta con la que se habla.
 *
 * Se usa después de comparar por otro canal una huella nueva: borra sesiones,
 * pins y verificaciones de ese par, pero conserva el resto de contactos y la
 * identidad de este navegador. La siguiente operación vuelve a fijar el
 * dispositivo con la huella que se haya comprobado.
 */
export async function forgetPeerV2(userId: string, peerUserId: string): Promise<void> {
  if (await hasV2State(userId)) {
    await withV2Session(
      userId,
      async (fresh) => {
        forgetPeerState(fresh.state as unknown as import("./e2e-v2-device").DeviceState, peerUserId);
      },
      { reconcile: false },
    );
    return;
  }
  await withSession(userId, async (fresh) => {
    forgetPeerState(fresh.state, peerUserId);
  });
}

/** Identificador del dispositivo de esta cuenta en este navegador, si existe. */
export async function deviceIdFor(userId: string): Promise<string | null> {
  if (!v2Supported() || !store) return null;
  if ((await v2StateKind(userId)) === "v2") {
    const migrated = await v2Store?.load(userId);
    return migrated?.deviceId ?? null;
  }
  const state = await store.load(userId).catch(() => null);
  return state?.deviceId ?? null;
}

/** Claves públicas del dispositivo local, para compararlas con el servidor. */
export async function deviceKeysFor(
  userId: string,
): Promise<{ identityKey: string; signingKey: string } | null> {
  if (!store) return null;
  if ((await v2StateKind(userId)) === "v2") {
    const migrated = await v2Store?.load(userId);
    if (!migrated) return null;
    const pickle = migrated.accounts.vodozemac;
    if (!pickle) return null;
    const vodozemac = await loadVodozemac();
    const account = await vodozemac.unpickleAccount(pickle, migrated.pickleKey);
    try {
      return account.identityKeys();
    } finally {
      account.free();
    }
  }
  const state = await store.load(userId).catch(() => null);
  if (!state) return null;
  const account = await v2.unpickleAccount(state.account, state.pickleKey);
  try {
    return v2.identityKeys(account);
  } finally {
    v2.freeAccount(account);
  }
}
