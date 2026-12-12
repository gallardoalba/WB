/**
 * Integración C2.4: migración local + reconciliación de servidor con dobles.
 *
 * Usa libolm/vodozemac reales y un servidor/almacén en memoria. Comprueba que
 * la migración publica OTK, que un fallo de OTK no revierte la migración y que
 * los fallos de identidad no crean una identidad nueva.
 */
import assert from "node:assert/strict";
import { createRequire } from "node:module";

import Olm from "@matrix-org/olm";

import type { DeviceApi } from "../src/lib/e2e-v2-device.ts";
import {
  StateRestoreError,
  StateVersionError,
  type DeviceStoreV2,
} from "../src/lib/e2e-v2-idb.ts";
import type {
  ContinuityProbe,
  DeviceStateV1,
  DeviceStateV2,
  MigrationBackends,
} from "../src/lib/e2e-migration.ts";
import type { DeviceBundle, RatchetOneTimeKey } from "../src/lib/e2e-ratchet.ts";
import { libolmBackend } from "../src/lib/e2e-libolm.ts";
import {
  importLibolmAccount,
  importLibolmSession,
  vodozemacBackend,
} from "../src/lib/e2e-vodozemac.ts";
import { migrateClientDevice, recoverClientDevice } from "../src/lib/e2e-v2-migrate.ts";
import { setVodozemac, type VodozemacModule } from "../src/lib/vodozemac-runtime.ts";
import { setOlm, type OlmFactory } from "../src/lib/olm-runtime.ts";

const require = createRequire(import.meta.url);
const wrapper = require("../src/lib/vodozemac/pkg-node/vodozemac_wrapper.js") as VodozemacModule;
setVodozemac(wrapper);
setOlm(Olm as unknown as OlmFactory);

const KEY = "00112233445566778899aabbccddeeff".repeat(2);
const PEER = "ana:phone";

class MemoryStore implements DeviceStoreV2 {
  v1: DeviceStateV1 | null;
  v2: DeviceStateV2 | null = null;
  generation = 0;

  constructor(state: DeviceStateV1) {
    this.v1 = state;
  }

  async load(): Promise<DeviceStateV2 | null> {
    if (this.v2) {
      if (this.generation > 0 && this.v2.stateGeneration < this.generation) {
        throw new StateRestoreError("generación anterior a la marca");
      }
      return this.v2;
    }
    if (this.v1) throw new StateVersionError("estado v1: migra primero");
    return null;
  }

  async loadV1(): Promise<DeviceStateV1 | null> {
    if (this.v2) throw new StateVersionError("El estado guardado ya es v2.");
    return this.v1;
  }

  async save(state: DeviceStateV2): Promise<void> {
    if (this.generation > 0 && state.stateGeneration <= this.generation) {
      throw new StateRestoreError("la generación debe avanzar");
    }
    this.v2 = state;
    this.generation = state.stateGeneration;
    this.v1 = null;
  }

  async migrate(
    _userId: string,
    migrate: (state: DeviceStateV1) => Promise<DeviceStateV2>,
  ): Promise<DeviceStateV2 | null> {
    if (this.v2) return this.v2;
    if (!this.v1) return null;
    const next = await migrate(this.v1);
    this.v2 = next;
    this.generation = next.stateGeneration;
    this.v1 = null;
    return next;
  }
}

function bundle(keys: { identityKey: string; signingKey: string }, key: RatchetOneTimeKey): DeviceBundle {
  return {
    deviceId: "ana-device",
    identityKey: keys.identityKey,
    signingKey: keys.signingKey,
    signature: "",
    oneTimeKey: { ...key, signature: "" },
  };
}

async function main(): Promise<void> {
  const ana = await libolmBackend.createAccount(5);
  const bob = await libolmBackend.createAccount(5);
  const anaKeys = ana.identityKeys();
  const bobKeys = bob.identityKeys();
  const anaSession = await libolmBackend.startOutbound(ana, bundle(bobKeys, bob.oneTimeKeys()[0]!));
  const first = anaSession.encrypt("inicio");
  const inbound = await libolmBackend.startInbound(bob, anaKeys.identityKey, first);
  const bobSession = inbound.session;
  assert.equal(inbound.plaintext, "inicio");
  const reply = bobSession.encrypt("respuesta");
  assert.equal(anaSession.decrypt(reply.type, reply.body), "respuesta");

  const state: DeviceStateV1 = {
    userId: "bob",
    deviceId: "bob-device",
    account: bob.pickle(KEY),
    sessions: { [PEER]: bobSession.pickle(KEY) },
    pins: {},
    knownDevices: { [PEER]: true },
    pickleKey: KEY,
    published: true,
  };

  const published: { deviceId: string; oneTimeKeys: number }[] = [];
  const remote = {
    deviceId: "bob-device",
    identityKey: bobKeys.identityKey,
    signingKey: bobKeys.signingKey,
    bundleSignature: "",
    oneTimeKeys: 0,
  };
  const api: DeviceApi = {
    async publish(input) {
      published.push({ deviceId: input.deviceId, oneTimeKeys: input.oneTimeKeys.length });
      return { oneTimeKeys: input.oneTimeKeys.length };
    },
    async ownDevices() {
      return [remote];
    },
    async listDevices() {
      return [];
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
  };
  const backends: MigrationBackends = {
    libolm: libolmBackend,
    vodozemac: {
      importAccount: importLibolmAccount,
      importSession: importLibolmSession,
      unpickleAccount: vodozemacBackend.unpickleAccount.bind(vodozemacBackend),
      unpickleSession: vodozemacBackend.unpickleSession.bind(vodozemacBackend),
    },
  };
  const continuity: ContinuityProbe = async (session) => {
    const probe = anaSession.encrypt("prueba");
    if (session.decrypt(probe.type, probe.body) !== "prueba") return false;
    const answer = session.encrypt("respuesta-prueba");
    return anaSession.decrypt(answer.type, answer.body) === "respuesta-prueba";
  };

  const store = new MemoryStore(state);
  const result = await migrateClientDevice({
    userId: "bob",
    store,
    api,
    backends,
    continuity,
    lock: async (_userId, run) => run(),
  });
  if (!result.ok) throw new Error(result.reason);
  assert.equal(result.ok, true);
  assert.equal(result.state.sessionStatus?.[PEER], "imported-validated");
  assert.equal(result.state.stateGeneration, 3, "pending + publish + confirmación de OTK");
  assert.ok(published.length >= 1, "se publicaron OTK");
  assert.ok(published[0]!.oneTimeKeys > 0);
  assert.equal(store.v2?.stateVersion, 2);

  const failedApi: DeviceApi = {
    ...api,
    async publish() {
      throw new Error("red");
    },
  };
  const failedStore = new MemoryStore(state);
  const failed = await migrateClientDevice({
    userId: "bob",
    store: failedStore,
    api: failedApi,
    backends,
    continuity,
    lock: async (_userId, run) => run(),
  });
  if (!failed.ok) throw new Error(failed.reason);
  assert.equal(failed.ok, true);
  assert.ok(failed.notices.some((notice) => notice.kind === "otk-pending"));
  assert.ok(
    failedStore.v2?.notices?.some((notice) => notice.kind === "otk-pending"),
    "el aviso otk-pending queda persistido",
  );
  assert.equal(
    failed.state.stateGeneration,
    failedStore.v2?.stateGeneration,
    "el estado devuelto coincide con el persistido",
  );

  const recoveryStore = new MemoryStore(state);
  let revoked = false;
  const recovered = await recoverClientDevice({
    userId: "bob",
    store: recoveryStore,
    api,
    backends,
    createAccount: () => vodozemacBackend.createAccount(20),
    lock: async (_userId, run) => run(),
    revokeDevice: async () => {
      revoked = true;
    },
  });
  if (!recovered.ok) throw new Error(recovered.reason);
  assert.equal(recovered.ok, true);
  assert.equal(recovered.state.recovery?.state, "completed");
  assert.equal(recovered.state.legacySessions?.[PEER], state.sessions[PEER]);
  assert.equal(recovered.state.accounts.libolm, state.account);
  assert.equal(revoked, true);

  // A4: una recuperación interrumpida se reanuda desde el estado v2 guardado.
  const interruptedStore = new MemoryStore(state);
  let attempts = 0;
  const flakyApi: DeviceApi = {
    ...api,
    async publish(input) {
      attempts += 1;
      if (attempts === 1) throw new Error("red al publicar");
      return { oneTimeKeys: input.oneTimeKeys.length };
    },
  };
  const interrupted = await recoverClientDevice({
    userId: "bob",
    store: interruptedStore,
    api: flakyApi,
    backends,
    createAccount: () => vodozemacBackend.createAccount(20),
    password: "contraseña",
    lock: async (_userId, run) => run(),
    revokeDevice: async () => {},
  });
  assert.equal(interrupted.ok, false);
  assert.equal(
    interrupted.ok ? null : interrupted.recovery?.state,
    "identity-generated",
    "la recuperación queda persistida a medias",
  );
  const resumed = await recoverClientDevice({
    userId: "bob",
    store: interruptedStore,
    api: flakyApi,
    backends,
    createAccount: () => vodozemacBackend.createAccount(20),
    password: "contraseña",
    lock: async (_userId, run) => run(),
    revokeDevice: async () => {},
  });
  if (!resumed.ok) throw new Error(resumed.reason);
  assert.equal(resumed.ok, true);
  assert.equal(resumed.state.recovery?.state, "completed");
  assert.equal(interruptedStore.v2?.recovery?.state, "completed");

  const missing = await migrateClientDevice({
    userId: "bob",
    store: new MemoryStore({ ...state, account: "cuenta-invalida" }),
    api,
    backends,
    lock: async (_userId, run) => run(),
  });
  if (missing.ok) throw new Error("cuenta inválida migrada");
  assert.equal(missing.ok, false);
  assert.equal(missing.reason, "account-import-failed");
  assert.ok(missing.recovery);

  anaSession.free();
  bobSession.free();
  ana.free();
  bob.free();
  console.log("ok - integración cliente/servidor C2.4");
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
