/**
 * Prueba C2.4 del camino de mensajes v2 con sesiones vodozemac ya establecidas.
 *
 * Usa un directorio "fresco" en el estado (verified) para que la prueba no
 * dependa de la base de transparencia; el resto es criptografía real.
 */
import assert from "node:assert/strict";
import { createRequire } from "node:module";

import type { DeviceApi, ThreadMessage } from "../src/lib/e2e-v2-device.ts";
import type { DeviceStateV2 } from "../src/lib/e2e-migration.ts";
import type { DeviceBundle } from "../src/lib/e2e-ratchet.ts";
import { vodozemacBackend } from "../src/lib/e2e-vodozemac.ts";
import { encryptForDevicesV2, decryptThreadV2 } from "../src/lib/e2e-v2-device-v2.ts";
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

  aliceSession.free();
  bobSession.free();
  alice.free();
  bob.free();
  console.log("ok - mensajes v2 con vodozemac");
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
