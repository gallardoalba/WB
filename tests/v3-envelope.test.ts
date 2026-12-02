/**
 * Remitente sellado del protocolo v3.
 *
 * Lo que se fija aquí es la propiedad central de la fase 2: el servidor guarda
 * un sobre opaco y no puede leer quién envía, en qué conversación ni qué dice.
 * El destinatario sí lo verifica contra una clave fijada y rechaza mensajes
 * manipulados, de otro buzón o repetidos.
 */
import "./olm-setup.ts";

import assert from "node:assert/strict";
import { before, test } from "node:test";

process.env.WANDERBIBLIOTHEK_DB = ":memory:";

import * as v2 from "../src/lib/e2e-v2.ts";
import * as v3 from "../src/lib/e2e-v3-envelope.ts";
import * as format from "../src/lib/e2e-v3-format.ts";
import { deriveV3MailboxId } from "../src/lib/e2e-v3-mailbox.ts";

type Peer = { account: v2.OlmAccount; keys: v2.DeviceKeys; bundle: v2.DeviceBundle };
type Pair = {
  alice: Peer;
  bob: Peer;
  sender: v2.OlmSession;
  receiver: v2.OlmSession;
  mailboxId: string;
};

const SECRET = new Uint8Array(32).fill(7);
const HILO = "request:rq_v3";

async function newDevice(deviceId: string): Promise<Peer> {
  const account = await v2.createAccount(5);
  const keys = v2.deviceKeys(account, deviceId);
  const [first] = v2.oneTimeKeys(account, deviceId);
  v2.markKeysAsPublished(account);
  return { account, keys, bundle: { ...keys, oneTimeKey: first! } };
}

async function handshake(from: Peer, to: Peer): Promise<{ sender: v2.OlmSession; receiver: v2.OlmSession }> {
  const sender = await v2.startVerifiedSession(from.account, to.bundle);
  const first = v2.encrypt(sender, { conversation: HILO, text: "hola" });
  const receiver = await v2.acceptSession(to.account, from.keys.identityKey, first);
  assert.equal(v2.decrypt(receiver, first, HILO), "hola");
  const back = v2.encrypt(receiver, { conversation: HILO, text: "hola de vuelta" });
  assert.equal(v2.decrypt(sender, back, HILO), "hola de vuelta");
  return { sender, receiver };
}

async function pair(epoch = 0): Promise<Pair> {
  const alice = await newDevice("alice-device");
  const bob = await newDevice("bob-device");
  const sessions = await handshake(alice, bob);
  const mailboxId = await deriveV3MailboxId({
    sharedSecret: SECRET,
    fromDevice: alice.keys.deviceId,
    toDevice: bob.keys.deviceId,
    epoch,
  });
  return { alice, bob, ...sessions, mailboxId };
}

function seal(p: Pair, counter: number, text: string, mailboxId = p.mailboxId) {
  return v3.sealV3Message({
    account: p.alice.account,
    session: p.sender,
    deviceId: p.alice.keys.deviceId,
    mailboxId,
    epoch: 0,
    counter,
    conversation: HILO,
    text,
  });
}

function open(p: Pair, message: v3.SealedV3Message, overrides: Partial<v3.OpenV3MessageInput> = {}) {
  return v3.openV3Message({
    session: p.receiver,
    ciphertext: message.ciphertext,
    mailboxId: p.mailboxId,
    epoch: 0,
    conversation: HILO,
    ...overrides,
  });
}

before(async () => {
  await v2.init();
});

test("el servidor solo ve un sobre opaco; el destinatario recupera remitente y texto", async () => {
  const p = await pair();
  const message = seal(p, 0, "¿Nos vemos en la plaza?");
  const wire = Buffer.from(message.ciphertext);

  for (const visible of [
    p.alice.keys.deviceId,
    p.alice.keys.identityKey,
    p.alice.keys.signingKey,
    HILO,
    "¿Nos vemos en la plaza?",
  ]) {
    assert.equal(wire.includes(Buffer.from(visible)), false, `el sobre no puede contener ${visible}`);
  }

  const opened = await open(p, message);
  assert.equal(opened.text, "¿Nos vemos en la plaza?");
  assert.equal(opened.counter, 0);
  assert.deepEqual(opened.sender, {
    deviceId: p.alice.keys.deviceId,
    identityKey: p.alice.keys.identityKey,
    signingKey: p.alice.keys.signingKey,
  });
});

test("el sobre abre con la clave fijada y rechaza una identidad distinta", async () => {
  const p = await pair();
  const pinned = { identityKey: p.alice.keys.identityKey, signingKey: p.alice.keys.signingKey };
  assert.equal((await open(p, seal(p, 0, "hola"), { pinned })).text, "hola");

  const otra = await newDevice("otro-device");
  await assert.rejects(
    () =>
      open(p, seal(p, 1, "con otra clave"), {
        pinned: { identityKey: otra.keys.identityKey, signingKey: otra.keys.signingKey },
      }),
    /no es la que se conocía/,
  );
});

test("un sobre manipulado no descifra y otro contenedor no se confunde", async () => {
  const p = await pair();
  const message = seal(p, 0, "hola");

  const tampered = new Uint8Array(message.ciphertext);
  tampered[tampered.length - 1] = tampered[tampered.length - 1]! ^ 1;
  await assert.rejects(() => open(p, { ...message, ciphertext: tampered }));

  const truncado = message.ciphertext.subarray(0, 1);
  assert.throws(() => format.decodeV3Envelope(truncado), /vacío o truncado/);

  const tipoInvalido = new Uint8Array(message.ciphertext);
  tipoInvalido[0] = 9;
  assert.throws(() => format.decodeV3Envelope(tipoInvalido), /tipo de sobre/);
});

test("el sobre queda atado a su buzón, época y conversación", async () => {
  const p = await pair();
  const otherMailbox = await deriveV3MailboxId({
    sharedSecret: new Uint8Array(32).fill(8),
    fromDevice: p.alice.keys.deviceId,
    toDevice: p.bob.keys.deviceId,
    epoch: 0,
  });

  await assert.rejects(
    () => open(p, seal(p, 0, "otro buzón"), { mailboxId: otherMailbox }),
    /otro buzón/,
  );
  await assert.rejects(() => open(p, seal(p, 1, "otra época"), { epoch: 1 }), /otra época/);
  await assert.rejects(
    () => open(p, seal(p, 2, "otra conversación"), { conversation: "request:otro" }),
    /otra conversación/,
  );
});

test("la ventana anti-replay acepta desorden pero no repeticiones ni contadores viejos", async () => {
  const p = await pair();
  const window = new format.V3ReplayWindow(4);

  assert.equal((await open(p, seal(p, 1, "uno"), { replay: window })).text, "uno");
  assert.equal((await open(p, seal(p, 3, "tres"), { replay: window })).text, "tres");
  assert.equal((await open(p, seal(p, 2, "dos"), { replay: window })).text, "dos");

  await assert.rejects(() => open(p, seal(p, 2, "repetido"), { replay: window }), /repetido/);

  const snapshot = window.snapshot();
  assert.deepEqual(snapshot.seen, [1, 2, 3]);
  const restored = format.V3ReplayWindow.fromSnapshot(snapshot, 4);
  assert.equal(restored.accept(4), true);
  assert.equal(restored.accept(3), false);
  assert.equal(restored.accept(0), false, "el contador 0 queda fuera de la ventana");
  assert.throws(
    () => format.V3ReplayWindow.fromSnapshot({ highest: 3, seen: [1, 2] }, 4),
    /no es válido/,
  );
});

test("un mensaje que no cabe se rechaza antes de gastar el ratchet", async () => {
  const p = await pair();
  for (const text of ["x".repeat(100_000), "\u0001".repeat(32_768), '"'.repeat(32_768)]) {
    assert.throws(() => seal(p, 0, text), /demasiado largo/);
  }

  const message = seal(p, 0, "cabe");
  assert.equal((await open(p, message)).text, "cabe");

  const large = seal(p, 0, "a".repeat(30_000));
  assert.equal((await open(p, large)).text.length, 30_000);
});

test("el sobre se puede inspeccionar sin descifrarlo", async () => {
  const p = await pair();
  const message = seal(p, 0, "hola");
  const inspected = v3.inspectV3Envelope(message.ciphertext);
  assert.equal(inspected.type, message.type);
  assert.equal(inspected.body, message.body);
});

test("la ventana anti-replay rechaza estados y tamaños inválidos", () => {
  assert.throws(() => new format.V3ReplayWindow(0), /no es válida/);
  assert.throws(() => format.V3ReplayWindow.fromSnapshot({ highest: -2, seen: [] }), /no es válido/);
  assert.throws(
    () => format.V3ReplayWindow.fromSnapshot({ highest: 3, seen: [1, 2, 4] }),
    /no es válido/,
  );
  const window = new format.V3ReplayWindow(4);
  assert.throws(() => window.accept(-1), /contador/);
});

test("el sobre sellado se guarda y se lee desde su buzón y solo desde él", async () => {
  const p = await pair();
  const message = seal(p, 0, "guardado");
  const now = new Date("2026-12-02T10:00:00.000Z");

  const repo = await import("../src/lib/repo.ts");
  const stored = repo.appendV3Envelope({
    mailboxId: p.mailboxId,
    epoch: 0,
    ciphertext: message.ciphertext,
    now,
  });
  assert.equal(stored.size, message.ciphertext.length);
  assert.equal(stored.ciphertext.toString("hex"), Buffer.from(message.ciphertext).toString("hex"));

  const [listed] = repo.listV3Envelopes(p.mailboxId, { now });
  assert.ok(listed);
  const opened = await open(p, { ...message, ciphertext: new Uint8Array(listed.ciphertext) });
  assert.equal(opened.text, "guardado");

  const other = await deriveV3MailboxId({
    sharedSecret: new Uint8Array(32).fill(8),
    fromDevice: p.alice.keys.deviceId,
    toDevice: p.bob.keys.deviceId,
    epoch: 0,
  });
  assert.equal(repo.listV3Envelopes(other, { now }).length, 0);
});
