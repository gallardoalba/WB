import assert from "node:assert/strict";
import { before, test } from "node:test";

import { lastMail } from "./mail-queries.ts";

process.env.WANDERBIBLIOTHEK_DB = ":memory:";

type DbModule = typeof import("../src/lib/db/index.ts");
type RepoModule = typeof import("../src/lib/repo.ts");

let dbModule: DbModule;
let repo: RepoModule;
let anaKey = "";
let claraKey = "";

before(async () => {
  dbModule = await import("../src/lib/db/index.ts");
  repo = await import("../src/lib/repo.ts");
  // Claves de juguete: el servidor solo guarda el JWK público y su huella, el
  // cifrado de verdad ocurre en el navegador.
  anaKey = repo.setPublicKey("usr_ana", {
    kty: "EC",
    crv: "P-256",
    x: "ana-publica-x",
    y: "ana-publica-y",
  }).keyId;
  claraKey = repo.setPublicKey("usr_clara", {
    kty: "EC",
    crv: "P-256",
    x: "clara-publica-x",
    y: "clara-publica-y",
  }).keyId;
});

/** Sobre cifrado de mentira: al servidor solo le importa que no sea texto plano. */
function sobre(keyId: string) {
  return {
    ciphertext: "Zm9vYmFyYmF6cXV4Zm9vYmFyYmF6cXV4",
    iv: "MTIzNDU2Nzg5MDEy",
    keyId,
  };
}

test("sin seguimiento mutuo no se abre ninguna conversación", () => {
  // La muestra deja a Ana siguiendo a Diego, pero Diego no la sigue.
  const vista = repo.directThread("usr_ana", "usr_diego");
  assert.equal(vista.canMessage, false);
  assert.equal(vista.reason, "mutual");
  assert.equal(vista.messages.length, 0);
  assert.throws(() => repo.sendDirectMessage("usr_ana", "usr_diego", sobre(anaKey)), {
    name: "ApiError",
  });
});

test("con seguimiento mutuo el mensaje se guarda cifrado y se lee en ambos lados", () => {
  const enviado = repo.sendDirectMessage("usr_ana", "usr_clara", sobre(anaKey));
  assert.equal(enviado.isMine, true);
  assert.equal(enviado.encrypted, true);
  assert.equal(enviado.ciphertext, sobre(anaKey).ciphertext);
  assert.equal(enviado.keyId, anaKey);

  const desdeClara = repo.directThread("usr_clara", "usr_ana");
  assert.equal(desdeClara.canMessage, true);
  assert.equal(desdeClara.reason, "ok");
  assert.equal(desdeClara.messages.length, 1);
  assert.equal(desdeClara.messages[0]!.isMine, false);
  assert.equal(desdeClara.messages[0]!.ciphertext, sobre(anaKey).ciphertext);
  assert.equal(desdeClara.peer.keyId, anaKey);
  assert.equal(desdeClara.me.keyId, claraKey);
  assert.equal(desdeClara.peer.keyJwk?.x, "ana-publica-x");

  // El hilo es el mismo para las dos partes.
  const desdeAna = repo.directThread("usr_ana", "usr_clara");
  assert.equal(desdeAna.id, desdeClara.id);
});

test("el contador de no leídos baja al marcar la conversación como leída", () => {
  assert.equal(repo.countUnreadDirectMessages("usr_clara"), 1);
  assert.equal(repo.countUnreadDirectMessages("usr_ana"), 0, "lo propio nace leído");

  repo.markDirectThreadRead("usr_clara", "usr_ana");
  assert.equal(repo.countUnreadDirectMessages("usr_clara"), 0);
});

test("el aviso de mensaje nuevo no se repite cada vez que se escribe", () => {
  repo.sendDirectMessage("usr_clara", "usr_ana", sobre(claraKey));
  repo.sendDirectMessage("usr_clara", "usr_ana", sobre(claraKey));

  const avisos = repo
    .listNotifications("usr_ana")
    .filter((notification) => notification.type === "direct");
  assert.equal(avisos.length, 1, "un solo aviso por conversación y media hora");
  assert.doesNotMatch(avisos[0]!.body, /Clara/);
  assert.match(avisos[0]!.link ?? "", /^\/mensajes\?t=dmt_/);

  // La bandeja interna resuelve el nombre desde la sesión, no desde el aviso.
  const hilos = repo.listDirectThreads("usr_ana");
  assert.equal(hilos.length, 1);
  assert.equal(hilos[0]!.peer.id, "usr_clara");
  assert.equal(hilos[0]!.id, repo.directThread("usr_ana", "usr_clara").id);
  assert.ok(hilos[0]!.unread >= 1);
});

test("un aviso privado no entrega el nombre ni el enlace directo a terceros", () => {
  const db = dbModule.getDb();
  db.prepare("DELETE FROM jobs").run();
  repo.notify({
    userId: "usr_clara",
    type: "request",
    title: "Nueva solicitud de intercambio",
    body: "Ana Martínez quiere leer «El nombre del viento».",
    link: "/intercambios?t=req_seed_2",
    private: true,
  });

  // El correo sale por un proveedor externo: solo puede llevar un texto
  // genérico y un `ntf_…` opaco.
  const mail = lastMail(db, "clara@wanderbibliothek.test");
  assert.ok(mail, "el aviso privado debe encolar un correo");
  assert.doesNotMatch(mail.subject, /Ana|Martínez/);
  assert.doesNotMatch(mail.body, /Ana|Martínez|usr_ana|intercambios\?t=/);
  assert.match(mail.body, /\/api\/notifications\/ntf_[0-9a-f-]+\/go/);

  // La bandeja de la aplicación sí conserva el contexto y el enlace directo.
  const aviso = db
    .prepare("SELECT id, body, link FROM notifications WHERE user_id = 'usr_clara' ORDER BY rowid DESC LIMIT 1")
    .get() as { id: string; body: string; link: string };
  assert.match(aviso.body, /Ana|Martínez/);
  assert.equal(aviso.link, "/intercambios?t=req_seed_2");

  // El enlace opaco solo se resuelve para la cuenta dueña del aviso.
  assert.equal(repo.notificationTarget(aviso.id, "usr_clara"), "/intercambios?t=req_seed_2");
  assert.equal(repo.notificationTarget(aviso.id, "usr_ana"), null);
});

test("el enlace opaco solo lleva a rutas internas y conserva el idioma", async () => {
  const db = dbModule.getDb();
  const insert = db.prepare(
    "INSERT INTO notifications (id, user_id, type, title, body, link, created_at) VALUES (?, 'usr_clara', 'request', 't', 'b', ?, '2026-12-01T00:00:00.000Z')",
  );
  insert.run("ntf_test_ok", "/intercambios?t=req_seed_2");
  insert.run("ntf_test_slash", "//evil.example/x");
  insert.run("ntf_test_backslash", "/\\evil.example/x");
  insert.run("ntf_test_secret", "/cuenta");
  db.prepare(
    "UPDATE notifications SET title = 'Título privado', body = 'contenido-secreto' WHERE id = 'ntf_test_secret'",
  ).run();

  const { GET } = await import("../src/app/api/notifications/[notificationId]/go/route.ts");
  const call = async (notificationId: string) => {
    const response = await GET(
      new Request(`http://localhost/api/notifications/${notificationId}/go?lang=es`),
      { params: Promise.resolve({ notificationId }) },
    );
    const location = response.headers.get("location") ?? "";
    return { location, url: new URL(location) };
  };

  const ok = await call("ntf_test_ok");
  assert.equal(ok.url.pathname, "/intercambios");
  assert.equal(ok.url.searchParams.get("t"), "req_seed_2");
  assert.equal(ok.url.searchParams.get("lang"), "es");

  // `//otro.sitio` y `/\otro.sitio` (que el parser convierte en externo) no
  // pueden convertirse en un redireccionamiento abierto.
  for (const id of ["ntf_test_slash", "ntf_test_backslash", "ntf_test_inexistente"]) {
    const result = await call(id);
    assert.equal(result.url.pathname, "/cuenta", `${id} debe caer en /cuenta`);
    assert.equal(result.url.host, new URL(ok.url.origin).host, `${id} no debe salir del sitio`);
  }

  // El testigo opaco no filtra el texto del aviso: solo redirige, y lo hace sin
  // cachear ni mandar el `ntf_…` como Referer.
  const privateResponse = await GET(
    new Request("http://localhost/api/notifications/ntf_test_secret/go"),
    { params: Promise.resolve({ notificationId: "ntf_test_secret" }) },
  );
  const privateText = await privateResponse.text();
  assert.equal(privateResponse.headers.get("cache-control"), "no-store");
  assert.equal(privateResponse.headers.get("referrer-policy"), "no-referrer");
  assert.equal(privateText.includes("contenido-secreto"), false);
  assert.equal(privateText.includes("Título privado"), false);
});

test("una huella que no es la tuya no se acepta", () => {
  assert.throws(() => repo.sendDirectMessage("usr_ana", "usr_clara", sobre(claraKey)), {
    name: "ApiError",
  });
});

test("quien no ha publicado clave no puede recibir mensajes", () => {
  // Clara y Diego se siguen, pero Diego no ha activado el cifrado.
  repo.setFollow("usr_clara", "usr_diego", true);
  repo.setFollow("usr_diego", "usr_clara", true);
  const vista = repo.directThread("usr_clara", "usr_diego");
  assert.equal(vista.peer.keyJwk, null);
  assert.equal(vista.canMessage, false);
  assert.equal(vista.reason, "no-key");
  assert.throws(() => repo.sendDirectMessage("usr_clara", "usr_diego", sobre(claraKey)), {
    name: "ApiError",
  });
});

test("un bloqueo cierra la conversación", () => {
  repo.blockUser("usr_clara", "usr_ana");
  assert.equal(repo.directThread("usr_clara", "usr_ana").reason, "blocked");
  assert.equal(repo.directThread("usr_ana", "usr_clara").canMessage, false);
  assert.throws(() => repo.sendDirectMessage("usr_ana", "usr_clara", sobre(anaKey)), {
    name: "ApiError",
  });
});

test("el aviso de mensaje directo se limita por conversación, no por cuenta", () => {
  const db = dbModule.getDb();
  // La prueba anterior dejó un bloqueo de Clara hacia Ana (y el bloqueo borró
  // los seguimientos): se restablecen antes de escribir.
  repo.unblockUser("usr_clara", "usr_ana");
  repo.setFollow("usr_clara", "usr_ana", true);
  repo.setFollow("usr_ana", "usr_clara", true);
  repo.setFollow("usr_ana", "usr_diego", true);
  repo.setFollow("usr_diego", "usr_ana", true);
  const diegoKey = repo.setPublicKey("usr_diego", {
    kty: "EC",
    crv: "P-256",
    x: "diego-publica-x",
    y: "diego-publica-y",
  }).keyId;
  db.prepare("DELETE FROM notifications WHERE user_id = 'usr_ana' AND type = 'direct'").run();

  repo.sendDirectMessage("usr_clara", "usr_ana", sobre(claraKey));
  repo.sendDirectMessage("usr_diego", "usr_ana", sobre(diegoKey));

  const avisos = repo
    .listNotifications("usr_ana")
    .filter((notification) => notification.type === "direct");
  assert.equal(avisos.length, 2, "dos conversaciones distintas generan dos avisos");
});

test("el hilo directo pagina por cursor sin perder ni repetir mensajes", () => {
  const ana = repo.createUser({
    name: "Ana Paginada",
    email: "ana.paginada@example.test",
    passwordHash: "scrypt$00$00",
    city: "Leipzig",
  }).id;
  const bruno = repo.createUser({
    name: "Bruno Paginado",
    email: "bruno.paginado@example.test",
    passwordHash: "scrypt$00$00",
    city: "Leipzig",
  }).id;
  repo.setFollow(ana, bruno, true);
  repo.setFollow(bruno, ana, true);
  const claveAna = repo.setPublicKey(ana, {
    kty: "EC",
    crv: "P-256",
    x: "ana-paginada-x",
    y: "ana-paginada-y",
  }).keyId;
  repo.setPublicKey(bruno, {
    kty: "EC",
    crv: "P-256",
    x: "bruno-paginado-x",
    y: "bruno-paginado-y",
  });
  for (let index = 0; index < 5; index += 1) {
    repo.sendDirectMessage(ana, bruno, sobre(claveAna));
  }

  const primera = repo.directThread(ana, bruno, { limit: 2 });
  assert.equal(primera.messages.length, 2);
  assert.equal(primera.hasMore, true);

  const segunda = repo.directThread(ana, bruno, {
    limit: 2,
    before: primera.messages[0]!.id,
  });
  assert.equal(segunda.messages.length, 2);
  assert.equal(segunda.hasMore, true);

  const tercera = repo.directThread(ana, bruno, {
    limit: 2,
    before: segunda.messages[0]!.id,
  });
  assert.equal(tercera.messages.length, 1);
  assert.equal(tercera.hasMore, false);

  const vistos = new Set(
    [...tercera.messages, ...segunda.messages, ...primera.messages].map((message) => message.id),
  );
  assert.equal(vistos.size, 5, "ningún mensaje se repite entre páginas");
});

test("no se escribe a una cuenta suspendida aunque haya seguimiento mutuo", () => {
  const ana = repo.createUser({
    name: "Ana Suspende",
    email: "ana.suspende@example.test",
    passwordHash: "scrypt$00$00",
    city: "Leipzig",
  }).id;
  const bruno = repo.createUser({
    name: "Bruno Suspendido",
    email: "bruno.suspendido@example.test",
    passwordHash: "scrypt$00$00",
    city: "Leipzig",
  }).id;
  repo.setFollow(ana, bruno, true);
  repo.setFollow(bruno, ana, true);
  const claveAna = repo.setPublicKey(ana, {
    kty: "EC",
    crv: "P-256",
    x: "ana-suspende-x",
    y: "ana-suspende-y",
  }).keyId;
  repo.setPublicKey(bruno, {
    kty: "EC",
    crv: "P-256",
    x: "bruno-suspendido-x",
    y: "bruno-suspendido-y",
  });
  repo.moderateTarget("usr_admin", {
    action: "suspend_user",
    targetType: "user",
    targetId: bruno,
    reason: "Sanción de prueba",
    days: 7,
  });
  assert.equal(repo.canDirectMessage(ana, bruno), false);
  assert.throws(() => repo.sendDirectMessage(ana, bruno, sobre(claveAna)), {
    name: "ApiError",
  });
});

test("seguir y dejar de seguir no repite el aviso el mismo día", () => {
  const db = dbModule.getDb();
  const a = repo.createUser({
    name: "Seguidora Insistente",
    email: "seguidora.insistente@example.test",
    passwordHash: "scrypt$00$00",
    city: "Leipzig",
  }).id;
  const b = repo.createUser({
    name: "Seguida Insistente",
    email: "seguida.insistente@example.test",
    passwordHash: "scrypt$00$00",
    city: "Leipzig",
  }).id;
  for (let index = 0; index < 4; index += 1) {
    repo.setFollow(a, b, index % 2 === 0);
  }
  const avisos = db
    .prepare("SELECT COUNT(*) AS n FROM notifications WHERE user_id = ? AND type = 'follow'")
    .get(b) as { n: number };
  assert.equal(avisos.n, 1, "cuatro toggles generan un solo aviso");
});

test("reintentar un DM con el mismo clientMessageId no duplica", () => {
  const input = { clientMessageId: "dm-idempotente-1", ...sobre(claraKey) };
  const primero = repo.sendDirectMessage("usr_clara", "usr_ana", input);
  const segundo = repo.sendDirectMessage("usr_clara", "usr_ana", input);
  assert.equal(segundo.id, primero.id);
  const guardados = repo
    .directThread("usr_ana", "usr_clara")
    .messages.filter((message) => message.id === primero.id);
  assert.equal(guardados.length, 1);
});

test("borrar la cuenta se lleva también las conversaciones directas", () => {
  const hilos = () =>
    (
      dbModule
        .getDb()
        .prepare(
          "SELECT COUNT(*) AS n FROM dm_threads WHERE user_a = 'usr_ana' OR user_b = 'usr_ana'",
        )
        .get() as { n: number }
    ).n;
  assert.ok(hilos() > 0);

  repo.deleteAccount("usr_ana");
  assert.equal(hilos(), 0);
  assert.equal(repo.countUnreadDirectMessages("usr_clara"), 0);
});

test("sin correo verificado no se pueden enviar DMs cuando la política lo exige", () => {
  const anterior = process.env.REQUIRE_EMAIL_VERIFICATION;
  const user = repo.createUser({
    name: "DM Sin Verificar",
    email: "dm-sin-verificar@example.test",
    passwordHash: "scrypt$00$00",
    city: "Leipzig",
  });
  const peer = repo.createUser({
    name: "DM Peer",
    email: "dm-peer@example.test",
    passwordHash: "scrypt$00$00",
    city: "Leipzig",
  });
  repo.setFollow(user.id, peer.id, true);
  repo.setFollow(peer.id, user.id, true);
  const key = repo.setPublicKey(user.id, {
    kty: "EC",
    crv: "P-256",
    x: "dm-sin-verificar-x",
    y: "dm-sin-verificar-y",
  }).keyId;
  repo.setPublicKey(peer.id, {
    kty: "EC",
    crv: "P-256",
    x: "dm-peer-x",
    y: "dm-peer-y",
  });
  try {
    Object.assign(process.env, { REQUIRE_EMAIL_VERIFICATION: "1" });
    assert.throws(
      () => repo.sendDirectMessage(user.id, peer.id, sobre(key)),
      /Confirma tu correo/i,
    );
  } finally {
    if (anterior === undefined) delete process.env.REQUIRE_EMAIL_VERIFICATION;
    else process.env.REQUIRE_EMAIL_VERIFICATION = anterior;
  }
});
