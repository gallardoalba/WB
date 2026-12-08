/**
 * Prueba de interoperabilidad C1 entre libolm y la envoltura vodozemac.
 *
 * Se ejecuta después de `scripts/vodozemac-build.ts`. Comprueba las dos
 * direcciones del protocolo Olm, firmas, pickles de cuenta y continuidad de una
 * sesión libolm existente. No forma parte de `npm test` porque necesita Rust y
 * el artefacto WASM generado.
 */
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

import * as v2 from "../src/lib/e2e-v2.ts";
import type { OlmAccount, OlmSession, OlmUtility } from "../src/lib/e2e-v2.ts";
import { bundleMessage, oneTimeKeyMessage } from "../src/lib/e2e-v2-format.ts";

type LibOlm = {
  init(): Promise<void>;
  Account: new () => OlmAccount;
  Session: new () => OlmSession;
  Utility: new () => OlmUtility;
};

type VodKeys = { curve25519: string; ed25519: string };

type VodSession = {
  sessionId(): string;
  encrypt(plaintext: string): string;
  decrypt(type: number, body: string): string;
  pickle(key: string): string;
  free(): void;
};

type VodInbound = {
  session(): VodSession;
  takePlaintext(): string;
  free(): void;
};

type VodAccount = {
  identityKeys(): string;
  sign(message: string): string;
  generateOneTimeKeys(count: number): void;
  oneTimeKeys(): string;
  createInboundSession(identityKey: string, preKey: string): VodInbound;
  createOutboundSession(identityKey: string, oneTimeKey: string): VodSession;
  pickle(key: string): string;
  maxOneTimeKeys(): number;
  storedOneTimeKeyCount(): number;
  free(): void;
};

type VodAccountConstructor = {
  new (): VodAccount;
  fromLibolmPickle(pickle: string, key: string): VodAccount;
  fromPickle(pickle: string, key: string): VodAccount;
};

type VodSessionConstructor = {
  fromLibolmPickle(pickle: string, key: string): VodSession;
  fromPickle(pickle: string, key: string): VodSession;
};

type VodModule = {
  VodAccount: VodAccountConstructor;
  VodSession: VodSessionConstructor;
  verifySignature(signingKey: string, message: string, signature: string): boolean;
};

type Envelope = { type: number; body: string };

const require = createRequire(import.meta.url);
const wrapper = path.join(
  process.cwd(),
  "src",
  "lib",
  "vodozemac",
  "pkg-node",
  "vodozemac_wrapper.js",
);
if (!existsSync(wrapper)) {
  throw new Error(`Falta ${wrapper}; ejecuta antes npm run vodozemac:build.`);
}

const Olm = require("@matrix-org/olm") as LibOlm;
const v = require(wrapper) as VodModule;

const LIBOLM_PICKLE_KEY = "spike-key";
const NATIVE_PICKLE_KEY = "00112233445566778899aabbccddeeff".repeat(2);

function libAccount(): OlmAccount {
  const account = new Olm.Account();
  account.create();
  account.generate_one_time_keys(5);
  return account;
}

function libKeys(account: OlmAccount): { identityKey: string; signingKey: string } {
  const keys = JSON.parse(account.identity_keys()) as { curve25519: string; ed25519: string };
  return { identityKey: keys.curve25519, signingKey: keys.ed25519 };
}

function libOtk(account: OlmAccount): string {
  const keys = JSON.parse(account.one_time_keys()) as { curve25519: Record<string, string> };
  const key = Object.values(keys.curve25519)[0];
  assert.ok(key, "libolm no generó una clave de un solo uso");
  return key;
}

function vodKeys(account: VodAccount): VodKeys {
  return JSON.parse(account.identityKeys()) as VodKeys;
}

function vodOtk(account: VodAccount): string {
  const keys = JSON.parse(account.oneTimeKeys()) as Record<string, string>;
  const key = Object.values(keys)[0];
  assert.ok(key, "vodozemac no generó una clave de un solo uso");
  return key;
}

function test(name: string, fn: () => void): void {
  try {
    fn();
    console.log(`ok - ${name}`);
  } catch (error) {
    console.error(`not ok - ${name}`);
    console.error(error);
    process.exitCode = 1;
  }
}

Olm.init().then(() => {
  test("canonical bundle and OTK signatures cross-verify", () => {
    const lib = libAccount();
    const vod = new v.VodAccount();
    vod.generateOneTimeKeys(1);
    const lk = libKeys(lib);
    const vk = vodKeys(vod);
    assert.match(lk.identityKey, /^[A-Za-z0-9+/]{43}$/);
    assert.match(vk.curve25519, /^[A-Za-z0-9+/]{43}$/);

    const bundle = bundleMessage("c1-device", vk.curve25519, vk.ed25519);
    const bundleSignature = vod.sign(bundle);
    assert.equal(v.verifySignature(vk.ed25519, bundle, bundleSignature), true);
    const [keyId, key] = Object.entries(
      JSON.parse(vod.oneTimeKeys()) as Record<string, string>,
    )[0]!;
    assert.ok(keyId && key, "vodozemac no generó una OTK");
    const oneTime = oneTimeKeyMessage("c1-device", keyId, key);
    const oneTimeSignature = vod.sign(oneTime);

    const utility = new Olm.Utility();
    try {
      utility.ed25519_verify(vk.ed25519, bundle, bundleSignature);
      utility.ed25519_verify(vk.ed25519, oneTime, oneTimeSignature);
      assert.throws(() =>
        utility.ed25519_verify(vk.ed25519, `${bundle}|alterado`, bundleSignature),
      );
      utility.ed25519_verify(lk.signingKey, bundle, lib.sign(bundle));
    } finally {
      utility.free();
      lib.free();
    }
  });

  test("public reference vectors verify with vodozemac", () => {
    const fixture = JSON.parse(
      readFileSync(
        path.join(process.cwd(), "tests", "fixtures", "vodozemac-vectors.json"),
        "utf8",
      ),
    ) as {
      bundle: { signingKey: string; message: string; signature: string };
      oneTimeKey: { message: string; signature: string };
    };
    assert.equal(
      v.verifySignature(
        fixture.bundle.signingKey,
        fixture.bundle.message,
        fixture.bundle.signature,
      ),
      true,
    );
    assert.equal(
      v.verifySignature(
        fixture.bundle.signingKey,
        fixture.oneTimeKey.message,
        fixture.oneTimeKey.signature,
      ),
      true,
    );
    assert.equal(
      v.verifySignature(
        fixture.bundle.signingKey,
        `${fixture.bundle.message}|alterado`,
        fixture.bundle.signature,
      ),
      false,
    );
  });

  test("libolm account pickle imports into vodozemac", () => {
    const lib = libAccount();
    const lk = libKeys(lib);
    const pickle = lib.pickle(LIBOLM_PICKLE_KEY);
    const vod = v.VodAccount.fromLibolmPickle(pickle, LIBOLM_PICKLE_KEY);
    assert.deepEqual(vodKeys(vod), { curve25519: lk.identityKey, ed25519: lk.signingKey });
    assert.equal(vod.sign("same"), lib.sign("same"));
    lib.free();
  });

  test("libolm one-time keys survive the account import", () => {
    const libRecipient = libAccount();
    const imported = v.VodAccount.fromLibolmPickle(
      libRecipient.pickle(LIBOLM_PICKLE_KEY),
      LIBOLM_PICKLE_KEY,
    );
    assert.equal(imported.storedOneTimeKeyCount(), 5);

    const libSender = libAccount();
    const session = new Olm.Session();
    session.create_outbound(libSender, libKeys(libRecipient).identityKey, libOtk(libRecipient));
    const first = session.encrypt("clave importada");
    const inbound = imported.createInboundSession(libKeys(libSender).identityKey, first.body);
    assert.equal(inbound.takePlaintext(), "clave importada");
    assert.equal(imported.storedOneTimeKeyCount(), 4);
    session.free();
    libSender.free();
    libRecipient.free();
  });

  test("vodozemac account pickle round-trips with an explicit key", () => {
    const vod = new v.VodAccount();
    const keys = vodKeys(vod);
    const pickle = vod.pickle(NATIVE_PICKLE_KEY);
    const restored = v.VodAccount.fromPickle(pickle, NATIVE_PICKLE_KEY);
    assert.deepEqual(vodKeys(restored), keys);
    assert.equal(restored.sign("same"), vod.sign("same"));
    assert.throws(
      () => vod.pickle("short"),
      (error: unknown) => (error as { code?: string }).code === "invalid-key",
    );
    assert.throws(
      () => v.VodAccount.fromPickle(pickle, "short"),
      (error: unknown) => (error as { code?: string }).code === "invalid-key",
    );
  });

  test("the unsafe vodozemac -> libolm export is not exposed", () => {
    assert.equal("toLibolmPickle" in v.VodAccount, false);
    assert.equal("toLibolmPickle" in v.VodSession, false);
  });

  test("one-time-key generation is bounded", () => {
    const account = new v.VodAccount();
    assert.equal(account.maxOneTimeKeys(), 50);
    assert.throws(
      () => account.generateOneTimeKeys(51),
      (error: unknown) => (error as { code?: string }).code === "resource-limit",
    );
    account.generateOneTimeKeys(50);
    assert.equal(account.storedOneTimeKeyCount(), 50);
    account.free();
  });

  test("vodozemac inbound consumes the one-time key", () => {
    const lib = libAccount();
    const vod = new v.VodAccount();
    vod.generateOneTimeKeys(1);
    const lk = libKeys(lib);
    const vk = vodKeys(vod);
    assert.equal(vod.storedOneTimeKeyCount(), 1);

    const session = new Olm.Session();
    session.create_outbound(lib, vk.curve25519, vodOtk(vod));
    const first = session.encrypt("una vez");

    vod.createInboundSession(lk.identityKey, first.body);
    assert.equal(vod.storedOneTimeKeyCount(), 0);
    assert.throws(() => vod.createInboundSession(lk.identityKey, first.body));
    session.free();
    lib.free();
  });

  test("libolm outbound -> vodozemac inbound and reply", () => {
    const lib = libAccount();
    const vod = new v.VodAccount();
    vod.generateOneTimeKeys(1);
    const lk = libKeys(lib);
    const vk = vodKeys(vod);

    const session = new Olm.Session();
    session.create_outbound(lib, vk.curve25519, vodOtk(vod));
    const first = session.encrypt("hola desde libolm");
    assert.equal(first.type, 0);

    const inbound = vod.createInboundSession(lk.identityKey, first.body);
    assert.equal(inbound.takePlaintext(), "hola desde libolm");
    const vodSession = inbound.session();
    assert.equal(vodSession.sessionId(), session.session_id());

    const reply = JSON.parse(vodSession.encrypt("respuesta desde vodozemac")) as Envelope;
    assert.equal(reply.type, 1);
    assert.equal(session.decrypt(reply.type, reply.body), "respuesta desde vodozemac");

    const next = session.encrypt("otra de libolm");
    assert.equal(vodSession.decrypt(next.type, next.body), "otra de libolm");
    session.free();
    lib.free();
  });

  test("vodozemac decrypts out-of-order and rejects replay", () => {
    const lib = libAccount();
    const vod = new v.VodAccount();
    vod.generateOneTimeKeys(1);
    const lk = libKeys(lib);
    const vk = vodKeys(vod);

    const session = new Olm.Session();
    session.create_outbound(lib, vk.curve25519, vodOtk(vod));
    const first = session.encrypt("uno");
    const vodSession = vod.createInboundSession(lk.identityKey, first.body).session();

    const reply = JSON.parse(vodSession.encrypt("ack")) as Envelope;
    assert.equal(session.decrypt(reply.type, reply.body), "ack");

    const second = session.encrypt("dos ñandú");
    const third = session.encrypt("tres");
    const fourth = session.encrypt("cuatro");
    assert.equal(vodSession.decrypt(fourth.type, fourth.body), "cuatro");
    assert.equal(vodSession.decrypt(third.type, third.body), "tres");
    assert.equal(vodSession.decrypt(second.type, second.body), "dos ñandú");
    assert.throws(() => vodSession.decrypt(second.type, second.body));

    session.free();
    lib.free();
  });

  test("vodozemac outbound -> libolm out-of-order and replay", () => {
    const vod = new v.VodAccount();
    const lib = libAccount();
    const vk = vodKeys(vod);
    const lk = libKeys(lib);

    const session = vod.createOutboundSession(lk.identityKey, libOtk(lib));
    const first = JSON.parse(session.encrypt("uno")) as Envelope;
    const libSession = new Olm.Session();
    libSession.create_inbound_from(lib, vk.curve25519, first.body);
    lib.remove_one_time_keys(libSession);
    assert.equal(libSession.decrypt(first.type, first.body), "uno");

    const ack = libSession.encrypt("ack");
    assert.equal(session.decrypt(ack.type, ack.body), "ack");

    const second = JSON.parse(session.encrypt("dos ñandú")) as Envelope;
    const third = JSON.parse(session.encrypt("tres")) as Envelope;
    const fourth = JSON.parse(session.encrypt("cuatro")) as Envelope;
    assert.equal(libSession.decrypt(fourth.type, fourth.body), "cuatro");
    assert.equal(libSession.decrypt(third.type, third.body), "tres");
    assert.equal(libSession.decrypt(second.type, second.body), "dos ñandú");
    assert.throws(() => libSession.decrypt(second.type, second.body));

    libSession.free();
    lib.free();
  });

  test("vodozemac outbound -> vodozemac inbound, out-of-order and replay", () => {
    const alice = new v.VodAccount();
    const bob = new v.VodAccount();
    bob.generateOneTimeKeys(1);
    const aliceKeys = vodKeys(alice);
    const bobKeys = vodKeys(bob);

    const session = alice.createOutboundSession(bobKeys.curve25519, vodOtk(bob));
    const first = JSON.parse(session.encrypt("uno")) as Envelope;
    const bobSession = bob.createInboundSession(aliceKeys.curve25519, first.body).session();

    const ack = JSON.parse(bobSession.encrypt("ack")) as Envelope;
    assert.equal(session.decrypt(ack.type, ack.body), "ack");

    const second = JSON.parse(session.encrypt("dos ñandú")) as Envelope;
    const third = JSON.parse(session.encrypt("tres")) as Envelope;
    const fourth = JSON.parse(session.encrypt("cuatro")) as Envelope;
    assert.equal(bobSession.decrypt(fourth.type, fourth.body), "cuatro");
    assert.equal(bobSession.decrypt(third.type, third.body), "tres");
    assert.equal(bobSession.decrypt(second.type, second.body), "dos ñandú");
    assert.throws(() => bobSession.decrypt(second.type, second.body));
  });

  test("vodozemac outbound -> libolm inbound and reply", () => {
    const vod = new v.VodAccount();
    const lib = libAccount();
    const vk = vodKeys(vod);
    const lk = libKeys(lib);

    const session = vod.createOutboundSession(lk.identityKey, libOtk(lib));
    const first = JSON.parse(session.encrypt("hola desde vodozemac")) as Envelope;
    assert.equal(first.type, 0);

    const libSession = new Olm.Session();
    libSession.create_inbound_from(lib, vk.curve25519, first.body);
    lib.remove_one_time_keys(libSession);
    assert.equal(libSession.decrypt(first.type, first.body), "hola desde vodozemac");
    assert.equal(libSession.session_id(), session.sessionId());

    const reply = libSession.encrypt("respuesta desde libolm");
    assert.equal(session.decrypt(reply.type, reply.body), "respuesta desde libolm");

    const next = JSON.parse(session.encrypt("otra de vodozemac")) as Envelope;
    assert.equal(libSession.decrypt(next.type, next.body), "otra de vodozemac");
    libSession.free();
    lib.free();
  });

  test("libolm session pickle continues in vodozemac", () => {
    const alice = libAccount();
    const bob = libAccount();
    const aliceKeys = libKeys(alice);
    const bobKeys = libKeys(bob);

    const aliceSession = new Olm.Session();
    aliceSession.create_outbound(alice, bobKeys.identityKey, libOtk(bob));
    const first = aliceSession.encrypt("inicio");

    const bobSession = new Olm.Session();
    bobSession.create_inbound_from(bob, aliceKeys.identityKey, first.body);
    bob.remove_one_time_keys(bobSession);
    assert.equal(bobSession.decrypt(first.type, first.body), "inicio");

    const bobReply = bobSession.encrypt("hola");
    assert.equal(aliceSession.decrypt(bobReply.type, bobReply.body), "hola");

    const bobPickle = bobSession.pickle(LIBOLM_PICKLE_KEY);
    const vodBob = v.VodSession.fromLibolmPickle(bobPickle, LIBOLM_PICKLE_KEY);
    assert.equal(vodBob.sessionId(), bobSession.session_id());

    const message = aliceSession.encrypt("continúa");
    assert.equal(vodBob.decrypt(message.type, message.body), "continúa");

    const outOfOrder = aliceSession.encrypt("fuera de orden");
    const after = aliceSession.encrypt("posterior");
    assert.equal(vodBob.decrypt(after.type, after.body), "posterior");
    assert.equal(vodBob.decrypt(outOfOrder.type, outOfOrder.body), "fuera de orden");
    assert.throws(() => vodBob.decrypt(outOfOrder.type, outOfOrder.body));

    const reply = JSON.parse(vodBob.encrypt("respuesta")) as Envelope;
    assert.equal(aliceSession.decrypt(reply.type, reply.body), "respuesta");

    aliceSession.free();
    bobSession.free();
    alice.free();
    bob.free();
  });

  test("vodozemac session pickle round-trips", () => {
    const vod = new v.VodAccount();
    const lib = libAccount();
    const vk = vodKeys(vod);
    const lk = libKeys(lib);
    const session = vod.createOutboundSession(lk.identityKey, libOtk(lib));
    const first = JSON.parse(session.encrypt("uno")) as Envelope;
    const libSession = new Olm.Session();
    libSession.create_inbound_from(lib, vk.curve25519, first.body);
    lib.remove_one_time_keys(libSession);

    const pickle = session.pickle(NATIVE_PICKLE_KEY);
    const restored = v.VodSession.fromPickle(pickle, NATIVE_PICKLE_KEY);
    const message = libSession.encrypt("dos");
    assert.equal(restored.decrypt(message.type, message.body), "dos");
    libSession.free();
    lib.free();
  });
  test("repeated create/free and use-after-free", () => {
    for (let index = 0; index < 300; index += 1) {
      const account = new v.VodAccount();
      account.generateOneTimeKeys(1);
      assert.match(vodKeys(account).curve25519, /^[A-Za-z0-9+/]{43}$/);
      account.free();
    }
    const dead = new v.VodAccount();
    dead.free();
    assert.throws(() => dead.identityKeys());
  });

  test("shared session handles survive result.free", () => {
    const alice = new v.VodAccount();
    const bob = new v.VodAccount();
    bob.generateOneTimeKeys(1);
    const aliceKeys = vodKeys(alice);
    const bobKeys = vodKeys(bob);

    const session = alice.createOutboundSession(bobKeys.curve25519, vodOtk(bob));
    const first = JSON.parse(session.encrypt("uno")) as Envelope;
    const result = bob.createInboundSession(aliceKeys.curve25519, first.body);
    assert.equal(result.takePlaintext(), "uno");
    const firstHandle = result.session();
    const secondHandle = result.session();
    assert.equal(firstHandle.sessionId(), secondHandle.sessionId());
    result.free();

    const ack = JSON.parse(firstHandle.encrypt("ack")) as Envelope;
    assert.equal(session.decrypt(ack.type, ack.body), "ack");
    const next = JSON.parse(secondHandle.encrypt("siguiente")) as Envelope;
    assert.equal(session.decrypt(next.type, next.body), "siguiente");
  });

  test("replay after native session pickle restore is rejected", () => {
    const alice = new v.VodAccount();
    const bob = new v.VodAccount();
    bob.generateOneTimeKeys(1);
    const aliceKeys = vodKeys(alice);
    const bobKeys = vodKeys(bob);

    const session = alice.createOutboundSession(bobKeys.curve25519, vodOtk(bob));
    const first = JSON.parse(session.encrypt("inicio")) as Envelope;
    const inbound = bob.createInboundSession(aliceKeys.curve25519, first.body);
    assert.equal(inbound.takePlaintext(), "inicio");
    const bobSession = inbound.session();
    const ack = JSON.parse(bobSession.encrypt("ack")) as Envelope;
    assert.equal(session.decrypt(ack.type, ack.body), "ack");

    const consumed = JSON.parse(session.encrypt("consumido")) as Envelope;
    assert.equal(bobSession.decrypt(consumed.type, consumed.body), "consumido");
    const pickle = bobSession.pickle(NATIVE_PICKLE_KEY);
    const restored = v.VodSession.fromPickle(pickle, NATIVE_PICKLE_KEY);
    assert.throws(() => restored.decrypt(consumed.type, consumed.body));

    const next = JSON.parse(session.encrypt("posterior")) as Envelope;
    assert.equal(restored.decrypt(next.type, next.body), "posterior");
  });

  test("sealed record, padding and envelope overhead", () => {
    const alice = new v.VodAccount();
    const bob = new v.VodAccount();
    bob.generateOneTimeKeys(1);
    const aliceKeys = vodKeys(alice);
    const bobKeys = vodKeys(bob);
    const session = alice.createOutboundSession(bobKeys.curve25519, vodOtk(bob));
    const adapter = (candidate: VodSession): OlmSession =>
      ({
        encrypt: (plaintext: string) => JSON.parse(candidate.encrypt(plaintext)) as Envelope,
        decrypt: (type: number, body: string) => candidate.decrypt(type, body),
        free: () => candidate.free(),
      }) as unknown as OlmSession;

    const first = JSON.parse(session.encrypt("establish")) as Envelope;
    const inbound = bob.createInboundSession(aliceKeys.curve25519, first.body);
    assert.equal(inbound.takePlaintext(), "establish");
    const rawBob = inbound.session();
    const ack = JSON.parse(rawBob.encrypt("ack")) as Envelope;
    assert.equal(session.decrypt(ack.type, ack.body), "ack");

    const aliceSession = adapter(session);
    const bobSession = adapter(rawBob);
    const conversation = "c1:overhead";
    const short = v2.encrypt(aliceSession, { conversation, text: "a" });
    const sameBlock = v2.encrypt(aliceSession, { conversation, text: "x".repeat(80) });
    assert.equal(short.body.length, sameBlock.body.length, "el relleno agrupa ambos");
    assert.equal(v2.decrypt(bobSession, short, conversation), "a");
    assert.equal(v2.decrypt(bobSession, sameBlock, conversation), "x".repeat(80));

    const measurements: { bytes: number; body: number; budget: number }[] = [];
    for (const text of ["", "ñ".repeat(200), "x".repeat(400), "ñ".repeat(20_000)]) {
      const envelope = v2.encrypt(aliceSession, { conversation, text });
      const budget = v2.envelopeBodyLength(conversation, text);
      assert.ok(envelope.body.length <= budget, `${envelope.body.length} <= ${budget}`);
      assert.equal(v2.decrypt(bobSession, envelope, conversation), text);
      measurements.push({ bytes: new TextEncoder().encode(text).length, body: envelope.body.length, budget });
    }
    console.log("c1 envelope measurements", measurements);
  });
}).catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
