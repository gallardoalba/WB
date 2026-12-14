/**
 * Prueba C2.4 del camino de mensajes v2 con sesiones vodozemac ya establecidas.
 *
 * Usa un directorio "fresco" en el estado (verified) para que la prueba no
 * dependa de la base de transparencia; el resto es criptografía real.
 */
import assert from "node:assert/strict";
import { createRequire } from "node:module";

import Olm from "@matrix-org/olm";

import type { DeviceApi, ThreadMessage } from "../src/lib/e2e-v2-device.ts";
import type { DeviceStateV2 } from "../src/lib/e2e-migration.ts";
import type { DeviceBundle } from "../src/lib/e2e-ratchet.ts";
import { bundleMessage, oneTimeKeyMessage } from "../src/lib/e2e-v2-format.ts";
import { libolmBackend } from "../src/lib/e2e-libolm.ts";
import * as v2 from "../src/lib/e2e-v2.ts";
import { vodozemacBackend } from "../src/lib/e2e-vodozemac.ts";
import { decryptThreadV2, encryptForDevicesV2 } from "../src/lib/e2e-v2-device-v2.ts";
import { setOlm, type OlmFactory } from "../src/lib/olm-runtime.ts";
import { setVodozemac, type VodozemacModule } from "../src/lib/vodozemac-runtime.ts";

const require = createRequire(import.meta.url);
const wrapper = require("../src/lib/vodozemac/pkg-node/vodozemac_wrapper.js") as VodozemacModule;
setVodozemac(wrapper);

const KEY = "00112233445566778899aabbccddeeff".repeat(2);
const PEER = "peer-device";

function bundle(bob: { identityKey: string; signingKey: string }, otk: string): DeviceBundle {
  return {
    deviceId: PEER,
    identityKey: bob.identityKey,
    signingKey: bob.signingKey,
    signature: "",
    oneTimeKey: { keyId: "otk", key: otk, signature: "" },
  };
}

function state(
  userId: string,
  deviceId: string,
  account: string,
  peer: string,
  peerKey: string,
  session: string,
  keys: { identityKey: string; signingKey: string },
): DeviceStateV2 {
  return {
    stateVersion: 2,
    stateGeneration: 1,
    userId,
    deviceId,
    accounts: { vodozemac: account },
    sessions: { [peerKey]: { lib: "vodozemac", protocol: 2, pickle: session } },
    pins: { [peerKey]: keys },
    knownDevices: { [peerKey]: true },
    verified: {
      [peerKey]: {
        identityKey: keys.identityKey,
        signingKey: keys.signingKey,
        root: "root",
        checkedAt: new Date().toISOString(),
      },
    },
    pickleKey: KEY,
  };
}

async function main(): Promise<void> {
  await Olm.init();
  setOlm(Olm as unknown as OlmFactory);
  const alice = await vodozemacBackend.createAccount(5);
  const bob = await vodozemacBackend.createAccount(5);
  const aliceKeys = alice.identityKeys();
  const bobKeys = bob.identityKeys();
  const aliceSession = await vodozemacBackend.startOutbound(
    alice,
    bundle(bobKeys, bob.oneTimeKeys()[0]!.key),
  );
  const first = aliceSession.encrypt("inicio");
  const inbound = await vodozemacBackend.startInbound(bob, aliceKeys.identityKey, first);
  const bobSession = inbound.session;
  assert.equal(inbound.plaintext, "inicio");
  const reply = bobSession.encrypt("respuesta");
  assert.equal(aliceSession.decrypt(reply.type, reply.body), "respuesta");

  const aliceState = state(
    "alice",
    "alice-device",
    alice.pickle(KEY),
    PEER,
    `bob:${PEER}`,
    aliceSession.pickle(KEY),
    { identityKey: bobKeys.identityKey, signingKey: bobKeys.signingKey },
  );
  const bobState = state(
    "bob",
    PEER,
    bob.pickle(KEY),
    "alice-device",
    "alice:alice-device",
    bobSession.pickle(KEY),
    { identityKey: aliceKeys.identityKey, signingKey: aliceKeys.signingKey },
  );

  const api: DeviceApi = {
    async publish() {
      return { oneTimeKeys: 0 };
    },
    async listDevices(userId) {
      return [
        userId === "bob"
          ? { deviceId: PEER, ...bobKeys, bundleSignature: "" }
          : { deviceId: "alice-device", ...aliceKeys, bundleSignature: "" },
      ];
    },
    async ownDevices() {
      return [];
    },
    async claim() {
      throw new Error("la sesión ya existe");
    },
    async deviceProof() {
      throw new Error("no debería pedirse prueba con verified fresco");
    },
    async consistencyProof() {
      throw new Error("no usado");
    },
  };

  const payload = await encryptForDevicesV2({
    session: { state: aliceState, account: alice, backend: vodozemacBackend },
    api,
    conversation: "c2.4",
    text: "hola v2",
    peerUserId: "bob",
  });
  assert.equal(payload.envelopes.length, 1);
  assert.equal(payload.envelopes[0]!.type, 1);

  const messages: ThreadMessage[] = [
    {
      id: "m1",
      senderId: "alice",
      senderDeviceId: "alice-device",
      envelopes: [
        {
          keyId: PEER,
          ciphertext: payload.envelopes[0]!.body,
          protocol: 2,
          type: payload.envelopes[0]!.type,
        },
      ],
    },
  ];
  const decoded = await decryptThreadV2({
    session: { state: bobState, account: bob, backend: vodozemacBackend },
    api,
    conversation: "c2.4",
    peerUserId: "alice",
    messages,
  });
  assert.deepEqual(decoded.failures, []);
  assert.equal(decoded.messages[0]?.text, "hola v2");

  // Fallback real: la sesión vodozemac importada está rota y la legacy libolm
  // descifra. Al ganar la legacy, la activa debe descartarse para que el envío
  // no siga usando una sesión de la que el peer no puede leer.
  const aliceLib = await libolmBackend.createAccount(3);
  const bobLib = await libolmBackend.createAccount(2);
  const aliceLibKeys = aliceLib.identityKeys();
  const bobLibKeys = bobLib.identityKeys();
  const libOtk = bobLib.oneTimeKeys()[0]!;
  const aliceLibSession = await libolmBackend.startOutbound(aliceLib, {
    deviceId: "bob-lib",
    identityKey: bobLibKeys.identityKey,
    signingKey: bobLibKeys.signingKey,
    signature: "",
    oneTimeKey: { ...libOtk, signature: "" },
  });
  const libFirst = v2.encrypt(aliceLibSession as unknown as v2.OlmSession, {
    conversation: "legacy",
    text: "inicio legacy",
  });
  const libInbound = await libolmBackend.startInbound(
    bobLib,
    aliceLibKeys.identityKey,
    libFirst,
  );
  const bobLibSession = libInbound.session;
  // La sesión saliente no pasa a mensajes normales hasta que recibe una
  // respuesta; se establece igual que en una conversación real.
  const libReply = v2.encrypt(bobLibSession as unknown as v2.OlmSession, {
    conversation: "legacy",
    text: "respuesta legacy",
  });
  assert.equal(
    v2.decrypt(aliceLibSession as unknown as v2.OlmSession, libReply, "legacy"),
    "respuesta legacy",
  );
  const libNormal = v2.encrypt(aliceLibSession as unknown as v2.OlmSession, {
    conversation: "legacy",
    text: "mensaje legacy",
  });
  assert.equal(libNormal.type, 1, "el mensaje legacy debe ser normal");

  const wrongA = await vodozemacBackend.createAccount(1);
  const wrongB = await vodozemacBackend.createAccount(1);
  const wrongKeys = wrongB.identityKeys();
  const wrongSession = await vodozemacBackend.startOutbound(
    wrongA,
    bundle(wrongKeys, wrongB.oneTimeKeys()[0]!.key),
  );
  const legacyBob = await vodozemacBackend.createAccount(2);
  const legacyBobKeys = legacyBob.identityKeys();
  const peerKey = `alice-lib:alice-lib-device`;
  const legacyState: DeviceStateV2 = {
    stateVersion: 2,
    stateGeneration: 1,
    userId: "bob",
    deviceId: "bob-legacy",
    accounts: { vodozemac: legacyBob.pickle(KEY) },
    sessions: {
      [peerKey]: { lib: "vodozemac", protocol: 2, pickle: wrongSession.pickle(KEY) },
    },
    legacySessions: { [peerKey]: bobLibSession.pickle(KEY) },
    sessionStatus: { [peerKey]: "imported-unverified" },
    pins: { [peerKey]: aliceLibKeys },
    knownDevices: { [peerKey]: true },
    verified: {
      [peerKey]: {
        identityKey: aliceLibKeys.identityKey,
        signingKey: aliceLibKeys.signingKey,
        root: "root",
        checkedAt: new Date().toISOString(),
      },
    },
    pickleKey: KEY,
  };
  const legacyApi: DeviceApi = {
    async publish() {
      return { oneTimeKeys: 0 };
    },
    async listDevices() {
      return [{ deviceId: "alice-lib-device", ...aliceLibKeys, bundleSignature: "" }];
    },
    async ownDevices() {
      return [];
    },
    async claim() {
      const otk = aliceLib.oneTimeKeys()[0]!;
      return {
        deviceId: "alice-lib-device",
        identityKey: aliceLibKeys.identityKey,
        signingKey: aliceLibKeys.signingKey,
        signature: aliceLib.sign(
          bundleMessage("alice-lib-device", aliceLibKeys.identityKey, aliceLibKeys.signingKey),
        ),
        oneTimeKey: {
          ...otk,
          signature: aliceLib.sign(
            oneTimeKeyMessage("alice-lib-device", otk.keyId, otk.key),
          ),
        },
      };
    },
    async deviceProof() {
      throw new Error("no debería pedirse prueba con verified fresco");
    },
    async consistencyProof() {
      throw new Error("no usado");
    },
  };
  const legacyMessage: ThreadMessage = {
    id: "legacy-1",
    senderId: "alice-lib",
    senderDeviceId: "alice-lib-device",
    envelopes: [
      {
        keyId: "bob-legacy",
        ciphertext: libNormal.body,
        protocol: 2,
        type: libNormal.type,
      },
    ],
  };
  const legacyDecoded = await decryptThreadV2({
    session: { state: legacyState, account: legacyBob, backend: vodozemacBackend },
    api: legacyApi,
    conversation: "legacy",
    peerUserId: "alice-lib",
    messages: [legacyMessage],
  });
  if (legacyDecoded.failures.length > 0) console.error("fallos legacy", legacyDecoded.failures);
  assert.deepEqual(legacyDecoded.failures, []);
  assert.equal(legacyDecoded.messages[0]?.text, "mensaje legacy");
  assert.equal(
    legacyState.sessions[peerKey],
    undefined,
    "la sesión vodozemac rota se descarta al ganar la legacy",
  );

  const recoveredPayload = await encryptForDevicesV2({
    session: { state: legacyState, account: legacyBob, backend: vodozemacBackend },
    api: legacyApi,
    conversation: "legacy",
    text: "nueva sesión",
    peerUserId: "alice-lib",
  });
  assert.equal(recoveredPayload.envelopes[0]!.type, 0, "tras el fallback se abre sesión nueva");
  const recoveredInbound = await libolmBackend.startInbound(
    aliceLib,
    legacyBobKeys.identityKey,
    { type: recoveredPayload.envelopes[0]!.type, body: recoveredPayload.envelopes[0]!.body },
  );
  assert.equal(
    v2.openSealedRecord(recoveredInbound.plaintext, "legacy"),
    "nueva sesión",
  );

  // Un mensaje de la sesión libolm antigua no puede borrar la sesión nueva.
  const oldLegacy = v2.encrypt(aliceLibSession as unknown as v2.OlmSession, {
    conversation: "legacy",
    text: "mensaje antiguo",
  });
  const afterFallback = await decryptThreadV2({
    session: { state: legacyState, account: legacyBob, backend: vodozemacBackend },
    api: legacyApi,
    conversation: "legacy",
    peerUserId: "alice-lib",
    messages: [
      {
        id: "legacy-2",
        senderId: "alice-lib",
        senderDeviceId: "alice-lib-device",
        envelopes: [
          {
            keyId: "bob-legacy",
            ciphertext: oldLegacy.body,
            protocol: 2,
            type: oldLegacy.type,
          },
        ],
      },
    ],
  });
  assert.deepEqual(afterFallback.failures, []);
  assert.equal(afterFallback.messages[0]?.text, "mensaje antiguo");
  assert.ok(
    legacyState.sessions[peerKey],
    "un mensaje de la sesión antigua no borra la sesión nueva",
  );

  const newReply = v2.encrypt(recoveredInbound.session as unknown as v2.OlmSession, {
    conversation: "legacy",
    text: "respuesta nueva",
  });
  const afterReply = await decryptThreadV2({
    session: { state: legacyState, account: legacyBob, backend: vodozemacBackend },
    api: legacyApi,
    conversation: "legacy",
    peerUserId: "alice-lib",
    messages: [
      {
        id: "nueva-1",
        senderId: "alice-lib",
        senderDeviceId: "alice-lib-device",
        envelopes: [
          {
            keyId: "bob-legacy",
            ciphertext: newReply.body,
            protocol: 2,
            type: newReply.type,
          },
        ],
      },
    ],
  });
  assert.deepEqual(afterReply.failures, []);
  assert.equal(afterReply.messages[0]?.text, "respuesta nueva");

  wrongSession.free();
  recoveredInbound.session.free();
  wrongA.free();
  wrongB.free();
  aliceLibSession.free();
  bobLibSession.free();
  aliceLib.free();
  bobLib.free();
  legacyBob.free();

  aliceSession.free();
  bobSession.free();
  alice.free();
  bob.free();
  console.log("ok - mensajes v2 con vodozemac y fallback legacy");
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
