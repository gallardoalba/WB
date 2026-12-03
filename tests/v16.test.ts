import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { before, test } from "node:test";

import { countMailTo } from "./mail-queries.ts";

process.env.WANDERBIBLIOTHEK_DB = ":memory:";

type RepoModule = typeof import("../src/lib/repo.ts");
type DbModule = typeof import("../src/lib/db/index.ts");
type E2eModule = typeof import("../src/lib/e2e.ts");

let repo: RepoModule;
let dbModule: DbModule;
let e2e: E2eModule;
let encryptedMessageId = "";

before(async () => {
  repo = await import("../src/lib/repo.ts");
  dbModule = await import("../src/lib/db/index.ts");
  e2e = await import("../src/lib/e2e.ts");
});

test("la base retira las columnas de envío y conserva el sobre cifrado", () => {
  const db = dbModule.getDb();
  assert.equal(db.pragma("user_version", { simple: true }), dbModule.SCHEMA_VERSION);
  const columns = (table: string) =>
    (db.pragma(`table_info(${table})`) as { name: string }[]).map((column) => column.name);
  // La v61 las retiró: direcciones postales y códigos de entrega que ninguna
  // consulta leía. Dejarlas era retención sin finalidad.
  for (const column of ["ship_kind", "ship_street", "ship_postal_code", "handover_office_id"]) {
    assert.equal(columns("requests").includes(column), false, `sobra ${column}`);
  }
  for (const column of ["ciphertext", "iv", "encrypted"]) {
    assert.ok(columns("messages").includes(column), `falta ${column}`);
  }
});

test("los mensajes cifrados no dejan texto plano en el servidor", async () => {
  const pairA = (await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, [
    "deriveBits",
  ])) as CryptoKeyPair;
  const pairB = (await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, [
    "deriveBits",
  ])) as CryptoKeyPair;
  const publicA = await crypto.subtle.exportKey("jwk", pairA.publicKey);
  const publicB = await crypto.subtle.exportKey("jwk", pairB.publicKey);
  const keyIdA = await e2e.keyIdFromJwk(publicA);
  const keyIdB = await e2e.keyIdFromJwk(publicB);
  repo.setPublicKey("usr_diego", publicA);
  repo.setPublicKey("usr_clara", publicB);
  assert.equal(repo.getPublicKey("usr_diego")?.x, publicA.x);
  assert.equal(repo.getPublicKeyRecord("usr_diego")?.keyId, keyIdA);
  // La conversación solo existe con el intercambio aceptado.
  repo.updateRequestStatus("req_seed_2", "usr_clara", "accepted");

  const keyA = await e2e.deriveConversationKey(pairA.privateKey, publicB, "req_seed_2");
  const aad = e2e.messageAad("req_seed_2", "usr_diego", keyIdA);
  const envelope = await e2e.encryptMessage(keyA, "Quedamos el sábado a las 11", aad);
  const message = repo.addEncryptedMessage(
    "req_seed_2",
    "usr_diego",
    {
      keyId: keyIdA,
      ciphertext: envelope.ciphertext,
      iv: envelope.iv,
    },
  );
  encryptedMessageId = message.id;
  assert.equal(message.encrypted, true);
  assert.equal(message.body, "");

  const thread = repo.listMessages("req_seed_2", "usr_clara");
  const stored = thread.messages.find((item) => item.id === message.id)!;
  assert.equal(stored.body, "");
  assert.equal(stored.encrypted, true);
  assert.equal(stored.ciphertext, envelope.ciphertext);
  assert.equal(stored.keyId, keyIdA);

  const keyB = await e2e.deriveConversationKey(pairB.privateKey, publicA, "req_seed_2");
  const plaintext = await e2e.decryptMessage(
    keyB,
    {
      ciphertext: stored.ciphertext!,
      iv: stored.iv!,
    },
    aad,
  );
  assert.equal(plaintext, "Quedamos el sábado a las 11");
  // La huella de la clave forma parte del sobre: sin ella no descifra.
  assert.equal(
    await e2e.decryptMessage(keyB, { ciphertext: stored.ciphertext!, iv: stored.iv! }),
    null,
  );
  assert.equal(keyIdB.length, 43);
  assert.throws(
    () =>
      repo.addEncryptedMessage("req_seed_2", "usr_diego", {
        keyId: keyIdB,
        ciphertext: envelope.ciphertext,
        iv: envelope.iv,
      }),
    (error: unknown) => error instanceof Error && error.message.includes("clave"),
  );

  // Con las dos claves publicadas, el texto plano ya no se acepta.
  assert.throws(
    () => repo.addMessage("req_seed_2", "usr_clara", "Hola en claro"),
    (error: unknown) => error instanceof Error && error.message.includes("cifrado"),
  );

  // El aviso no filtra el contenido.
  assert.ok(
    repo
      .listNotifications("usr_clara")
      .every((notification) => !notification.body.includes("Quedamos")),
  );
});

test("la moderación no puede leer el mensaje y pide contexto", () => {
  assert.throws(
    () =>
      repo.reportContent({
        reporterId: "usr_clara",
        targetType: "message",
        targetId: encryptedMessageId,
        reason: "Comportamiento abusivo",
        details: "",
      }),
    (error: unknown) => error instanceof Error && error.message.includes("Describe"),
  );
  repo.reportContent({
    reporterId: "usr_clara",
    targetType: "message",
    targetId: encryptedMessageId,
    reason: "Comportamiento abusivo",
    details: "Me está acosando en los mensajes del intercambio.",
  });
  const report = repo.listReports().find((item) => item.targetId === encryptedMessageId);
  assert.ok(report);
  assert.match(report!.targetLabel, /cifrado/i);
});

test("los avisos de ciudad llegan al publicar y se pueden desactivar", () => {
  repo.setAvailabilityAlert("usr_ana", "Stuttgart", true);
  assert.deepEqual(repo.listAvailabilityAlerts("usr_ana"), ["Stuttgart"]);

  const listing = repo.createListing("usr_clara", {
    title: "Novedad de prueba",
    author: "Autora de prueba",
    category: "Ficción",
    condition: "Buen estado",
    isbn: null,
    city: "Stuttgart",
    tags: [],
  });
  const alert = repo
    .listNotifications("usr_ana")
    .find((item) => item.type === "availability" && item.listingId === listing.id);
  assert.ok(alert, "falta el aviso de disponibilidad");
  assert.match(alert!.body, /Novedad de prueba/);
  assert.ok(alert!.link?.startsWith("/libro/"));

  // Quien publica no se avisa a sí mismo.
  assert.ok(
    repo
      .listNotifications("usr_clara")
      .every((item) => item.type !== "availability" || item.listingId !== listing.id),
  );

  repo.setAvailabilityAlert("usr_ana", "Stuttgart", false);
  assert.deepEqual(repo.listAvailabilityAlerts("usr_ana"), []);
  const again = repo.createListing("usr_clara", {
    title: "Otra novedad",
    author: "Autora de prueba",
    category: "Ficción",
    condition: "Buen estado",
    isbn: null,
    city: "Stuttgart",
    tags: [],
  });
  assert.ok(
    repo.listNotifications("usr_ana").every((item) => item.listingId !== again.id),
  );
});

test("el secreto TOTP se guarda cifrado y sigue funcionando", async () => {
  process.env.APP_ENCRYPTION_KEY = "a".repeat(64);
  const totp = await import("../src/lib/totp.ts");
  const setup = repo.startTotpSetup("usr_marcos");
  const stored = dbModule
    .getDb()
    .prepare("SELECT totp_secret FROM users WHERE id = ?")
    .get("usr_marcos") as { totp_secret: string };
  assert.match(stored.totp_secret, /^enc:v2:/);
  assert.equal(stored.totp_secret.includes(setup.secret), false);

  const code = totp.totpCode(setup.secret, totp.totpStep());
  repo.enableTotp("usr_marcos", code);
  assert.equal(repo.getTotpState("usr_marcos").enabled, true);
  repo.disableTotp("usr_marcos");
  delete process.env.APP_ENCRYPTION_KEY;
});

test("borrar la cuenta limpia clave, TOTP, alertas y correo pendiente", () => {
  const user = repo.createUser({
    name: "Cuenta temporal",
    email: "temporal@wanderbibliothek.test",
    passwordHash: "scrypt$00$00",
    city: "Stuttgart",
  });
  repo.setAvailabilityAlert(user.id, "Stuttgart", true);
  repo.setPublicKey(user.id, { kty: "EC", crv: "P-256", x: "a".repeat(43), y: "b".repeat(43) });
  repo.notify({ userId: user.id, type: "message", title: "Aviso", body: "Texto" });
  // Sin correo confirmado no sale nada: una dirección mal escrita no debe
  // recibir la actividad de una cuenta que no es suya.
  assert.equal(countMailTo(dbModule.getDb(), "temporal@wanderbibliothek.test"), 0);
  repo.markEmailVerified(user.id);
  repo.notify({ userId: user.id, type: "message", title: "Aviso", body: "Texto" });
  assert.equal(countMailTo(dbModule.getDb(), "temporal@wanderbibliothek.test"), 1);

  // Una dirección a medio confirmar y códigos de recuperación también son
  // datos personales: no pueden sobrevivir a la baja.
  repo.requestEmailChange(user.id, "temporal-nueva@wanderbibliothek.test");
  repo.generateRecoveryCodes(user.id);
  // Una portada subida por la cuenta tampoco debe quedar si no hay más copias.
  const libro = repo.createListing(user.id, {
    title: "Libro con portada temporal",
    author: "Prueba",
    category: "Ficción",
    condition: "Buen estado",
    isbn: null,
    city: "Stuttgart",
    tags: [],
  });
  repo.setBookCoverUrl(libro.bookId, "/api/cover/book/bok_temporal?v=1");
  // Un correo pendiente y un archivado personal tampoco pueden sobrevivir.
  dbModule
    .getDb()
    .prepare(
      `INSERT INTO jobs (id, kind, target, payload, status, attempts, next_attempt_at, created_at)
       VALUES ('job_pendiente', 'mail', 'temporal-nueva@wanderbibliothek.test', '{}', 'pending', 0,
               strftime('%Y-%m-%dT%H:%M:%fZ','now'), strftime('%Y-%m-%dT%H:%M:%fZ','now'))`,
    )
    .run();
  dbModule
    .getDb()
    .prepare(
      `INSERT INTO request_archives (request_id, user_id, archived_at)
       VALUES ('req_seed_1', ?, strftime('%Y-%m-%dT%H:%M:%fZ','now'))`,
    )
    .run(user.id);

  const reauthKey = `reauth:${createHash("sha256").update(user.id).digest("hex")}`;
  dbModule
    .getDb()
    .prepare(
      "INSERT INTO auth_attempts (attempt_key, created_at) VALUES (?, strftime('%Y-%m-%dT%H:%M:%fZ','now'))",
    )
    .run(reauthKey);

  repo.deleteAccount(user.id);
  const row = dbModule
    .getDb()
    .prepare(
      "SELECT email, pending_email, email_verified_at, public_key, public_key_id, totp_secret FROM users WHERE id = ?",
    )
    .get(user.id) as {
    email: string;
    pending_email: string | null;
    email_verified_at: string | null;
    public_key: string | null;
    public_key_id: string | null;
    totp_secret: string | null;
  };
  assert.match(row.email, /^deleted-/);
  assert.equal(row.pending_email, null, "el correo pendiente no sobrevive a la baja");
  assert.equal(row.email_verified_at, null);
  assert.equal(
    (dbModule
      .getDb()
      .prepare("SELECT COUNT(*) AS count FROM totp_recovery_codes WHERE user_id = ?")
      .get(user.id) as { count: number }).count,
    0,
    "los códigos de recuperación no sobreviven a la baja",
  );
  const listing = dbModule
    .getDb()
    .prepare("SELECT city, search_key, created_at FROM listings WHERE id = ?")
    .get(libro.id) as { city: string; search_key: string; created_at: string };
  assert.equal(listing.city, "", "la ciudad del ejemplar no sobrevive a la baja");
  assert.equal(listing.search_key, "");
  assert.equal(listing.created_at, "1970-01-01T00:00:00.000Z");
  assert.equal(
    (dbModule
      .getDb()
      .prepare("SELECT COUNT(*) AS count FROM request_archives WHERE user_id = ?")
      .get(user.id) as { count: number }).count,
    0,
    "los archivados personales no sobreviven a la baja",
  );
  assert.equal(
    (dbModule
      .getDb()
      .prepare("SELECT COUNT(*) AS count FROM auth_attempts WHERE attempt_key = ?")
      .get(reauthKey) as { count: number }).count,
    0,
    "el contador de reautenticación no sobrevive a la baja",
  );
  assert.equal(
    (dbModule
      .getDb()
      .prepare("SELECT COUNT(*) AS count FROM jobs WHERE target = ?")
      .get("temporal-nueva@wanderbibliothek.test") as { count: number }).count,
    0,
    "los correos al buzón pendiente no sobreviven a la baja",
  );
  assert.equal(
    (dbModule
      .getDb()
      .prepare("SELECT cover_url FROM books WHERE id = ?")
      .get(libro.bookId) as { cover_url: string | null }).cover_url,
    null,
    "la portada de una obra sin copias activas se retira",
  );
  assert.equal(row.public_key, null);
  assert.equal(row.public_key_id, null);
  assert.equal(row.totp_secret, null);
  // La cuenta se anonimiza, no se borra: el `ON DELETE CASCADE` de `user_keys`
  // no se dispara solo, así que la baja tiene que limpiar las claves a mano.
  for (const tabla of ["user_keys", "public_key_history"]) {
    assert.equal(
      (dbModule
        .getDb()
        .prepare(`SELECT COUNT(*) AS count FROM ${tabla} WHERE user_id = ?`)
        .get(user.id) as { count: number }).count,
      0,
      `${tabla} no sobrevive a la baja`,
    );
  }
  assert.equal(
    (dbModule
      .getDb()
      .prepare("SELECT COUNT(*) AS count FROM availability_alerts WHERE user_id = ?")
      .get(user.id) as { count: number }).count,
    0,
  );
});

test("la solicitud no guarda el texto inicial en claro", () => {
  const created = repo.createRequest("usr_ana", "lst_3", "mi dirección privada");
  assert.equal("message" in created, false);
  const row = dbModule
    .getDb()
    .prepare("SELECT message FROM requests WHERE id = ?")
    .get(created.id) as { message: string };
  assert.equal(row.message, "");
});

test("la exportación incluye sesiones, push y dispositivos y respeta la ciudad oculta", () => {
  const user = repo.createUser({
    name: "Exportación completa",
    email: "exportacion-completa@wanderbibliothek.test",
    passwordHash: "scrypt$00$00",
    city: "Stuttgart",
  });
  const otro = repo.createUser({
    name: "Ciudad oculta",
    email: "ciudad-oculta@wanderbibliothek.test",
    passwordHash: "scrypt$00$00",
    city: "Leipzig",
  });
  const db = dbModule.getDb();
  db.prepare("UPDATE users SET city_precision = 'hidden' WHERE id = ?").run(otro.id);
  repo.setFollow(user.id, otro.id, true);
  repo.setAvailabilityAlert(user.id, "Stuttgart", true);
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO sessions (id, user_id, created_at, expires_at, user_agent, last_seen_at)
     VALUES ('ses_export', ?, ?, ?, 'prueba', ?)`,
  ).run(user.id, now, now, now);
  db.prepare(
    `INSERT INTO push_subscriptions (id, user_id, endpoint, p256dh, auth, user_agent, created_at)
     VALUES ('psh_export', ?, 'https://push.example/1', 'x', 'y', 'prueba', ?)`,
  ).run(user.id, now);
  db.prepare(
    `INSERT INTO device_keys (user_id, device_id, identity_key, signing_key, bundle_signature, created_at, updated_at)
     VALUES (?, 'dev_export', 'id', 'sig', 'bundle', ?, ?)`,
  ).run(user.id, now, now);

  const data = repo.exportAccountData(user.id) as {
    sessions: unknown[];
    pushSubscriptions: unknown[];
    devices: unknown[];
    following: { city: string }[];
  };
  assert.equal(data.sessions.length, 1);
  assert.equal(data.pushSubscriptions.length, 1);
  assert.equal(data.devices.length, 1);
  assert.equal(data.following[0]?.city, "", "la ciudad oculta de un tercero no se filtra");
});
