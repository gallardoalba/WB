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
  assert.equal(avisos[0]!.link, "/mensajes");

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

test("borrar la cuenta se lleva también las conversaciones directas", () => {
  const hilos = () =>
    (dbModule.getDb().prepare("SELECT COUNT(*) AS n FROM dm_threads").get() as { n: number }).n;
  assert.ok(hilos() > 0);

  repo.deleteAccount("usr_ana");
  assert.equal(hilos(), 0);
  assert.equal(repo.countUnreadDirectMessages("usr_clara"), 0);
});
