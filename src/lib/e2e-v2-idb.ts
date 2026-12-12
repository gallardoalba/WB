/**
 * Guardado del dispositivo v2 en el navegador.
 *
 * Lo que se guarda es el bote (`pickle`) y las sesiones del ratchet, **cifrados
 * con AES-GCM** y con una clave que se guarda como `CryptoKey` no extraíble en
 * IndexedDB. La base sube a la versión 2 sin tocar el registro v1: añade el
 * almacén de metadatos con la generación monotónica (A29).
 *
 * `indexedDbStore()` sigue sirviendo estados v1; `indexedDbV2Store()` añade
 * lectura/escritura v2 y la migración atómica v1 → v2. El lock entre pestañas
 * es responsabilidad del llamador (`withLock`).
 */
import type { DeviceState, DeviceStore } from "./e2e-v2-device";
import type { DeviceStateV2 } from "./e2e-migration";

const DB_NAME = "wanderbibliothek-e2e-v2";
const DB_VERSION = 2;
const DEVICE_STORE = "device-v2";
const KEY_STORE = "device-key-v2";
const META_STORE = "device-meta-v2";

export class StateVersionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "StateVersionError";
  }
}

/** Versión de registro desconocida: no es un estado v1, es un dato corrupto. */
export class StateRecordVersionError extends StateVersionError {
  constructor(message: string) {
    super(message);
    this.name = "StateRecordVersionError";
  }
}

export class StateRestoreError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "StateRestoreError";
  }
}

type StoredRecord = { iv: Uint8Array<ArrayBuffer>; data: ArrayBuffer; v?: 2 };

function aad(userId: string): Uint8Array<ArrayBuffer> {
  return new TextEncoder().encode(`wanderbibliothek-e2e-v2|device|${userId}|2`);
}
type MetaRecord = { generation: number };

function request<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("IndexedDB falló."));
  });
}

function transactionDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error ?? new Error("IndexedDB abortó la transacción."));
    tx.onerror = () => reject(tx.error ?? new Error("IndexedDB falló."));
  });
}

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open(DB_NAME, DB_VERSION);
    let settled = false;
    const fail = (error: unknown): void => {
      if (settled) return;
      settled = true;
      reject(error);
    };
    open.onupgradeneeded = () => {
      const db = open.result;
      if (!db.objectStoreNames.contains(DEVICE_STORE)) db.createObjectStore(DEVICE_STORE);
      if (!db.objectStoreNames.contains(KEY_STORE)) db.createObjectStore(KEY_STORE);
      if (!db.objectStoreNames.contains(META_STORE)) db.createObjectStore(META_STORE);
    };
    // Otra pestaña con una versión anterior puede bloquear la actualización
    // indefinidamente. Es mejor decirlo que dejar la operación colgada.
    open.onblocked = () =>
      fail(
        new Error(
          "Otra pestaña mantiene abierta una versión anterior del almacén de cifrado. Ciérrala o recarga esta página.",
        ),
      );
    open.onsuccess = () => {
      const db = open.result;
      // Una versión futura de la aplicación necesita que soltemos la conexión.
      db.onversionchange = () => db.close();
      if (settled) {
        db.close();
        return;
      }
      settled = true;
      resolve(db);
    };
    open.onerror = () => fail(open.error ?? new Error("No se pudo abrir IndexedDB."));
  });
}

async function readLocalKey(db: IDBDatabase): Promise<CryptoKey | undefined> {
  return (await request(
    db.transaction(KEY_STORE, "readonly").objectStore(KEY_STORE).get("local"),
  )) as CryptoKey | undefined;
}

async function localKey(db: IDBDatabase): Promise<CryptoKey> {
  const existing = await readLocalKey(db);
  if (existing) return existing;

  const candidate = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, [
    "encrypt",
    "decrypt",
  ]);

  return new Promise<CryptoKey>((resolve, reject) => {
    const tx = db.transaction(KEY_STORE, "readwrite");
    const done = transactionDone(tx);
    const store = tx.objectStore(KEY_STORE);
    const current = store.get("local");
    let chosen: CryptoKey | null = null;
    current.onsuccess = () => {
      const stored = current.result as CryptoKey | undefined;
      if (stored) {
        chosen = stored;
        return;
      }
      const put = store.put(candidate, "local");
      put.onsuccess = () => {
        chosen = candidate;
      };
      put.onerror = () => reject(put.error ?? new Error("No se pudo guardar la clave local."));
    };
    current.onerror = () =>
      reject(current.error ?? new Error("No se pudo leer la clave local."));
    done.then(
      () => {
        if (chosen) resolve(chosen);
        else reject(new Error("No se pudo guardar la clave local."));
      },
      reject,
    );
  });
}

export function isSupported(): boolean {
  return typeof globalThis.indexedDB !== "undefined" && Boolean(globalThis.crypto?.subtle);
}

function isV2(state: unknown): state is DeviceStateV2 {
  return (
    typeof state === "object" &&
    state !== null &&
    (state as { stateVersion?: unknown }).stateVersion === 2 &&
    Number.isInteger((state as { stateGeneration?: unknown }).stateGeneration) &&
    ((state as { stateGeneration?: unknown }).stateGeneration as number) >= 1
  );
}

function assertUserId(state: { userId?: unknown }, userId: string): void {
  if (state.userId !== userId) {
    throw new Error("El estado guardado pertenece a otra cuenta.");
  }
}

async function readRecord(db: IDBDatabase, userId: string): Promise<StoredRecord | undefined> {
  return (await request(
    db.transaction(DEVICE_STORE, "readonly").objectStore(DEVICE_STORE).get(userId),
  )) as StoredRecord | undefined;
}

async function decryptState<T>(record: StoredRecord, key: CryptoKey, userId: string): Promise<T> {
  if (record.v !== undefined && record.v !== 2) {
    throw new StateRecordVersionError(`Versión de registro desconocida: ${String(record.v)}.`);
  }
  const additionalData = record.v === 2 ? aad(userId) : undefined;
  const plain = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: record.iv, ...(additionalData ? { additionalData } : {}) },
    key,
    record.data,
  );
  return JSON.parse(new TextDecoder().decode(plain)) as T;
}

async function encryptState(
  state: unknown,
  key: CryptoKey,
  userId: string,
): Promise<StoredRecord> {
  const iv = crypto.getRandomValues(new Uint8Array(12) as Uint8Array<ArrayBuffer>);
  const data = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: aad(userId) },
    key,
    new TextEncoder().encode(JSON.stringify(state)),
  );
  return { iv, data, v: 2 };
}

async function loadAny(db: IDBDatabase, userId: string): Promise<DeviceState | DeviceStateV2 | null> {
  const key = await localKey(db);
  const record = await readRecord(db, userId);
  if (!record) return null;
  const state = await decryptState<DeviceState | DeviceStateV2>(record, key, userId);
  assertUserId(state, userId);
  return state;
}

async function generationOf(db: IDBDatabase, userId: string): Promise<number> {
  const record = (await request(
    db.transaction(META_STORE, "readonly").objectStore(META_STORE).get(userId),
  )) as MetaRecord | undefined;
  return record?.generation ?? 0;
}

async function writeV2(
  db: IDBDatabase,
  userId: string,
  state: DeviceStateV2,
  key: CryptoKey,
): Promise<void> {
  if (!state.userId || state.stateVersion !== 2) {
    throw new StateVersionError("El estado no es v2.");
  }
  if (!Number.isInteger(state.stateGeneration) || state.stateGeneration < 1) {
    throw new StateRestoreError("La generación del estado no es válida.");
  }
  const previous = await generationOf(db, userId);
  if (state.stateGeneration <= previous && previous > 0) {
    throw new StateRestoreError("La generación debe avanzar en cada escritura.");
  }
  const record = await encryptState(state, key, userId);
  const tx = db.transaction([DEVICE_STORE, META_STORE], "readwrite");
  const done = transactionDone(tx);
  const meta = tx.objectStore(META_STORE);
  const current = meta.get(userId);
  current.onsuccess = () => {
    const previous = (current.result as MetaRecord | undefined)?.generation ?? 0;
    if (state.stateGeneration <= previous && previous > 0) {
      tx.abort();
      return;
    }
    tx.objectStore(DEVICE_STORE).put(record, userId);
    meta.put({ generation: state.stateGeneration }, userId);
  };
  current.onerror = () => tx.abort();
  await done;
}

export function indexedDbStore(): DeviceStore {
  let db: Promise<IDBDatabase> | null = null;
  const database = () =>
    (db ??= openDatabase().catch((error: unknown) => {
      // Un bloqueo por otra pestaña no debe envenenar la conexión cacheada:
      // cuando la pestaña antigua se cierre, el siguiente intento puede abrir.
      db = null;
      throw error;
    }));

  return {
    async load(userId: string): Promise<DeviceState | null> {
      const connection = await database();
      const state = await loadAny(connection, userId);
      if (state && isV2(state)) {
        throw new StateVersionError("El estado guardado es v2; usa el almacén v2.");
      }
      return state;
    },

    async save(state: DeviceState): Promise<void> {
      const connection = await database();
      if ((await generationOf(connection, state.userId)) > 0) {
        throw new StateVersionError("Ya existe un estado v2; no se puede guardar v1.");
      }
      const key = await localKey(connection);
      if (typeof state.userId !== "string" || !state.userId) {
        throw new Error("El estado no tiene cuenta.");
      }
      const record = await encryptState(state, key, state.userId);
      const tx = connection.transaction(DEVICE_STORE, "readwrite");
      const done = transactionDone(tx);
      tx.objectStore(DEVICE_STORE).put(record, state.userId);
      await done;
    },
  };
}

export type DeviceStoreV2 = {
  load(userId: string): Promise<DeviceStateV2 | null>;
  /** Lee el estado v1 para la recuperación/migración; no lo modifica. */
  loadV1(userId: string): Promise<DeviceState | null>;
  save(state: DeviceStateV2): Promise<void>;
  migrate(
    userId: string,
    migrate: (state: DeviceState) => Promise<DeviceStateV2>,
  ): Promise<DeviceStateV2 | null>;
};

export function indexedDbV2Store(): DeviceStoreV2 {
  let db: Promise<IDBDatabase> | null = null;
  const database = () =>
    (db ??= openDatabase().catch((error: unknown) => {
      // Un bloqueo por otra pestaña no debe envenenar la conexión cacheada:
      // cuando la pestaña antigua se cierre, el siguiente intento puede abrir.
      db = null;
      throw error;
    }));

  return {
    async load(userId: string): Promise<DeviceStateV2 | null> {
      const connection = await database();
      const state = await loadAny(connection, userId);
      if (!state) return null;
      if (!isV2(state)) {
        throw new StateVersionError("El estado guardado es v1; migra antes de leerlo.");
      }
      const marker = await generationOf(connection, userId);
      if (state.stateGeneration < marker) {
        throw new StateRestoreError("El estado guardado es anterior a la generación vista.");
      }
      return state;
    },

    async loadV1(userId: string): Promise<DeviceState | null> {
      const connection = await database();
      const state = await loadAny(connection, userId);
      if (!state) return null;
      if (isV2(state)) {
        throw new StateVersionError("El estado guardado ya es v2.");
      }
      return state;
    },

    async save(state: DeviceStateV2): Promise<void> {
      const connection = await database();
      const key = await localKey(connection);
      await writeV2(connection, state.userId, state, key);
    },

    async migrate(
      userId: string,
      migrate: (state: DeviceState) => Promise<DeviceStateV2>,
    ): Promise<DeviceStateV2 | null> {
      const connection = await database();
      const current = await loadAny(connection, userId);
      if (!current) return null;
      if (isV2(current)) {
        const marker = await generationOf(connection, userId);
        if (current.stateGeneration < marker) {
          throw new StateRestoreError("El estado guardado es anterior a la generación vista.");
        }
        return current;
      }
      const next = await migrate(current);
      assertUserId(next, userId);
      const key = await localKey(connection);
      await writeV2(connection, userId, next, key);
      return next;
    },
  };
}

/** Borra el dispositivo y su marca de generación de esta cuenta. */
export async function forgetDevice(userId: string): Promise<void> {
  const connection = await openDatabase();
  try {
    const tx = connection.transaction([DEVICE_STORE, META_STORE], "readwrite");
    const done = transactionDone(tx);
    tx.objectStore(DEVICE_STORE).delete(userId);
    tx.objectStore(META_STORE).delete(userId);
    await done;
  } finally {
    connection.close();
  }
}
