/**
 * Prueba de migración C2.2 con libolm y vodozemac reales.
 *
 * Crea una conversación libolm, migra la cuenta y la sesión de Bob, demuestra
 * continuación bidireccional y comprueba las clasificaciones de éxito, sesión
 * legacy y fallo de cuenta. No forma parte de `npm test` por la toolchain Rust.
 */
import assert from "node:assert/strict";
import { createRequire } from "node:module";

import Olm from "@matrix-org/olm";

import {
  migrateDeviceState,
  type DeviceStateV1,
  type ContinuityProbe,
} from "../src/lib/e2e-migration.ts";
import { libolmBackend } from "../src/lib/e2e-libolm.ts";
import {
  importLibolmAccount,
  importLibolmSession,
  vodozemacBackend,
} from "../src/lib/e2e-vodozemac.ts";
import type { DeviceBundle, RatchetOneTimeKey } from "../src/lib/e2e-ratchet.ts";
import { setVodozemac, type VodozemacModule } from "../src/lib/vodozemac-runtime.ts";
import { setOlm, type OlmFactory } from "../src/lib/olm-runtime.ts";

const require = createRequire(import.meta.url);
const wrapper = require("../src/lib/vodozemac/pkg-node/vodozemac_wrapper.js") as VodozemacModule;
setVodozemac(wrapper);
setOlm(Olm as unknown as OlmFactory);

const KEY = "00112233445566778899aabbccddeeff".repeat(2);
const PEER = "ana:phone";

function bundle(
  keys: { identityKey: string; signingKey: string },
  key: RatchetOneTimeKey,
): DeviceBundle {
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
  const anaSession = await libolmBackend.startOutbound(
    ana,
    bundle(bobKeys, bob.oneTimeKeys()[0]!),
  );
  const first = anaSession.encrypt("inicio");
  const inbound = await libolmBackend.startInbound(bob, anaKeys.identityKey, first);
  assert.equal(inbound.plaintext, "inicio");
  const bobSession = inbound.session;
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

  const continuity: ContinuityProbe = async (session) => {
    const probe = anaSession.encrypt("prueba");
    if (session.decrypt(probe.type, probe.body) !== "prueba") return false;
    const answer = session.encrypt("respuesta-prueba");
    return anaSession.decrypt(answer.type, answer.body) === "respuesta-prueba";
  };

  const outcome = await migrateDeviceState({
    state,
    backends: {
      libolm: libolmBackend,
      vodozemac: {
        importAccount: importLibolmAccount,
        importSession: importLibolmSession,
        unpickleAccount: vodozemacBackend.unpickleAccount.bind(vodozemacBackend),
        unpickleSession: vodozemacBackend.unpickleSession.bind(vodozemacBackend),
      },
    },
    continuity,
  });
  if (!outcome.ok) throw new Error(outcome.reason);
  assert.equal(outcome.ok, true);
  assert.equal(outcome.state.stateVersion, 2);
  assert.equal(outcome.state.stateGeneration, 1);
  assert.equal(outcome.state.accounts.libolm, state.account);
  assert.ok(outcome.state.accounts.vodozemac);
  assert.equal(outcome.state.sessionStatus?.[PEER], "imported-validated");
  assert.equal(outcome.report.validated, 1);
  assert.equal(outcome.state.legacySessions, undefined);

  const migrated = await vodozemacBackend.unpickleSession(
    outcome.state.sessions[PEER]!.pickle,
    KEY,
  );
  const next = anaSession.encrypt("posterior");
  assert.equal(migrated.decrypt(next.type, next.body), "posterior");
  migrated.free();

  const unverified = await migrateDeviceState({
    state,
    backends: {
      libolm: libolmBackend,
      vodozemac: {
        importAccount: importLibolmAccount,
        importSession: importLibolmSession,
        unpickleAccount: vodozemacBackend.unpickleAccount.bind(vodozemacBackend),
        unpickleSession: vodozemacBackend.unpickleSession.bind(vodozemacBackend),
      },
    },
  });
  if (!unverified.ok) throw new Error(unverified.reason);
  assert.equal(unverified.ok, true);
  assert.equal(unverified.state.sessionStatus?.[PEER], "imported-unverified");
  assert.equal(unverified.state.legacySessions?.[PEER], bobSession.pickle(KEY));

  const legacy = await migrateDeviceState({
    state: { ...state, sessions: { [PEER]: "pickle-invalido" } },
    backends: {
      libolm: libolmBackend,
      vodozemac: {
        importAccount: importLibolmAccount,
        importSession: importLibolmSession,
        unpickleAccount: vodozemacBackend.unpickleAccount.bind(vodozemacBackend),
        unpickleSession: vodozemacBackend.unpickleSession.bind(vodozemacBackend),
      },
    },
  });
  if (!legacy.ok) throw new Error(legacy.reason);
  assert.equal(legacy.ok, true);
  assert.equal(legacy.state.sessionStatus?.[PEER], "receive-only");
  assert.equal(legacy.state.legacySessions?.[PEER], "pickle-invalido");
  assert.equal(legacy.report.receiveOnly, 1);

  const failed = await migrateDeviceState({
    state: { ...state, account: "cuenta-invalida" },
    backends: {
      libolm: libolmBackend,
      vodozemac: {
        importAccount: importLibolmAccount,
        importSession: importLibolmSession,
        unpickleAccount: vodozemacBackend.unpickleAccount.bind(vodozemacBackend),
        unpickleSession: vodozemacBackend.unpickleSession.bind(vodozemacBackend),
      },
    },
  });
  assert.equal(failed.ok, false);
  if (failed.ok) throw new Error("una cuenta inválida no debe migrar");
  assert.equal(failed.reason, "account-import-failed");

  anaSession.free();
  bobSession.free();
  ana.free();
  bob.free();
  console.log("ok - migración C2.2 y clasificación de sesiones");
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
