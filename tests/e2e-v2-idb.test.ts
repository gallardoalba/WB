/**
 * Guardado del dispositivo v2 en IndexedDB.
 *
 * IndexedDB no existe en Node, y es justo donde un fallo no se nota hasta que
 * la mensajería deja de funcionar. Se sustituye por un doble mínimo y se
 * comprueba lo que importa: que el estado se guarda **cifrado** —no en claro—,
 * que la clave es no exportable, que abrir y guardar devuelve lo mismo y que
 * una base ya existente de v1 no se rompe al añadir los almacenes nuevos.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import {
  forgetDevice,
  indexedDbStore,
  indexedDbV2Store,
  StateRecordVersionError,
  StateRestoreError,
  StateVersionError,
} from "../src/lib/e2e-v2-idb.ts";
import type { DeviceState } from "../src/lib/e2e-v2-device.ts";
import type { DeviceStateV2 } from "../src/lib/e2e-migration.ts";

type Handler = (() => void) | null;

class FakeRequest {
  onsuccess: Handler = null;
  onerror: Handler = null;
  onupgradeneeded: Handler = null;
  onblocked: Handler = null;
  result: unknown = undefined;
  error: unknown = null;
}

class FakeStore {
  readonly entries = new Map<string, unknown>();
}

class FakeTransaction {
  oncomplete: Handler = null;
  onabort: Handler = null;

  constructor(
    private readonly stores: Map<string, FakeStore>,
    private readonly names: string[],
    private readonly abort = false,
  ) {}

  objectStore(name: string) {
    if (!this.names.includes(name)) throw new Error(`Almacén fuera de la transacción: ${name}`);
    const store = this.stores.get(name)!;
    return {
      get: (key: string) => this.#run(store, (request) => (request.result = store.entries.get(key)), false),
      put: (value: unknown, key: string) =>
        this.#run(store, () => store.entries.set(key, value), true),
      delete: (key: string) => this.#run(store, () => store.entries.delete(key), true),
    };
  }

  #run(store: FakeStore, apply: (request: FakeRequest) => void, write: boolean): FakeRequest {
    const request = new FakeRequest();
    queueMicrotask(() => {
      if (!this.abort || !write) apply(request);
      request.onsuccess?.();
      if (this.abort) this.onabort?.();
      else this.oncomplete?.();
    });
    return request;
  }
}

class FakeDatabase {
  readonly stores = new Map<string, FakeStore>();
  abort = false;
  closed = false;

  close() {
    this.closed = true;
  }

  get objectStoreNames() {
    return { contains: (name: string) => this.stores.has(name) };
  }

  createObjectStore(name: string) {
    if (!this.stores.has(name)) this.stores.set(name, new FakeStore());
    return {};
  }

  transaction(name: string | string[]) {
    const names = Array.isArray(name) ? name : [name];
    for (const candidate of names) {
      if (!this.stores.has(candidate)) throw new Error(`No existe el almacén ${candidate}`);
    }
    return new FakeTransaction(this.stores, names, this.abort);
  }
}

async function withFakeIndexedDb<T>(
  run: (db: FakeDatabase) => Promise<T>,
  options: { blockFirstOpen?: boolean; failOpenFirst?: boolean } = {},
): Promise<T> {
  const database = new FakeDatabase();
  let opens = 0;
  (globalThis as unknown as { indexedDB?: unknown }).indexedDB = {
    open() {
      const request = new FakeRequest();
      const first = opens++ === 0;
      const block = options.blockFirstOpen === true && first;
      const fail = options.failOpenFirst === true && first;
      queueMicrotask(() => {
        if (fail) {
          request.error = new Error("apertura rota");
          request.onerror?.();
          return;
        }
        (request as unknown as { result: FakeDatabase }).result = database;
        request.onupgradeneeded?.();
        if (block) request.onblocked?.();
        request.onsuccess?.();
      });
      return request;
    },
  };
  try {
    return await run(database);
  } finally {
    delete (globalThis as unknown as { indexedDB?: unknown }).indexedDB;
  }
}

const estado = (userId: string): DeviceState => ({
  userId,
  deviceId: "dispositivo-de-prueba-01",
  account: '{"pickle":"secreto-de-libolm"}',
  sessions: { "otro-dispositivo-01": '{"sesion":"secreto"}' },
  pins: { "otro-dispositivo-01": { identityKey: "a".repeat(43), signingKey: "b".repeat(43) } },
  pickleKey: "c".repeat(64),
});

const estadoV2 = (userId: string, generation = 1): DeviceStateV2 => ({
  stateVersion: 2,
  stateGeneration: generation,
  userId,
  deviceId: "dispositivo-de-prueba-01",
  accounts: {
    libolm: '{"pickle":"legado"}',
    vodozemac: '{"pickle":"nuevo"}',
  },
  sessions: {
    "otro-dispositivo-01": { lib: "vodozemac", protocol: 2, pickle: '{"sesion":"secreto"}' },
  },
  pins: { "otro-dispositivo-01": { identityKey: "a".repeat(43), signingKey: "b".repeat(43) } },
  pickleKey: "c".repeat(64),
});

test("el estado v2 se guarda con su generación", async () => {
  await withFakeIndexedDb(async (db) => {
    const store = indexedDbV2Store();
    await store.save(estadoV2("usr_ana", 2));
    assert.deepEqual(await store.load("usr_ana"), estadoV2("usr_ana", 2));
    assert.deepEqual(db.stores.get("device-meta-v2")!.entries.get("usr_ana"), { generation: 2 });
  });
});

test("una generación anterior no sobrescribe la marca", async () => {
  await withFakeIndexedDb(async () => {
    const store = indexedDbV2Store();
    await store.save(estadoV2("usr_ana", 2));
    await assert.rejects(
      () => store.save(estadoV2("usr_ana", 1)),
      (error: unknown) => error instanceof StateRestoreError,
    );
    assert.equal((await store.load("usr_ana"))?.stateGeneration, 2);
  });
});

test("la generación debe avanzar en cada escritura", async () => {
  await withFakeIndexedDb(async () => {
    const store = indexedDbV2Store();
    await store.save(estadoV2("usr_ana", 2));
    await assert.rejects(
      () => store.save(estadoV2("usr_ana", 2)),
      (error: unknown) => error instanceof StateRestoreError,
    );
  });
});

test("una restauración vieja se detecta frente a la marca", async () => {
  await withFakeIndexedDb(async (db) => {
    const store = indexedDbV2Store();
    await store.save(estadoV2("usr_ana", 2));
    db.stores.get("device-meta-v2")!.entries.set("usr_ana", { generation: 3 });
    await assert.rejects(
      () => store.load("usr_ana"),
      (error: unknown) => error instanceof StateRestoreError,
    );
  });
});

test("la migración v1 -> v2 es atómica y deja la cuenta libolm", async () => {
  await withFakeIndexedDb(async () => {
    const v1 = indexedDbStore();
    await v1.save(estado("usr_ana"));
    const v2 = indexedDbV2Store();
    const migrado = await v2.migrate("usr_ana", async (old) => {
      assert.equal(old.account, estado("usr_ana").account);
      return {
        ...estadoV2("usr_ana", 1),
        accounts: { libolm: old.account, vodozemac: '{"pickle":"nuevo"}' },
      };
    });
    assert.equal(migrado?.stateVersion, 2);
    assert.equal(migrado?.accounts.libolm, estado("usr_ana").account);
    assert.deepEqual(await v2.load("usr_ana"), {
      ...estadoV2("usr_ana", 1),
      accounts: { libolm: estado("usr_ana").account, vodozemac: '{"pickle":"nuevo"}' },
    });
    await assert.rejects(
      () => v1.load("usr_ana"),
      (error: unknown) => error instanceof StateVersionError,
    );
  });
});

test("un fallo de migración conserva el estado v1", async () => {
  await withFakeIndexedDb(async () => {
    const v1 = indexedDbStore();
    await v1.save(estado("usr_ana"));
    const v2 = indexedDbV2Store();
    await assert.rejects(() =>
      v2.migrate("usr_ana", async () => {
        throw new Error("migración rota");
      }),
    );
    assert.deepEqual(await v1.load("usr_ana"), estado("usr_ana"));
  });
});

test("una transacción v2 abortada no deja estado ni marca", async () => {
  await withFakeIndexedDb(async (db) => {
    db.abort = true;
    const store = indexedDbV2Store();
    await assert.rejects(() => store.save(estadoV2("usr_ana", 1)), /abort/i);
    assert.equal(db.stores.get("device-v2")!.entries.size, 0);
    assert.equal(db.stores.get("device-meta-v2")!.entries.size, 0);
  });
});

test("olvidar el dispositivo borra también la marca de generación", async () => {
  await withFakeIndexedDb(async (db) => {
    const store = indexedDbV2Store();
    await store.save(estadoV2("usr_ana", 1));
    await forgetDevice("usr_ana");
    assert.equal(await store.load("usr_ana"), null);
    assert.equal(db.stores.get("device-meta-v2")!.entries.has("usr_ana"), false);
  });
});

test("el estado se guarda cifrado y vuelve igual", async () => {
  await withFakeIndexedDb(async (db) => {
    const store = indexedDbStore();
    await store.save(estado("usr_ana"));

    const guardado = db.stores.get("device-v2")!.entries.get("usr_ana") as {
      iv: Uint8Array;
      data: ArrayBuffer;
    };
    assert.ok(guardado, "hay registro");
    const enClaro = new TextDecoder().decode(guardado.data);
    assert.ok(!enClaro.includes("secreto"), "el estado no se guarda en claro");
    assert.ok(!enClaro.includes("usr_ana"), "ni siquiera el identificador");

    const recuperado = await store.load("usr_ana");
    assert.deepEqual(recuperado, estado("usr_ana"));
  });
});

test("una versión de registro desconocida no entra por la ruta legacy", async () => {
  await withFakeIndexedDb(async (db) => {
    const store = indexedDbStore();
    await store.save(estado("usr_ana"));
    const registro = db.stores.get("device-v2")!.entries.get("usr_ana") as {
      v?: number;
    };
    db.stores.get("device-v2")!.entries.set("usr_ana", { ...registro, v: 3 });
    await assert.rejects(
      () => store.load("usr_ana"),
      (error: unknown) =>
        error instanceof StateRecordVersionError && error instanceof StateVersionError,
    );
  });
});

test("el ciphertext está atado al userId aunque se copie el registro", async () => {
  await withFakeIndexedDb(async (db) => {
    const store = indexedDbStore();
    await store.save(estado("usr_ana"));
    const registro = db.stores.get("device-v2")!.entries.get("usr_ana");
    db.stores.get("device-v2")!.entries.set("usr_bruno", registro);
    await assert.rejects(() => store.load("usr_bruno"));
  });
});

test("la clave local no se puede exportar y no se comparte entre almacenes", async () => {
  await withFakeIndexedDb(async (db) => {
    const store = indexedDbStore();
    await store.save(estado("usr_ana"));
    const key = db.stores.get("device-key-v2")!.entries.get("local") as CryptoKey;

    assert.equal(key.extractable, false, "no se puede sacar del navegador");
    assert.deepEqual([...key.usages].sort(), ["decrypt", "encrypt"]);
    await assert.rejects(() => crypto.subtle.exportKey("raw", key));

    // La segunda vez se reutiliza la misma clave: si se generara otra, lo
    // guardado ayer dejaría de abrirse.
    const otra = indexedDbStore();
    assert.deepEqual(await otra.load("usr_ana"), estado("usr_ana"));
  });
});

test("sin registro devuelve null y no toca la base de la identidad v1", async () => {
  await withFakeIndexedDb(async (db) => {
    const store = indexedDbStore();
    assert.equal(await store.load("usr_nadie"), null);
    // Base propia: la de v1 (`wanderbibliothek-e2e`, versión 1) ni se abre.
    assert.equal(db.stores.has("identity"), false, "nada de la identidad de v1 aquí");
    assert.ok(db.stores.has("device-v2"));
    assert.ok(db.stores.has("device-key-v2"));
  });
});

test("una transacción abortada no se toma por guardada", async () => {
  await withFakeIndexedDb(async (db) => {
    db.abort = true;
    const store = indexedDbStore();
    await assert.rejects(() => store.save(estado("usr_ana")), /abort/i);
    assert.equal(db.stores.get("device-v2")!.entries.size, 0);
  });
});

test("olvidar el dispositivo borra su estado y deja el de las demás cuentas", async () => {
  await withFakeIndexedDb(async () => {
    const store = indexedDbStore();
    await store.save(estado("usr_ana"));
    await store.save(estado("usr_bruno"));

    await forgetDevice("usr_ana");

    assert.equal(await store.load("usr_ana"), null, "el de Ana ya no está");
    assert.ok(await store.load("usr_bruno"), "el de Bruno no se toca");
  });
});

test("dos aperturas simultáneas de un almacén vacío acaban con la misma clave", async () => {
  // La creación de la clave no era atómica: dos pestañas podían generarla a la
  // vez y una guardaba un estado cifrado con una clave que ya no estaba.
  await withFakeIndexedDb(async () => {
    const store = indexedDbStore();
    await Promise.all([store.load("usr_ana"), store.load("usr_ana")]);

    await store.save(estado("usr_ana"));
    const leido = await store.load("usr_ana");
    assert.equal(leido?.deviceId, "dispositivo-de-prueba-01", "el estado se vuelve a abrir");
  });
});


test("una base bloqueada por otra pestaña falla sin colgarse y se reintenta", async () => {
  await withFakeIndexedDb(
    async (db) => {
      const store = indexedDbStore();
      await assert.rejects(() => store.load("usr_ana"), /Otra pestaña/);
      assert.equal(db.closed, true, "la conexión que llega tarde se cierra");
      assert.equal(await store.load("usr_ana"), null, "el reintento abre sin bloqueo");
    },
    { blockFirstOpen: true },
  );
});

test("la conexión se cierra cuando otra pestaña pide actualizar la base", async () => {
  await withFakeIndexedDb(async (db) => {
    const store = indexedDbStore();
    await store.load("usr_ana");
    const handler = (db as unknown as { onversionchange?: () => void }).onversionchange;
    assert.equal(typeof handler, "function");
    handler?.();
    assert.equal(db.closed, true);
  });
});


test("un error al abrir IndexedDB se propaga y se puede reintentar", async () => {
  await withFakeIndexedDb(
    async () => {
      const store = indexedDbStore();
      await assert.rejects(() => store.load("usr_ana"), /apertura rota/);
      assert.equal(await store.load("usr_ana"), null);
    },
    { failOpenFirst: true },
  );
});


test("un guardado interrumpido no avanza el estado ni la marca", async () => {
  await withFakeIndexedDb(async (db) => {
    const store = indexedDbV2Store();
    await store.save(estadoV2("usr_ana", 2));
    db.abort = true;
    await assert.rejects(() => store.save(estadoV2("usr_ana", 3)), /abort/i);
    db.abort = false;
    const loaded = await store.load("usr_ana");
    assert.equal(loaded?.stateGeneration, 2, "el estado anterior sigue intacto");
    assert.deepEqual(
      db.stores.get("device-meta-v2")!.entries.get("usr_ana"),
      { generation: 2 },
      "la marca no avanza sin el estado",
    );
  });
});
