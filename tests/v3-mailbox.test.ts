/**
 * Fundamento del protocolo v3: buzones opacos.
 *
 * Lo que se fija aquí es la parte que no puede cambiar sin revisar el modelo de
 * amenaza: el id se deriva del secreto del par, es direccional y rota por
 * época; el servidor guarda sobres sin ninguna columna que diga quién envía o
 * recibe; y los buzones no se mezclan entre sí.
 */
import assert from "node:assert/strict";
import { before, test } from "node:test";

process.env.WANDERBIBLIOTHEK_DB = ":memory:";

type RepoModule = typeof import("../src/lib/repo.ts");
type MailboxModule = typeof import("../src/lib/e2e-v3-mailbox.ts");

let repo: RepoModule;
let mailbox: MailboxModule;

before(async () => {
  repo = await import("../src/lib/repo.ts");
  mailbox = await import("../src/lib/e2e-v3-mailbox.ts");
});

const SECRET = new Uint8Array(32).fill(7);
const IV = new Uint8Array(12).fill(3);
const CIPHERTEXT = new Uint8Array(48).fill(9);

async function id(epoch = 0, fromDevice = "device-a", toDevice = "device-b"): Promise<string> {
  return mailbox.deriveV3MailboxId({
    sharedSecret: SECRET,
    fromDevice,
    toDevice,
    epoch,
  });
}

test("el buzón es determinista, direccional y rota por época", async () => {
  const first = await id();
  assert.match(first, /^[0-9a-f]{64}$/);
  assert.equal(await id(), first, "la misma entrada debe dar el mismo buzón");

  const reverse = await id(0, "device-b", "device-a");
  assert.notEqual(reverse, first, "cada dirección tiene su propio buzón");

  const nextEpoch = await id(1);
  assert.notEqual(nextEpoch, first, "la época debe cambiar el identificador");
  assert.notEqual(nextEpoch, reverse, "las dos direcciones rotan por separado");
  assert.equal(mailbox.isV3MailboxId(first), true);
  assert.equal(mailbox.isV3MailboxId(first.toUpperCase()), false);
  assert.equal(mailbox.isV3MailboxId("no-es-un-buzon"), false);
});

test("la derivación rechaza secretos cortos, épocas inválidas y el mismo dispositivo", async () => {
  await assert.rejects(
    mailbox.deriveV3MailboxId({
      sharedSecret: new Uint8Array(31),
      fromDevice: "device-a",
      toDevice: "device-b",
      epoch: 0,
    }),
    /al menos 32 bytes/,
  );
  await assert.rejects(id(-1), /época/);
  await assert.rejects(id(0, "device-a", "device-a"), /su propio par/);
});

test("las tablas de buzón no tienen columnas de identidad", async () => {
  const { getDb } = await import("../src/lib/db/index.ts");
  const db = getDb();
  assert.equal(db.pragma("user_version", { simple: true }), 77);

  for (const table of ["v3_mailboxes", "v3_mailbox_envelopes"]) {
    const columns = (db.pragma(`table_info(${table})`) as { name: string }[]).map(
      (column) => column.name,
    );
    for (const forbidden of ["user_id", "sender_id", "recipient_id", "device_id", "account_id"]) {
      assert.ok(!columns.includes(forbidden), `${table} no puede tener ${forbidden}`);
    }
  }
});

test("un sobre se guarda y se lee solo desde su buzón", async () => {
  const aToB = await id(2);
  const bToA = await id(2, "device-b", "device-a");
  const now = new Date("2026-12-02T10:00:00.000Z");

  const stored = repo.appendV3Envelope({
    mailboxId: aToB,
    epoch: 2,
    ciphertext: CIPHERTEXT,
    iv: IV,
    now,
  });
  assert.equal(stored.mailboxId, aToB);
  assert.equal(stored.size, CIPHERTEXT.length);
  assert.equal(stored.ciphertext.toString("hex"), Buffer.from(CIPHERTEXT).toString("hex"));

  assert.equal(repo.listV3Envelopes(aToB, { now }).length, 1);
  assert.equal(repo.listV3Envelopes(bToA, { now }).length, 0, "el buzón inverso está vacío");

  const listed = repo.listV3Envelopes(aToB, { now })[0]!;
  assert.equal(listed.id, stored.id);
  assert.equal(listed.iv.toString("hex"), Buffer.from(IV).toString("hex"));

  const second = repo.appendV3Envelope({
    mailboxId: aToB,
    epoch: 2,
    ciphertext: new Uint8Array(16).fill(4),
    iv: IV,
    now,
  });
  const page = repo.listV3Envelopes(aToB, {
    now,
    after: { createdAt: listed.createdAt, seq: listed.seq },
  });
  assert.equal(page.length, 1, "el cursor no debe perder sobres del mismo milisegundo");
  assert.equal(page[0]!.id, second.id);

  assert.equal(repo.deleteV3Envelope(bToA, listed.id), false, "no se borra desde otro buzón");
  assert.equal(repo.deleteV3Envelope(aToB, listed.id), true);
  assert.equal(repo.deleteV3Envelope(aToB, second.id), true);
  assert.equal(repo.listV3Envelopes(aToB, { now }).length, 0);
});

test("los sobres caducados no se listan y el mantenimiento purga el buzón", async () => {
  const mailboxId = await id(3);
  const now = new Date("2026-12-02T10:00:00.000Z");
  repo.appendV3Envelope({
    mailboxId,
    epoch: 3,
    ciphertext: CIPHERTEXT,
    iv: IV,
    ttlMs: 1_000,
    now,
  });
  assert.equal(repo.listV3Envelopes(mailboxId, { now }).length, 1);
  assert.equal(repo.listV3Envelopes(mailboxId, { now: new Date(now.getTime() + 2_000) }).length, 0);
  assert.equal(repo.purgeExpiredV3Mailboxes(new Date(now.getTime() + 2_000)), 1);
});

test("el servidor rechaza sobres demasiado grandes o con IV inválido", async () => {
  const mailboxId = await id(4);
  assert.throws(
    () =>
      repo.appendV3Envelope({
        mailboxId,
        epoch: 4,
        ciphertext: new Uint8Array(repo.V3_ENVELOPE_MAX_BYTES + 1),
        iv: IV,
      }),
    /tamaño permitido/,
  );
  assert.throws(
    () =>
      repo.appendV3Envelope({
        mailboxId,
        epoch: 4,
        ciphertext: CIPHERTEXT,
        iv: new Uint8Array(11),
      }),
    /vector de inicialización/,
  );
});
