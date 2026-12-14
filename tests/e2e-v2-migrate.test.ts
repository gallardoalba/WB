/**
 * Reconciliación de OTK y recuperación de identidad del cliente v2.
 *
 * Cubre sin Rust los fallos que antes solo aparecían en producción: el aviso
 * `otk-pending` debe quedar persistido, un servidor con una generación más
 * nueva debe fallar cerrado, el dispositivo propio retirado/cambiado debe
 * bloquear el uso y una recuperación interrumpida debe reanudarse.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import type {
  RatchetAccount,
  RatchetOneTimeKey,
  RatchetSession,
} from "../src/lib/e2e-ratchet.ts";
import type { DeviceStateV2, MigrationBackends } from "../src/lib/e2e-migration.ts";
import type { DeviceApi, DeviceState } from "../src/lib/e2e-v2-device.ts";
import { stateGenerationMessage } from "../src/lib/e2e-v2-format.ts";
import {
  StateRestoreError,
  StateVersionError,
  type DeviceStoreV2,
} from "../src/lib/e2e-v2-idb.ts";
import { migrateDeviceState } from "../src/lib/e2e-migration.ts";
import {
  OwnDeviceError,
  migrateClientDevice,
  reconcileOneTimeKeys,
  recoverClientDevice,
} from "../src/lib/e2e-v2-migrate.ts";
import { publishVodozemacDevice } from "../src/lib/e2e-v2-chat.ts";

const KEY = "00112233445566778899aabbccddeeff".repeat(2);
const IDENTITY = { identityKey: "a".repeat(43), signingKey: "b".repeat(43) };

function state(overrides: Partial<DeviceStateV2> = {}): DeviceStateV2 {
  return {
    stateVersion: 2,
    stateGeneration: 1,
    userId: "usr_ana",
    deviceId: "device-1",
    accounts: { vodozemac: "pickle-nuevo" },
    sessions: {},
    pins: {},
    pickleKey: KEY,
    ...overrides,
  };
}

class FakeAccount implements RatchetAccount {
  readonly lib = "vodozemac" as const;
  freed = false;
  published = false;
  unpublished: RatchetOneTimeKey[] = [];
  readonly identity: { identityKey: string; signingKey: string };
  signed: string[] = [];

  constructor(identity = IDENTITY) {
    this.identity = identity;
  }

  free(): void {
    this.freed = true;
  }

  identityKeys(): { identityKey: string; signingKey: string } {
    return this.identity;
  }

  sign(message: string): string {
    this.signed.push(message);
    return "c".repeat(86);
  }

  oneTimeKeys(): RatchetOneTimeKey[] {
    return this.unpublished;
  }

  generateOneTimeKeys(count: number): void {
    this.unpublished = Array.from({ length: count }, (_, index) => ({
      keyId: `k${index}`,
      key: "d".repeat(43),
    }));
  }

  markKeysAsPublished(): void {
    this.published = true;
    this.unpublished = [];
  }

  removeOneTimeKeys(): void {}

  pickle(): string {
    return "pickle-nuevo";
  }
}

class FakeSession implements RatchetSession {
  freed = false;

  constructor(
    readonly lib: "libolm" | "vodozemac",
    private readonly id: string,
  ) {}

  free(): void {
    this.freed = true;
  }

  encrypt(): { type: number; body: string } {
    return { type: 1, body: "body" };
  }

  decrypt(): string {
    return "text";
  }

  sessionId(): string {
    return this.id;
  }

  pickle(): string {
    return `pickle-${this.id}`;
  }
}

class RecordingStore {
  saved: DeviceStateV2[] = [];

  async save(value: DeviceStateV2): Promise<void> {
    this.saved.push(structuredClone(value));
  }
}

function remoteDevice(overrides: Partial<Awaited<ReturnType<DeviceApi["ownDevices"]>>[number]> = {}) {
  return {
    deviceId: "device-1",
    identityKey: IDENTITY.identityKey,
    signingKey: IDENTITY.signingKey,
    bundleSignature: "",
    oneTimeKeys: 0,
    stateGeneration: 1,
    oneTimeKeyIds: [] as string[],
    usedOneTimeKeyIds: [] as string[],
    ...overrides,
  };
}

function api(overrides: Partial<DeviceApi> = {}): DeviceApi {
  return {
    async publish(input) {
      return { oneTimeKeys: input.oneTimeKeys.length };
    },
    async listDevices() {
      return [];
    },
    async ownDevices() {
      return [remoteDevice()];
    },
    async deviceProof() {
      throw new Error("no usado");
    },
    async consistencyProof() {
      throw new Error("no usado");
    },
    async claim() {
      throw new Error("no usado");
    },
    ...overrides,
  };
}

test("repone OTK y guarda la operación pendiente antes de publicar", async () => {
  const store = new RecordingStore();
  const account = new FakeAccount();
  const published: Parameters<DeviceApi["publish"]>[0][] = [];
  const result = await reconcileOneTimeKeys({
    state: state(),
    account,
    api: api({
      async publish(input) {
        published.push(structuredClone(input));
        return { oneTimeKeys: input.oneTimeKeys.length };
      },
    }),
    store,
    persist: false,
  });

  assert.equal(published.length, 1);
  assert.equal(published[0]!.stateGeneration, 2);
  assert.equal(published[0]!.oneTimeKeys.length, 20);
  assert.equal(published[0]!.stateSignature, "c".repeat(86));
  assert.ok(
    account.signed.includes(stateGenerationMessage("device-1", 2)),
    "el checkpoint publicado va firmado",
  );
  assert.equal(store.saved.length, 1, "se guarda antes de publicar");
  assert.equal(store.saved[0]!.stateGeneration, 2);
  assert.equal(store.saved[0]!.pendingOps?.[0]?.kind, "publish-otk");
  assert.equal(result.stateGeneration, 2);
  assert.equal(result.pendingOps?.length, 0);
  assert.equal(account.published, true);
  assert.equal(account.freed, false, "el llamador conserva el handle");
  account.free();
});

test("un fallo al publicar OTK no impide seguir y deja la operación pendiente", async () => {
  const store = new RecordingStore();
  const result = await reconcileOneTimeKeys({
    state: state(),
    account: new FakeAccount(),
    api: api({
      async publish() {
        throw new Error("sin red");
      },
    }),
    store,
    persist: false,
  });

  assert.equal(store.saved.length, 1, "la operación pendiente queda guardada");
  assert.equal(store.saved[0]!.stateGeneration, 2);
  assert.equal(store.saved[0]!.pendingOps?.[0]?.status, "sent");
  assert.equal(result.stateGeneration, 2);
  assert.equal(result.pendingOps?.[0]?.status, "failed");
});

test("una reconciliación sin red no toca el estado ni bloquea", async () => {
  const store = new RecordingStore();
  const initial = state();
  const result = await reconcileOneTimeKeys({
    state: initial,
    account: new FakeAccount(),
    api: api({
      async ownDevices() {
        throw new Error("sin red");
      },
    }),
    store,
    persist: false,
  });
  assert.equal(result, initial);
  assert.equal(store.saved.length, 0);
});

test("un dispositivo que el servidor ya no publica falla cerrado", async () => {
  await assert.rejects(
    () =>
      reconcileOneTimeKeys({
        state: state(),
        account: new FakeAccount(),
        api: api({ async ownDevices() { return []; } }),
        store: new RecordingStore(),
        persist: false,
      }),
    (error: unknown) =>
      error instanceof OwnDeviceError && error.reason === "device-not-published",
  );
});

test("unas claves publicadas distintas fallan cerrado", async () => {
  await assert.rejects(
    () =>
      reconcileOneTimeKeys({
        state: state(),
        account: new FakeAccount(),
        api: api({
          async ownDevices() {
            return [remoteDevice({ identityKey: "z".repeat(43) })];
          },
        }),
        store: new RecordingStore(),
        persist: false,
      }),
    (error: unknown) =>
      error instanceof OwnDeviceError && error.reason === "identity-mismatch",
  );
});

test("una generación del servidor más nueva es una restauración y falla", async () => {
  await assert.rejects(
    () =>
      reconcileOneTimeKeys({
        state: state(),
        account: new FakeAccount(),
        api: api({
          async ownDevices() {
            return [remoteDevice({ stateGeneration: 5 })];
          },
        }),
        store: new RecordingStore(),
        persist: false,
      }),
    (error: unknown) => error instanceof StateRestoreError,
  );
});

test("una publicación anterior llegada al servidor se confirma por keyId", async () => {
  const store = new RecordingStore();
  const account = new FakeAccount();
  const result = await reconcileOneTimeKeys({
    state: state({
      stateGeneration: 2,
      pendingOps: [
        {
          id: "op-1",
          kind: "publish-otk",
          payload: JSON.stringify(["k0"]),
          idempotencyKey: "device-1:otk:2",
          status: "sent",
          attempts: 1,
          createdAt: "2026-12-08T00:00:00.000Z",
        },
      ],
    }),
    account,
    api: api({
      async ownDevices() {
        return [remoteDevice({ oneTimeKeys: 20, oneTimeKeyIds: ["k0"] })];
      },
    }),
    store,
    persist: true,
  });

  assert.equal(result.pendingOps?.length, 0);
  assert.equal(account.published, true);
  assert.equal(store.saved.length, 1);
  assert.equal(store.saved[0]!.stateGeneration, 3);
  account.free();
});

class RecoveryStore implements DeviceStoreV2 {
  v1: DeviceState | null = null;

  constructor(public v2: DeviceStateV2 | null) {}

  async load(): Promise<DeviceStateV2 | null> {
    return this.v2 ? structuredClone(this.v2) : null;
  }

  async loadV1(): Promise<DeviceState | null> {
    if (this.v2) throw new StateVersionError("El estado guardado ya es v2.");
    return this.v1;
  }

  async save(value: DeviceStateV2): Promise<void> {
    this.v2 = structuredClone(value);
  }

  async migrate(): Promise<DeviceStateV2 | null> {
    throw new Error("no usado");
  }
}

const BACKENDS = {
  libolm: {} as MigrationBackends["libolm"],
  vodozemac: {
    async importAccount() {
      throw new Error("no usado");
    },
    async importSession() {
      throw new Error("no usado");
    },
    async unpickleAccount() {
      return new FakeAccount();
    },
    async unpickleSession() {
      throw new Error("no usado");
    },
  },
} satisfies MigrationBackends;

test("una recuperación interrumpida se reanuda desde el estado v2", async () => {
  const oldDeviceId = "device-viejo";
  const newDeviceId = "device-nuevo";
  const store = new RecoveryStore(
    state({
      stateGeneration: 3,
      deviceId: newDeviceId,
      accounts: { libolm: "pickle-viejo", vodozemac: "pickle-nuevo" },
      recovery: {
        state: "identity-generated",
        oldDeviceId,
        newDeviceId,
        startedAt: "2026-12-08T00:00:00.000Z",
        lastError: "red",
      },
    }),
  );
  const published: string[] = [];
  let revoked: string | null = null;
  let created = false;

  const result = await recoverClientDevice({
    userId: "usr_ana",
    store,
    api: api({
      async publish(input) {
        published.push(input.deviceId);
        return { oneTimeKeys: input.oneTimeKeys.length };
      },
    }),
    backends: BACKENDS,
    createAccount: async () => {
      created = true;
      return new FakeAccount();
    },
    password: "contraseña",
    lock: async (_userId, run) => run(),
    revokeDevice: async (deviceId) => {
      revoked = deviceId;
    },
  });

  assert.equal(result.ok, true);
  assert.equal(created, false, "no se crea otra identidad al reanudar");
  assert.deepEqual(published, [newDeviceId]);
  assert.equal(revoked, oldDeviceId);
  assert.equal(store.v2?.recovery?.state, "completed");
  assert.equal(result.ok && result.state.recovery?.state, "completed");
});

test("una recuperación ya completada no vuelve a publicar ni revocar", async () => {
  const store = new RecoveryStore(
    state({
      recovery: {
        state: "completed",
        oldDeviceId: "viejo",
        newDeviceId: "nuevo",
        startedAt: "2026-12-08T00:00:00.000Z",
      },
    }),
  );
  let calls = 0;
  const result = await recoverClientDevice({
    userId: "usr_ana",
    store,
    api: api({
      async publish(input) {
        calls += 1;
        return { oneTimeKeys: input.oneTimeKeys.length };
      },
    }),
    backends: BACKENDS,
    createAccount: async () => {
      calls += 1;
      return new FakeAccount();
    },
    lock: async (_userId, run) => run(),
    revokeDevice: async () => {
      calls += 1;
    },
  });
  assert.equal(result.ok, true);
  assert.equal(calls, 0);
});



class MigratingStore implements DeviceStoreV2 {
  v2: DeviceStateV2 | null = null;

  constructor(private readonly v1: DeviceState) {}

  async load(): Promise<DeviceStateV2 | null> {
    return this.v2 ? structuredClone(this.v2) : null;
  }

  async loadV1(): Promise<DeviceState | null> {
    if (this.v2) throw new StateVersionError("El estado guardado ya es v2.");
    return this.v1;
  }

  async save(value: DeviceStateV2): Promise<void> {
    this.v2 = structuredClone(value);
  }

  async migrate(
    _userId: string,
    migrate: (state: DeviceState) => Promise<DeviceStateV2>,
  ): Promise<DeviceStateV2 | null> {
    if (this.v2) return this.v2;
    const next = await migrate(this.v1);
    this.v2 = structuredClone(next);
    return next;
  }
}

function v1State(overrides: Partial<DeviceState> = {}): DeviceState {
  return {
    userId: "usr_ana",
    deviceId: "device-1",
    account: "pickle-viejo",
    sessions: { "usr_bruno:device-b": "sesion-libolm" },
    pins: {},
    pickleKey: KEY,
    published: true,
    ...overrides,
  };
}

test("migrar un dispositivo v1 conserva la sesión legacy y repone OTK", async () => {
  const store = new MigratingStore(v1State());
  const published: Parameters<DeviceApi["publish"]>[0][] = [];
  const backends = {
    libolm: {
      async unpickleAccount() {
        return new FakeAccount();
      },
    } as unknown as MigrationBackends["libolm"],
    vodozemac: {
      async importAccount() {
        return new FakeAccount();
      },
      async importSession() {
        throw new Error("sesión no importable");
      },
      async unpickleAccount() {
        return new FakeAccount();
      },
      async unpickleSession() {
        throw new Error("no usado");
      },
    },
  };

  const result = await migrateClientDevice({
    userId: "usr_ana",
    store,
    api: api({
      async publish(input) {
        published.push(structuredClone(input));
        return { oneTimeKeys: input.oneTimeKeys.length };
      },
    }),
    backends,
    lock: async (_userId, run) => run(),
  });

  if (!result.ok) throw new Error(result.reason);
  assert.equal(
    result.state.sessionStatus?.["usr_bruno:device-b"],
    "receive-only",
  );
  assert.equal(result.state.legacySessions?.["usr_bruno:device-b"], "sesion-libolm");
  assert.ok(
    result.notices.some((notice) => notice.kind === "receive-only"),
    "la sesión legacy produce aviso",
  );
  assert.equal(published.length, 1);
  assert.equal(published[0]!.stateSignature, "c".repeat(86));
  assert.ok(store.v2, "la migración queda persistida");
});

test("una cuenta libolm que no se puede importar devuelve el motivo", async () => {
  const outcome = await migrateDeviceState({
    state: v1State({ sessions: {} }),
    backends: {
      libolm: {
        async unpickleAccount() {
          return new FakeAccount();
        },
      } as unknown as MigrationBackends["libolm"],
      vodozemac: {
        async importAccount() {
          throw new Error("cuenta rota");
        },
        async importSession() {
          throw new Error("no usado");
        },
        async unpickleAccount() {
          throw new Error("no usado");
        },
        async unpickleSession() {
          throw new Error("no usado");
        },
      },
    },
  });
  assert.equal(outcome.ok, false);
  if (outcome.ok) throw new Error("no debería migrar");
  assert.equal(outcome.reason, "account-import-failed");
  assert.match(outcome.error ?? "", /cuenta rota/);
});


test("un almacén ilegible devuelve storage sin lanzar", async () => {
  const store: DeviceStoreV2 = {
    async load() {
      throw new Error("lectura rota");
    },
    async loadV1() {
      throw new Error("lectura v1 rota");
    },
    async save() {},
    async migrate() {
      throw new Error("migración rota");
    },
  };
  const result = await recoverClientDevice({
    userId: "usr_ana",
    store,
    api: api(),
    backends: BACKENDS,
    createAccount: async () => new FakeAccount(),
    lock: async (_userId, run) => run(),
  });
  assert.equal(result.ok, false);
  if (result.ok) throw new Error("no debería recuperar");
  assert.equal(result.reason, "storage");
  assert.match(result.error ?? "", /lectura rota/);
});


test("una cuenta local que no abre pide recuperación sin crear identidad", async () => {
  const store = new MigratingStore(v1State());
  const result = await migrateClientDevice({
    userId: "usr_ana",
    store,
    api: api(),
    backends: {
      libolm: {
        async unpickleAccount() {
          throw new Error("cuenta local rota");
        },
      } as unknown as MigrationBackends["libolm"],
      vodozemac: {
        async importAccount() {
          return new FakeAccount();
        },
        async importSession() {
          throw new Error("no usado");
        },
        async unpickleAccount() {
          return new FakeAccount();
        },
        async unpickleSession() {
          throw new Error("no usado");
        },
      },
    },
    lock: async (_userId, run) => run(),
  });
  assert.equal(result.ok, false);
  if (result.ok) throw new Error("no debería migrar");
  assert.equal(result.reason, "account-import-failed");
  assert.match(result.error ?? "", /cuenta local rota/);
  assert.ok(result.recovery, "devuelve el estado inicial de recuperación");
  assert.ok(store.v2, "la recuperación queda persistida");
  assert.equal(store.v2?.recovery?.state, "pending");
  assert.equal(store.v2?.recovery?.oldDeviceId, "device-1");
  assert.equal(store.v2?.accounts.libolm, "pickle-viejo");
  assert.equal(
    store.v2?.legacySessions?.["usr_bruno:device-b"],
    "sesion-libolm",
    "las sesiones legacy se conservan para el historial",
  );
});


test("la recuperación por dispositivo ausente se persiste y se reanuda", async () => {
  const store = new MigratingStore(v1State({ sessions: {} }));
  let ownDeviceCalls = 0;
  const flakyApi = api({
    async ownDevices() {
      ownDeviceCalls += 1;
      return ownDeviceCalls === 1 ? [remoteDevice()] : [];
    },
  });
  const backends = {
    libolm: {
      async unpickleAccount() {
        return new FakeAccount();
      },
    } as unknown as MigrationBackends["libolm"],
    vodozemac: {
      async importAccount() {
        return new FakeAccount();
      },
      async importSession() {
        throw new Error("no usado");
      },
      async unpickleAccount() {
        return new FakeAccount();
      },
      async unpickleSession() {
        throw new Error("no usado");
      },
    },
  };

  const failed = await migrateClientDevice({
    userId: "usr_ana",
    store,
    api: flakyApi,
    backends,
    lock: async (_userId, run) => run(),
  });
  assert.equal(failed.ok, false);
  if (failed.ok) throw new Error("no debería migrar");
  assert.equal(failed.reason, "device-not-published");
  assert.ok(failed.recovery);
  assert.equal(store.v2?.recovery?.state, "pending", "sobrevive a una recarga");

  let revoked: string | null = null;
  const recovered = await recoverClientDevice({
    userId: "usr_ana",
    store,
    api: api(),
    backends: BACKENDS,
    createAccount: async () => new FakeAccount(),
    password: "contraseña",
    lock: async (_userId, run) => run(),
    revokeDevice: async (deviceId) => {
      revoked = deviceId;
    },
  });
  assert.equal(recovered.ok, true);
  assert.equal(store.v2?.recovery?.state, "completed");
  assert.equal(revoked, "device-1");
});

test("una restauración del servidor deja una recuperación reanudable", async () => {
  const store = new MigratingStore(v1State({ sessions: {} }));
  const staleApi = api({
    async ownDevices() {
      return [remoteDevice({ stateGeneration: 5 })];
    },
  });
  const backends = {
    libolm: {
      async unpickleAccount() {
        return new FakeAccount();
      },
    } as unknown as MigrationBackends["libolm"],
    vodozemac: {
      async importAccount() {
        return new FakeAccount();
      },
      async importSession() {
        throw new Error("no usado");
      },
      async unpickleAccount() {
        return new FakeAccount();
      },
      async unpickleSession() {
        throw new Error("no usado");
      },
    },
  };

  const failed = await migrateClientDevice({
    userId: "usr_ana",
    store,
    api: staleApi,
    backends,
    lock: async (_userId, run) => run(),
  });
  assert.equal(failed.ok, false);
  if (failed.ok) throw new Error("no debería migrar");
  assert.equal(failed.reason, "state-restore");
  assert.ok(failed.recovery, "ofrece recuperación en vez de dejar el estado muerto");
  assert.equal(store.v2?.recovery?.state, "pending");
});


test("la comprobación local de continuidad descarta sesiones de otro id", async () => {
  const makeBackends = (libolmId: string, vodozemacId: string): MigrationBackends => ({
    libolm: {
      async unpickleAccount() {
        return new FakeAccount();
      },
      async unpickleSession() {
        return new FakeSession("libolm", libolmId);
      },
    } as unknown as MigrationBackends["libolm"],
    vodozemac: {
      async importAccount() {
        return new FakeAccount();
      },
      async importSession() {
        return new FakeSession("vodozemac", vodozemacId);
      },
      async unpickleAccount() {
        return new FakeAccount();
      },
      async unpickleSession() {
        return new FakeSession("vodozemac", vodozemacId);
      },
    },
  });
  const peer = "usr_bruno:device-b";

  const matching = await migrateDeviceState({
    state: v1State(),
    backends: makeBackends("same-id", "same-id"),
  });
  if (!matching.ok) throw new Error(matching.reason);
  assert.equal(matching.state.sessionStatus?.[peer], "imported-unverified");
  assert.ok(matching.state.sessions[peer], "la sesión importada se conserva");

  const mismatch = await migrateDeviceState({
    state: v1State(),
    backends: makeBackends("libolm-id", "vodozemac-id"),
  });
  if (!mismatch.ok) throw new Error(mismatch.reason);
  assert.equal(
    mismatch.state.sessionStatus?.[peer],
    "receive-only",
    "un id distinto no se usa para enviar",
  );
  assert.equal(mismatch.state.sessions[peer], undefined);
  assert.equal(mismatch.state.legacySessions?.[peer], "sesion-libolm");
});

test("un dispositivo nuevo publica con vodozemac y persiste antes de la red", async () => {
  const saved: DeviceStateV2[] = [];
  const published: Parameters<DeviceApi["publish"]>[0][] = [];
  const account = new FakeAccount();
  account.generateOneTimeKeys(20);
  const done = await publishVodozemacDevice("usr_ana", null, undefined, undefined, {
    store: {
      load: async () => null,
      loadV1: async () => null,
      migrate: async () => null,
      save: async (value: DeviceStateV2) => {
        saved.push(structuredClone(value));
      },
    },
    api: api({
      async publish(input) {
        published.push(structuredClone(input));
        return { oneTimeKeys: input.oneTimeKeys.length };
      },
    }),
    createAccount: async () => account,
    unpickleAccount: async () => new FakeAccount(),
  });
  assert.equal(done.published, true);
  assert.equal(published.length, 1);
  assert.equal(published[0]!.stateGeneration, 1);
  assert.equal(published[0]!.oneTimeKeys.length, 20);
  assert.equal(saved.length, 2, "guarda antes y después de publicar");
  assert.equal(saved[0]!.published, false);
  assert.equal(saved[1]!.published, true);
  assert.equal(saved[1]!.stateGeneration, 2);
  assert.equal(account.published, true);
  account.free();
});

test("un alta vodozemac interrumpida se reintenta con lote nuevo", async () => {
  const saved: DeviceStateV2[] = [];
  const existing = state({
    stateGeneration: 1,
    accounts: { vodozemac: "pickle-nuevo" },
    published: false,
  });
  const published: Parameters<DeviceApi["publish"]>[0][] = [];
  const done = await publishVodozemacDevice("usr_ana", existing, "secreta", "123456", {
    store: {
      load: async () => existing,
      loadV1: async () => null,
      migrate: async () => null,
      save: async (value: DeviceStateV2) => {
        saved.push(structuredClone(value));
      },
    },
    api: api({
      async publish(input) {
        published.push(structuredClone(input));
        return { oneTimeKeys: input.oneTimeKeys.length };
      },
    }),
    createAccount: async () => new FakeAccount(),
    unpickleAccount: async () => {
      const account = new FakeAccount();
      account.unpublished = [{ keyId: "vieja", key: "d".repeat(43) }];
      return account;
    },
  });
  assert.equal(published.length, 1);
  assert.equal(published[0]!.stateGeneration, 2);
  assert.equal(published[0]!.password, "secreta");
  assert.equal(published[0]!.code, "123456");
  assert.equal(done.stateGeneration, 3);
  assert.equal(done.published, true);
  assert.equal(saved[0]!.accounts.vodozemac, "pickle-nuevo");
});
