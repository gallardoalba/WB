/**
 * Auditoría del intercambio: del «quiero este libro» al «lo he recibido».
 *
 * `repo.test.ts` ya cubre el camino feliz (aceptar reserva y expira rivales, el
 * cierre bilateral, la valoración única). Lo que faltaba era lo que ocurre
 * cuando algo se tuerce o cuando alguien intenta saltarse las reglas: es donde
 * un intercambio deja ejemplares bloqueados, conversaciones abiertas a terceros
 * o un libro «entregado» que nunca se entregó. Eso es lo que se fija aquí.
 */
import assert from "node:assert/strict";
import { before, test } from "node:test";
import { DELIVERY_INCIDENT_REASON } from "../src/lib/domain.ts";

process.env.WANDERBIBLIOTHEK_DB = ":memory:";

type DbModule = typeof import("../src/lib/db/index.ts");
type RepoModule = typeof import("../src/lib/repo.ts");

let dbModule: DbModule;
let repo: RepoModule;

before(async () => {
  dbModule = await import("../src/lib/db/index.ts");
  repo = await import("../src/lib/repo.ts");
});

let counter = 0;

/** Ejemplar nuevo de cada prueba: así ninguna depende del estado de la anterior. */
function nuevoEjemplar(ownerId = "usr_clara") {
  counter += 1;
  return repo.createListing(ownerId, {
    title: `Libro de prueba ${counter}`,
    author: "Autora de prueba",
    category: "Ficción",
    language: "Español",
    condition: "Buen estado",
    city: "Stuttgart",
    isbn: null,
    tags: [],
  });
}

const estado = (requestId: string, viewerId: string) =>
  repo.listRequests(viewerId).find((request) => request.id === requestId)?.status;

const estadoDelEjemplar = (listingId: string, viewerId = "usr_clara") =>
  repo.getListing(listingId, viewerId)?.status;

/** Avisos que ha recibido alguien, por título. */
const avisos = (userId: string) => repo.listNotifications(userId, { limit: 50 });

function avisoConTitulo(userId: string, title: string) {
  return avisos(userId).find((aviso) => aviso.title === title);
}

/** Aviso de un intercambio concreto; evita encontrar el de otra prueba. */
function avisoDeSolicitud(userId: string, requestId: string, title: string) {
  return avisos(userId).find((aviso) => aviso.requestId === requestId && aviso.title === title);
}

const errorDe = (action: () => unknown): Error & { status?: number } => {
  try {
    action();
  } catch (error) {
    return error as Error & { status?: number };
  }
  assert.fail("se esperaba un error y no lo hubo");
};

/* ------------------------- pedir un ejemplar ---------------------------- */

test("no se puede solicitar el ejemplar propio", () => {
  const listing = nuevoEjemplar("usr_clara");
  const error = errorDe(() => repo.createRequest("usr_clara", listing.id));
  assert.equal(error.status, 409);
  assert.match(error.message, /tu propio ejemplar/);
});

test("una segunda solicitud pendiente al mismo ejemplar se rechaza", () => {
  const listing = nuevoEjemplar();
  repo.createRequest("usr_diego", listing.id);
  const error = errorDe(() => repo.createRequest("usr_diego", listing.id));
  assert.equal(error.status, 409);
  assert.match(error.message, /Ya has enviado una solicitud/);
});

test("un ejemplar retirado no admite solicitudes", () => {
  const listing = nuevoEjemplar();
  repo.removeListing("usr_clara", listing.id);
  const error = errorDe(() => repo.createRequest("usr_diego", listing.id));
  assert.equal(error.status, 404);
});

test("el mensaje que viaje con la solicitud no se guarda: la conversación empieza al aceptar", () => {
  const listing = nuevoEjemplar();
  const request = repo.createRequest("usr_diego", listing.id, "Hola, ¿me lo guardas?");
  // La firma lo acepta por compatibilidad, pero el texto se descarta: guardarlo
  // sería una conversación abierta antes de que el dueño diga nada.
  assert.deepEqual(repo.listMessages(request.id, "usr_diego").messages, []);
});

/* --------------------- aceptar, rechazar, cancelar ---------------------- */

test("aceptar reserva el ejemplar y deja rastro del evento", () => {
  const listing = nuevoEjemplar();
  const request = repo.createRequest("usr_diego", listing.id);
  repo.updateRequestStatus(request.id, "usr_clara", "accepted");

  assert.equal(estadoDelEjemplar(listing.id), "reserved");
  const eventos = dbModule
    .getDb()
    .prepare("SELECT type, actor_id FROM events WHERE request_id = ? ORDER BY rowid")
    .all(request.id) as { type: string; actor_id: string }[];
  assert.deepEqual(
    eventos.map((evento) => evento.type),
    ["requested", "accepted"],
  );
  assert.equal(eventos[1]!.actor_id, "usr_clara");
});

test("rechazar devuelve el ejemplar al catálogo", () => {
  const listing = nuevoEjemplar();
  const request = repo.createRequest("usr_diego", listing.id);
  repo.updateRequestStatus(request.id, "usr_clara", "declined");

  assert.equal(estado(request.id, "usr_diego"), "declined");
  assert.equal(estadoDelEjemplar(listing.id), "available");
});

test("cancelar por quien solicitó devuelve el ejemplar al catálogo", () => {
  const listing = nuevoEjemplar();
  const request = repo.createRequest("usr_diego", listing.id);
  repo.updateRequestStatus(request.id, "usr_clara", "accepted");
  assert.equal(estadoDelEjemplar(listing.id), "reserved");

  repo.updateRequestStatus(request.id, "usr_diego", "cancelled");
  assert.equal(estadoDelEjemplar(listing.id), "available");
});

test("rechazar no libera el ejemplar si otro intercambio sigue aceptado", () => {
  // Dos solicitudes aceptadas a la vez no se alcanzan por la interfaz (aceptar
  // exige el ejemplar disponible), pero la comprobación existe para que una
  // carrera no devuelva al catálogo un libro que otro ya tiene reservado.
  const listing = nuevoEjemplar();
  const primero = repo.createRequest("usr_diego", listing.id);
  const segundo = repo.createRequest("usr_marcos", listing.id);
  const db = dbModule.getDb();
  db.prepare("UPDATE requests SET status = 'accepted' WHERE id IN (?, ?)").run(
    primero.id,
    segundo.id,
  );
  db.prepare("UPDATE listings SET status = 'reserved' WHERE id = ?").run(listing.id);

  repo.updateRequestStatus(segundo.id, "usr_marcos", "cancelled");
  assert.equal(estadoDelEjemplar(listing.id), "reserved", "el otro cierre manda");
});

test("quien solicita no puede aceptar su propia solicitud", () => {
  const listing = nuevoEjemplar();
  const request = repo.createRequest("usr_diego", listing.id);
  const error = errorDe(() => repo.updateRequestStatus(request.id, "usr_diego", "accepted"));
  assert.equal(error.status, 409);
});

test("un tercero no puede mover la solicitud de otros", () => {
  const listing = nuevoEjemplar();
  const request = repo.createRequest("usr_diego", listing.id);
  const error = errorDe(() => repo.updateRequestStatus(request.id, "usr_ana", "accepted"));
  assert.equal(error.status, 404, "ni siquiera se confirma que exista");
});

/* ------------------- confirmación de la recepción ----------------------- */

test("la primera confirmación avisa a la otra parte y no cierra el intercambio", () => {
  const listing = nuevoEjemplar();
  const request = repo.createRequest("usr_diego", listing.id);
  repo.updateRequestStatus(request.id, "usr_clara", "accepted");

  repo.updateRequestStatus(request.id, "usr_clara", "completed");
  assert.equal(estado(request.id, "usr_diego"), "accepted", "una sola firma no basta");
  assert.equal(estadoDelEjemplar(listing.id), "reserved", "el libro sigue reservado");

  const aviso = avisoConTitulo("usr_diego", "Confirma la recepción");
  assert.ok(aviso, "la otra parte tiene que enterarse de que falta su confirmación");
  assert.match(aviso!.body, /Ya se ha entregado/);
  assert.match(aviso!.body, /confirma que lo has recibido/);
  assert.equal(aviso!.link, `/intercambios?t=${request.id}`);
});

test("si quien recibe confirma primero, el aviso pide la entrega y no la recepción", () => {
  const listing = nuevoEjemplar();
  const request = repo.createRequest("usr_diego", listing.id);
  repo.updateRequestStatus(request.id, "usr_clara", "accepted");

  // El solicitante confirma la recepción; a la propietaria le toca la entrega.
  repo.updateRequestStatus(request.id, "usr_diego", "completed");

  const aviso = avisoConTitulo("usr_clara", "Confirma la entrega");
  assert.ok(aviso, "quien entrega tiene que saber que falta su confirmación");
  assert.match(aviso!.body, /Ya se ha confirmado la recepción/);
  assert.match(aviso!.body, /Confirma tú la entrega/);
  assert.doesNotMatch(aviso!.body, /Cuando lo recibas/);
  assert.equal(aviso!.link, `/intercambios?t=${request.id}`);
});

test("un intercambio aceptado y parado recibe un recordatorio, una sola vez por semana", async () => {
  const listing = nuevoEjemplar();
  const request = repo.createRequest("usr_diego", listing.id);
  repo.updateRequestStatus(request.id, "usr_clara", "accepted");
  dbModule
    .getDb()
    .prepare(
      "UPDATE requests SET updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now','-8 days') WHERE id = ?",
    )
    .run(request.id);
  // El aviso de aceptación también tiene que ser antiguo: en la vida real se
  // creó al aceptar, no ahora.
  dbModule
    .getDb()
    .prepare(
      "UPDATE notifications SET created_at = strftime('%Y-%m-%dT%H:%M:%fZ','now','-8 days') WHERE request_id = ?",
    )
    .run(request.id);

  const { remindStaleAcceptedRequests } = await import("../src/lib/repo/maintenance.ts");
  assert.equal(remindStaleAcceptedRequests(7), 1);

  const avisoDueno = avisoDeSolicitud(
    "usr_clara",
    request.id,
    "Recordatorio: falta confirmar la entrega",
  );
  const avisoReceptor = avisoDeSolicitud(
    "usr_diego",
    request.id,
    "Recordatorio: falta confirmar la recepción",
  );
  assert.ok(avisoDueno, "quien entrega tiene que recibir su recordatorio");
  assert.ok(avisoReceptor, "quien recibe tiene que recibir el suyo");
  assert.equal(avisoDueno!.link, `/intercambios?t=${request.id}`);
  assert.equal(avisoReceptor!.link, `/intercambios?t=${request.id}`);
  // El segundo pase no repite el aviso mientras siga dentro de la ventana.
  assert.equal(remindStaleAcceptedRequests(7), 0);
});

test("el recordatorio solo se envía a quien aún no ha confirmado", async () => {
  const listing = nuevoEjemplar();
  const request = repo.createRequest("usr_diego", listing.id);
  repo.updateRequestStatus(request.id, "usr_clara", "accepted");
  // Quien recibe ya confirmó; solo falta la entrega de Clara.
  repo.updateRequestStatus(request.id, "usr_diego", "completed");
  dbModule
    .getDb()
    .prepare(
      "UPDATE requests SET updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now','-8 days') WHERE id = ?",
    )
    .run(request.id);
  dbModule
    .getDb()
    .prepare(
      "UPDATE notifications SET created_at = strftime('%Y-%m-%dT%H:%M:%fZ','now','-8 days') WHERE request_id = ?",
    )
    .run(request.id);

  const firma = dbModule
    .getDb()
    .prepare("SELECT requester_confirmed_at FROM requests WHERE id = ?")
    .get(request.id) as { requester_confirmed_at: string | null };
  assert.ok(firma.requester_confirmed_at, "la recepción tiene que estar firmada");

  const { remindStaleAcceptedRequests } = await import("../src/lib/repo/maintenance.ts");
  assert.equal(remindStaleAcceptedRequests(7), 1);
  assert.ok(
    avisoDeSolicitud("usr_clara", request.id, "Recordatorio: falta confirmar la entrega"),
  );
  assert.equal(
    avisoDeSolicitud("usr_diego", request.id, "Recordatorio: falta confirmar la recepción"),
    undefined,
  );
});

test("un intercambio con incidencia abierta no recibe recordatorios de firma", async () => {
  const { request } = incidencia();
  dbModule
    .getDb()
    .prepare(
      "UPDATE requests SET updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now','-8 days') WHERE id = ?",
    )
    .run(request.id);
  dbModule
    .getDb()
    .prepare(
      "UPDATE notifications SET created_at = strftime('%Y-%m-%dT%H:%M:%fZ','now','-8 days') WHERE request_id = ?",
    )
    .run(request.id);

  const { remindStaleAcceptedRequests } = await import("../src/lib/repo/maintenance.ts");
  assert.equal(remindStaleAcceptedRequests(7), 0);
  // A quien dice que el libro no llegó no se le pide que confirme que lo tiene.
  assert.equal(
    avisoDeSolicitud("usr_diego", request.id, "Recordatorio: falta confirmar la recepción"),
    undefined,
  );
  assert.equal(
    avisoDeSolicitud("usr_clara", request.id, "Recordatorio: falta confirmar la entrega"),
    undefined,
  );
});

function incidencia() {
  const listing = nuevoEjemplar();
  const request = repo.createRequest("usr_diego", listing.id);
  repo.updateRequestStatus(request.id, "usr_clara", "accepted");
  repo.reportContent({
    reporterId: "usr_diego",
    targetType: "request",
    targetId: request.id,
    reason: DELIVERY_INCIDENT_REASON,
    details: "El libro no ha llegado después de varias semanas.",
  });
  const report = repo
    .listReports({ limit: 100 })
    .find((item) => item.targetId === request.id && item.reason === DELIVERY_INCIDENT_REASON);
  assert.ok(report, "la incidencia tiene que aparecer en la cola de moderación");
  return { listing, request, report };
}

test("solo quien recibe puede abrir la incidencia y solo durante 60 días", () => {
  const listing = nuevoEjemplar();
  const request = repo.createRequest("usr_diego", listing.id);
  repo.updateRequestStatus(request.id, "usr_clara", "accepted");
  assert.equal(repo.getRequest(request.id, "usr_diego")?.incidentCanOpen, true);

  const owner = errorDe(() =>
    repo.reportContent({
      reporterId: "usr_clara",
      targetType: "request",
      targetId: request.id,
      reason: DELIVERY_INCIDENT_REASON,
      details: "Quiero abrir una incidencia.",
    }),
  );
  assert.equal(owner.status, 403);

  repo.reportContent({
    reporterId: "usr_diego",
    targetType: "request",
    targetId: request.id,
    reason: DELIVERY_INCIDENT_REASON,
    details: "El libro no ha llegado después de varias semanas.",
  });
  const duplicate = errorDe(() =>
    repo.reportContent({
      reporterId: "usr_diego",
      targetType: "request",
      targetId: request.id,
      reason: DELIVERY_INCIDENT_REASON,
      details: "Insisto: sigue sin llegar.",
    }),
  );
  assert.equal(duplicate.status, 409);

  // Fuera de la ventana de 60 días desde la aceptación ya no se abre.
  const oldListing = nuevoEjemplar();
  const oldRequest = repo.createRequest("usr_diego", oldListing.id);
  repo.updateRequestStatus(oldRequest.id, "usr_clara", "accepted");
  dbModule
    .getDb()
    .prepare(
      "UPDATE requests SET accepted_at = strftime('%Y-%m-%dT%H:%M:%fZ','now','-61 days') WHERE id = ?",
    )
    .run(oldRequest.id);
  assert.equal(repo.getRequest(oldRequest.id, "usr_diego")?.incidentCanOpen, false);
  const late = errorDe(() =>
    repo.reportContent({
      reporterId: "usr_diego",
      targetType: "request",
      targetId: oldRequest.id,
      reason: DELIVERY_INCIDENT_REASON,
      details: "El libro no ha llegado.",
    }),
  );
  assert.equal(late.status, 409);
});

test("quien recibe no puede abrir una incidencia después de confirmar la recepción", () => {
  const listing = nuevoEjemplar();
  const request = repo.createRequest("usr_diego", listing.id);
  repo.updateRequestStatus(request.id, "usr_clara", "accepted");
  repo.updateRequestStatus(request.id, "usr_diego", "completed");

  assert.equal(estado(request.id, "usr_diego"), "accepted");
  assert.equal(repo.getRequest(request.id, "usr_diego")?.incidentCanOpen, false);

  const error = errorDe(() =>
    repo.reportContent({
      reporterId: "usr_diego",
      targetType: "request",
      targetId: request.id,
      reason: DELIVERY_INCIDENT_REASON,
      details: "El libro no ha llegado, aunque confirmé la recepción.",
    }),
  );
  assert.equal(error.status, 409);
  assert.match(error.message, /confirmar la recepción/);
});

test("una incidencia abierta bloquea completar y cancelar", () => {
  const { request } = incidencia();
  assert.equal(
    errorDe(() => repo.updateRequestStatus(request.id, "usr_clara", "completed")).status,
    409,
  );
  assert.equal(
    errorDe(() => repo.updateRequestStatus(request.id, "usr_diego", "cancelled")).status,
    409,
  );
  assert.equal(estado(request.id, "usr_diego"), "accepted");
});

test("la otra parte responde y su texto no se le enseña a quien denunció", () => {
  const { request } = incidencia();

  const reporterReply = errorDe(() =>
    repo.submitIncidentResponse(request.id, "usr_diego", "Ya lo he contado al denunciar."),
  );
  assert.equal(reporterReply.status, 403);

  repo.submitIncidentResponse(request.id, "usr_clara", "Lo envié con seguimiento el día 3.");
  const reporterView = repo.listRequests("usr_diego").find((item) => item.id === request.id);
  const ownerView = repo.listRequests("usr_clara").find((item) => item.id === request.id);
  assert.equal(reporterView?.incidentOpen, true);
  assert.equal(reporterView?.incidentResponded, true);
  assert.equal(reporterView?.incidentResponse, null);
  assert.equal(ownerView?.incidentCanRespond, true);
  assert.equal(ownerView?.incidentResponse, "Lo envié con seguimiento el día 3.");
});

test("moderación puede cerrar la incidencia y desbloquear el intercambio", () => {
  const { request, report } = incidencia();
  repo.resolveReport("usr_admin", report.id, "dismiss");
  const view = repo.listRequests("usr_diego").find((item) => item.id === request.id);
  assert.equal(view?.incidentOpen, false);
  assert.doesNotThrow(() => repo.updateRequestStatus(request.id, "usr_clara", "completed"));
});

test("moderación puede cancelar el intercambio y liberar el ejemplar", () => {
  const { listing, request, report } = incidencia();
  repo.resolveReport("usr_admin", report.id, "cancel_request");
  assert.equal(estado(request.id, "usr_diego"), "cancelled");
  assert.equal(estadoDelEjemplar(listing.id), "available");
  assert.ok(
    avisoDeSolicitud("usr_diego", request.id, "Incidencia resuelta: intercambio cancelado"),
  );
});

test("con las dos confirmaciones el intercambio se cierra y el libro queda entregado", () => {
  const listing = nuevoEjemplar();
  const request = repo.createRequest("usr_diego", listing.id);
  repo.updateRequestStatus(request.id, "usr_clara", "accepted");

  repo.updateRequestStatus(request.id, "usr_diego", "completed");
  repo.updateRequestStatus(request.id, "usr_clara", "completed");

  assert.equal(estado(request.id, "usr_diego"), "completed");
  assert.equal(estadoDelEjemplar(listing.id), "given");
  assert.ok(avisoConTitulo("usr_diego", "Intercambio completado"));
  const eventos = dbModule
    .getDb()
    .prepare("SELECT type FROM events WHERE request_id = ? AND type = 'completed'")
    .all(request.id) as { type: string }[];
  assert.equal(eventos.length, 1);
});

test("confirmar dos veces la misma parte no cierra el intercambio", () => {
  // Un doble clic no puede dar un libro por entregado sin la otra firma.
  const listing = nuevoEjemplar();
  const request = repo.createRequest("usr_diego", listing.id);
  repo.updateRequestStatus(request.id, "usr_clara", "accepted");

  repo.updateRequestStatus(request.id, "usr_diego", "completed");
  repo.updateRequestStatus(request.id, "usr_diego", "completed");
  assert.equal(estado(request.id, "usr_diego"), "accepted");

  repo.updateRequestStatus(request.id, "usr_clara", "completed");
  assert.equal(estado(request.id, "usr_diego"), "completed");
});

test("un ejemplar retirado por moderación no resucita al cerrar el intercambio", () => {
  const listing = nuevoEjemplar();
  const request = repo.createRequest("usr_diego", listing.id);
  repo.updateRequestStatus(request.id, "usr_clara", "accepted");

  dbModule
    .getDb()
    .prepare("UPDATE listings SET status = 'removed' WHERE id = ?")
    .run(listing.id);

  repo.updateRequestStatus(request.id, "usr_diego", "completed");
  repo.updateRequestStatus(request.id, "usr_clara", "completed");

  const fila = dbModule
    .getDb()
    .prepare("SELECT status FROM listings WHERE id = ?")
    .get(listing.id) as { status: string };
  assert.equal(fila.status, "removed", "la retirada de moderación es definitiva");

  // El libro físico no se pierde: quien lo recibe tiene su copia, en pausa.
  const copia = copiaRecibida(request.id);
  assert.ok(copia, "la copia de quien lo recibe no depende de la publicación retirada");
  assert.equal(copia.status, "paused");
  assert.equal(repo.getListing(copia.id, "usr_lucia"), null, "nada vuelve al catálogo solo");
});

test("un intercambio cerrado no admite más cambios", () => {  const listing = nuevoEjemplar();
  const request = repo.createRequest("usr_diego", listing.id);
  repo.updateRequestStatus(request.id, "usr_clara", "accepted");
  repo.updateRequestStatus(request.id, "usr_diego", "completed");
  repo.updateRequestStatus(request.id, "usr_clara", "completed");

  for (const target of ["cancelled", "accepted", "declined"] as const) {
    const error = errorDe(() =>
      repo.updateRequestStatus(request.id, "usr_clara", target),
    );
    assert.equal(error.status, 409, `«${target}» no debería estar permitido`);
  }
});

test("con una entrega confirmada ya no se puede cancelar el intercambio", () => {
  const listing = nuevoEjemplar();
  const request = repo.createRequest("usr_diego", listing.id);
  repo.updateRequestStatus(request.id, "usr_clara", "accepted");

  // Con la entrega a medias nadie cancela: una de las dos partes ya ha dicho
  // por escrito que el libro cambió de manos.
  repo.updateRequestStatus(request.id, "usr_clara", "completed");

  for (const quien of ["usr_clara", "usr_diego"] as const) {
    const error = errorDe(() => repo.updateRequestStatus(request.id, quien, "cancelled"));
    assert.equal(error.status, 409, `${quien} no debería poder cancelar`);
    assert.match(error.message, /ya ha confirmado la entrega o la recepción/);
  }

  // Y nada se ha movido: el ejemplar sigue reservado y la solicitud aceptada.
  assert.equal(estado(request.id, "usr_clara"), "accepted");
  assert.equal(estadoDelEjemplar(listing.id), "reserved");
});


/* --------------------- el libro cambia de manos ------------------------- */

type FilaCopia = {
  id: string;
  owner_id: string;
  status: string;
  city: string;
  condition: string;
  book_id: string;
  from_listing_id: string | null;
  from_request_id: string | null;
};

/** La copia que un intercambio deja a quien lo recibe (null si no hay). */
function copiaRecibida(requestId: string): FilaCopia | undefined {
  return dbModule
    .getDb()
    .prepare(
      `SELECT id, owner_id, status, city, condition, book_id, from_listing_id, from_request_id
         FROM listings WHERE from_request_id = ?`,
    )
    .get(requestId) as FilaCopia | undefined;
}

/** Intercambio cerrado (las dos partes confirman) y devuelve la copia nueva. */
function intercambioCerrado(owner = "usr_clara", receptor = "usr_diego") {
  const listing = nuevoEjemplar(owner);
  const original = dbModule
    .getDb()
    .prepare("SELECT book_id, condition, city FROM listings WHERE id = ?")
    .get(listing.id) as { book_id: string; condition: string; city: string };
  const request = repo.createRequest(receptor, listing.id);
  repo.updateRequestStatus(request.id, owner, "accepted");
  repo.updateRequestStatus(request.id, receptor, "completed");
  repo.updateRequestStatus(request.id, owner, "completed");
  const copia = copiaRecibida(request.id);
  assert.ok(copia, "el cierre tiene que dejar una copia para quien lo recibe");
  return { listing, original, request, copia };
}

test("al cerrarse, el ejemplar entregado sigue con su dueño y el receptor estrena copia", () => {
  const { listing, original, copia } = intercambioCerrado();

  // El original no se borra ni cambia de dueño: es el histórico del intercambio.
  assert.equal(copia.from_listing_id, listing.id);
  assert.equal(copia.from_request_id !== null, true);
  assert.equal(estadoDelEjemplar(listing.id, "usr_clara"), "given");

  // La copia nueva es de quien lo recibe, en su ciudad y con la misma edición.
  assert.equal(copia.owner_id, "usr_diego");
  assert.equal(copia.book_id, original.book_id, "la copia es de la misma edición");
  assert.equal(copia.condition, original.condition, "hereda el estado del ejemplar");
  assert.equal(copia.city, "Mannheim", "vive donde vive quien la recibe");
  assert.notEqual(copia.city, original.city);
  assert.equal(copia.status, "paused", "recibirlo no es ofrecerlo");
});

test("el registro de un ejemplar entregado es histórico y no se puede editar", () => {
  const { listing } = intercambioCerrado();
  const error = errorDe(() =>
    repo.editListing("usr_clara", listing.id, {
      condition: "Como nuevo",
      city: "Freiburg im Breisgau",
      notes: "",
      tags: [],
      title: "Título cambiado",
    }),
  );

  assert.equal(error.status, 409);
  assert.match(error.message, /ya fue entregado/);
  assert.equal(repo.getListing(listing.id, "usr_clara")?.status, "given");
  assert.notEqual(repo.getListing(listing.id, "usr_clara")?.title, "Título cambiado");
});

test("la copia recibida la ve su dueño y nadie más hasta que la active", () => {
  const { copia } = intercambioCerrado();

  assert.ok(repo.getListing(copia.id, "usr_diego"), "está en la estantería de quien lo recibe");
  assert.equal(repo.getListing(copia.id, "usr_ana"), null, "en pausa no es pública");
  assert.ok(
    avisoConTitulo("usr_diego", "El libro ya está en tu estantería"),
    "quien lo recibe tiene que enterarse",
  );

  repo.setListingStatus("usr_diego", copia.id, "available");

  const publica = repo.getListing(copia.id, "usr_lucia");
  assert.ok(publica, "al activarla vuelve al catálogo");
  assert.equal(publica.city, "Mannheim");

  // Y el libro sigue viajando: la copia nueva admite otra solicitud.
  const otra = repo.createRequest("usr_lucia", copia.id);
  assert.equal(otra.status, "pending");
  repo.updateRequestStatus(otra.id, "usr_diego", "accepted");
  assert.equal(estadoDelEjemplar(copia.id, "usr_diego"), "reserved");
});

test("un cierre repetido no duplica la copia", () => {
  const { request } = intercambioCerrado();
  const contar = () =>
    (
      dbModule
        .getDb()
        .prepare("SELECT COUNT(*) AS total FROM listings WHERE from_request_id = ?")
        .get(request.id) as { total: number }
    ).total;

  assert.equal(contar(), 1);
  const error = errorDe(() => repo.updateRequestStatus(request.id, "usr_diego", "completed"));
  assert.equal(error.status, 409);
  assert.equal(contar(), 1, "un intercambio, una copia");
});

/* ------------------------- conversación del intercambio ------------------ */

/** Intercambio aceptado listo para conversar. */
function intercambioAceptado(owner = "usr_clara", requester = "usr_diego") {
  const listing = nuevoEjemplar(owner);
  const request = repo.createRequest(requester, listing.id);
  repo.updateRequestStatus(request.id, owner, "accepted");
  return { listing, request };
}

test("aceptar o retirar avisa a las solicitudes rivales que ya no hay nada que esperar", () => {
  const listing = nuevoEjemplar();
  const elegida = repo.createRequest("usr_diego", listing.id);
  const rival = repo.createRequest("usr_ana", listing.id);
  repo.updateRequestStatus(elegida.id, "usr_clara", "accepted");

  const aviso = repo
    .listNotifications("usr_ana")
    .find((item) => item.type === "expired" && item.requestId === rival.id);
  assert.ok(aviso, "la solicitud rival recibe un aviso de caducidad");

  const retirado = nuevoEjemplar();
  const pendiente = repo.createRequest("usr_diego", retirado.id);
  repo.removeListing("usr_clara", retirado.id);
  assert.ok(
    repo
      .listNotifications("usr_diego")
      .some((item) => item.type === "expired" && item.requestId === pendiente.id),
    "retirar el ejemplar también avisa a quien lo había pedido",
  );
});

test("no hay conversación mientras la solicitud está pendiente", () => {
  const listing = nuevoEjemplar();
  const request = repo.createRequest("usr_diego", listing.id);
  const error = errorDe(() => repo.addMessage(request.id, "usr_diego", "Hola"));
  assert.equal(error.status, 409);
  assert.match(error.message, /se abren cuando se acepta/);
});

test("al aceptar se abre la conversación y los dos pueden escribir", () => {
  const { request } = intercambioAceptado();
  const delSolicitante = repo.addMessage(request.id, "usr_diego", "¿Quedamos el sábado?");
  const delDueno = repo.addMessage(request.id, "usr_clara", "El sábado me viene bien");

  const hilo = repo.listMessages(request.id, "usr_clara");
  assert.deepEqual(
    hilo.messages.map((mensaje) => mensaje.body),
    ["¿Quedamos el sábado?", "El sábado me viene bien"],
  );
  // El orden es de conversación, no de consulta: el más antiguo primero.
  assert.equal(hilo.messages[0]!.isMine, false, "para Clara, el primero es de Diego");
  assert.equal(delSolicitante.sender.id, "usr_diego");
  assert.equal(delDueno.sender.id, "usr_clara");
});

test("un tercero no puede leer ni escribir la conversación", () => {
  const { request } = intercambioAceptado();
  assert.equal(errorDe(() => repo.listMessages(request.id, "usr_ana")).status, 404);
  assert.equal(errorDe(() => repo.addMessage(request.id, "usr_ana", "Hola")).status, 404);
});

test("cuando el intercambio se cierra no se escribe más, pero el hilo se puede releer", () => {
  const { request } = intercambioAceptado();
  repo.addMessage(request.id, "usr_diego", "Ya lo tengo en casa");
  repo.updateRequestStatus(request.id, "usr_diego", "completed");
  repo.updateRequestStatus(request.id, "usr_clara", "completed");

  const error = errorDe(() => repo.addMessage(request.id, "usr_clara", "Gracias"));
  assert.equal(error.status, 409);
  assert.match(error.message, /ya no se pueden enviar mensajes/);
  // El historial no se borra: sirve para saber qué se acordó.
  assert.equal(repo.listMessages(request.id, "usr_clara").messages.length, 1);
});

test("el aviso de un mensaje nuevo no lleva el texto", () => {
  const { request } = intercambioAceptado();
  repo.addMessage(request.id, "usr_diego", "Un secreto entre nosotros");
  const aviso = avisoConTitulo("usr_clara", "Nuevo mensaje en tu intercambio");
  assert.ok(aviso);
  assert.doesNotMatch(aviso!.body, /secreto/);
});

test("los mensajes no leídos se cuentan y se marcan como leídos", () => {
  const { request } = intercambioAceptado();
  const antes = repo.countUnreadMessages("usr_clara");
  const delOtroAntes = repo.countUnreadMessages("usr_diego");
  repo.addMessage(request.id, "usr_diego", "Uno");
  repo.addMessage(request.id, "usr_diego", "Dos");
  assert.equal(repo.countUnreadMessages("usr_clara"), antes + 2);

  repo.markRequestRead("usr_clara", request.id);
  assert.equal(repo.countUnreadMessages("usr_clara"), antes);
  // Que Clara lea el hilo no marca como leídos los mensajes que tiene Diego.
  assert.equal(repo.countUnreadMessages("usr_diego"), delOtroAntes);
});

test("la conversación se pagina hacia atrás sin perder mensajes", () => {
  const { request } = intercambioAceptado();
  for (let index = 0; index < 5; index += 1) {
    repo.addMessage(request.id, index % 2 === 0 ? "usr_diego" : "usr_clara", `Mensaje ${index}`);
  }
  const primera = repo.listMessages(request.id, "usr_clara", { limit: 2 });
  assert.equal(primera.messages.length, 2);
  assert.equal(primera.hasMore, true);
  const ultimoDeLaPrimera = primera.messages[0]!.id;

  const segunda = repo.listMessages(request.id, "usr_clara", {
    limit: 2,
    beforeId: ultimoDeLaPrimera,
  });
  assert.equal(segunda.messages.length, 2);
  assert.ok(
    !segunda.messages.some((mensaje) => mensaje.id === ultimoDeLaPrimera),
    "el cursor no repite el mensaje de la página anterior",
  );
  const cuerpos = [...segunda.messages, ...primera.messages].map((mensaje) => mensaje.body);
  assert.deepEqual(cuerpos, ["Mensaje 1", "Mensaje 2", "Mensaje 3", "Mensaje 4"]);
});

/* --------------------- cifrado obligatorio cuando toca ------------------ */

/** Par ECDH P-256 como el que genera el navegador. */
async function nuevoDispositivo() {
  const pair = (await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, [
    "deriveBits",
  ])) as CryptoKeyPair;
  const jwk = await crypto.subtle.exportKey("jwk", pair.publicKey);
  return { jwk, keyId: "" };
}

test("si alguien publicó su clave, el servidor rechaza el texto plano", async () => {
  const { request } = intercambioAceptado("usr_lucia", "usr_marcos");
  // Basta con que una de las dos partes tenga clave: si no, cualquiera podría
  // «degradar» la conversación enviando texto legible a la base de datos.
  const dispositivo = await nuevoDispositivo();
  repo.setPublicKey("usr_lucia", dispositivo.jwk);

  const error = errorDe(() => repo.addMessage(request.id, "usr_marcos", "Sin cifrar"));
  assert.equal(error.status, 409);
  assert.match(error.message, /debe enviarse cifrado/);
});

test("el API ya no acepta mensajes sin cifrar", async () => {
  // La ruta valida siempre con el esquema de sobres: un cuerpo en claro no
  // pasa y sale como 422, sin llegar a la base de datos.
  const { encryptedMessageSchema } = await import("../src/lib/validation.ts");
  assert.equal(encryptedMessageSchema.safeParse({ body: "Hola" }).success, false);
  assert.equal(encryptedMessageSchema.safeParse({ keyId: "A".repeat(43) }).success, false);

  const huella = "A".repeat(43);
  const sobre = { keyId: huella, ciphertext: "A".repeat(24), iv: "A".repeat(16) };
  // Cliente actual (un sobre por dispositivo) y pestaña abierta antes de la v40.
  assert.equal(encryptedMessageSchema.safeParse({ keyId: huella, envelopes: [sobre] }).success, true);
  assert.equal(
    encryptedMessageSchema.safeParse({ keyId: huella, ciphertext: sobre.ciphertext, iv: sobre.iv })
      .success,
    true,
  );
});

test("cifrar exige clave propia y sobre dirigido a la otra parte", async () => {
  const { request } = intercambioAceptado("usr_ana", "usr_diego");
  const dispositivo = await nuevoDispositivo();
  const clave = repo.setPublicKey("usr_ana", dispositivo.jwk);

  // La otra persona aún no ha publicado la suya: no hay a quién dirigir el sobre.
  const sinPar = errorDe(() =>
    repo.addEncryptedMessage(request.id, "usr_ana", {
      keyId: clave.keyId,
      envelopes: [],
    }),
  );
  assert.equal(sinPar.status, 409);
  assert.match(sinPar.message, /todavía no ha activado el cifrado/);

  const delOtro = await nuevoDispositivo();
  const claveOtro = repo.setPublicKey("usr_diego", delOtro.jwk);
  const mensaje = repo.addEncryptedMessage(request.id, "usr_ana", {
    keyId: clave.keyId,
    envelopes: [{ keyId: claveOtro.keyId, ciphertext: "sobre", iv: "iv" }],
  });
  assert.equal(mensaje.encrypted, true);
  assert.equal(mensaje.body, "", "el servidor no guarda texto legible");
  assert.deepEqual(
    repo.listMessages(request.id, "usr_diego").messages.at(-1)!.envelopes.map((sobre) => sobre.keyId),
    [claveOtro.keyId],
  );

  // Un sobre para una clave que no es de la otra persona se rechaza.
  const ajeno = await nuevoDispositivo();
  const error = errorDe(() =>
    repo.addEncryptedMessage(request.id, "usr_ana", {
      keyId: clave.keyId,
      envelopes: [{ keyId: "clave-que-no-es", ciphertext: "x", iv: "y" }],
    }),
  );
  assert.equal(error.status, 400);
  void ajeno;
});

/* ---------------------------- mensajería directa ------------------------ */

test("no se puede escribir por privado a quien no te sigue de vuelta", () => {
  const error = errorDe(() =>
    repo.sendDirectMessage("usr_marcos", "usr_ana", {
      keyId: "x",
      ciphertext: "y",
      iv: "z",
    }),
  );
  assert.equal(error.status, 403);
  assert.match(error.message, /también te sigue/);
});

test("el hilo directo exige seguimiento mutuo, claves y sobres bien dirigidos", async () => {
  // Ana y Clara se siguen de las dos partes en los datos de ejemplo.
  assert.ok(
    repo.directThread("usr_ana", "usr_clara").reason,
    "sin claves aún no se puede escribir, y el hilo dice por qué",
  );

  const deAna = await nuevoDispositivo();
  const deClara = await nuevoDispositivo();
  const claveAna = repo.setPublicKey("usr_ana", deAna.jwk);
  const claveClara = repo.setPublicKey("usr_clara", deClara.jwk);

  // Con clave propia pero una que ya no es la publicada.
  const caduca = errorDe(() =>
    repo.sendDirectMessage("usr_ana", "usr_clara", { keyId: "clave-vieja", envelopes: [] }),
  );
  assert.equal(caduca.status, 409);
  assert.match(caduca.message, /ha cambiado/);

  const enviado = repo.sendDirectMessage("usr_ana", "usr_clara", {
    keyId: claveAna.keyId,
    envelopes: [{ keyId: claveClara.keyId, ciphertext: "sobre", iv: "iv" }],
  });
  assert.equal(enviado.encrypted, true);

  // Dos sobres para la misma clave no son un mensaje: son una ambigüedad.
  const duplicado = errorDe(() =>
    repo.sendDirectMessage("usr_ana", "usr_clara", {
      keyId: claveAna.keyId,
      envelopes: [
        { keyId: claveClara.keyId, ciphertext: "a", iv: "1" },
        { keyId: claveClara.keyId, ciphertext: "b", iv: "2" },
      ],
    }),
  );
  assert.equal(duplicado.status, 400);
  assert.match(duplicado.message, /dos sobres/);

  const sinLeer = repo.countUnreadDirectMessages("usr_clara");
  assert.ok(sinLeer >= 1);
  repo.markDirectThreadRead("usr_clara", "usr_ana");
  assert.equal(repo.countUnreadDirectMessages("usr_clara"), 0);
});

test("los sobres de una conversación solo los ve quien participa", async () => {
  const { request } = intercambioAceptado("usr_ana", "usr_marcos");
  const deAna = await nuevoDispositivo();
  const deMarcos = await nuevoDispositivo();
  const claveAna = repo.setPublicKey("usr_ana", deAna.jwk);
  const claveMarcos = repo.setPublicKey("usr_marcos", deMarcos.jwk);
  repo.addEncryptedMessage(request.id, "usr_ana", {
    keyId: claveAna.keyId,
    envelopes: [{ keyId: claveMarcos.keyId, ciphertext: "sobre", iv: "iv" }],
  });

  const claves = repo.conversationKeys(request.id, "usr_marcos");
  assert.deepEqual(
    claves.me.keys.map((clave) => clave.keyId).sort(),
    [claveMarcos.keyId].sort(),
    "lo mío son mis claves",
  );
  assert.deepEqual(
    claves.peer.keys.map((clave) => clave.keyId).sort(),
    [claveAna.keyId].sort(),
    "lo suyo, las de la otra parte",
  );
  // Son claves públicas: sirven para cifrar, no para leer el historial ajeno.
  assert.equal("d" in (claves.peer.keys[0]!.publicJwk as Record<string, unknown>), false);
  assert.equal(errorDe(() => repo.conversationKeys(request.id, "usr_clara")).status, 404);
});

test("dos sobres para la misma clave en un intercambio se rechazan", async () => {
  const { request } = intercambioAceptado("usr_diego", "usr_lucia");
  const propio = await nuevoDispositivo();
  const ajeno = await nuevoDispositivo();
  const clavePropia = repo.setPublicKey("usr_lucia", propio.jwk);
  const claveAjena = repo.setPublicKey("usr_diego", ajeno.jwk);

  const error = errorDe(() =>
    repo.addEncryptedMessage(request.id, "usr_lucia", {
      keyId: clavePropia.keyId,
      envelopes: [
        { keyId: claveAjena.keyId, ciphertext: "a", iv: "1" },
        { keyId: claveAjena.keyId, ciphertext: "b", iv: "2" },
      ],
    }),
  );
  assert.equal(error.status, 400);
  assert.match(error.message, /dos sobres/);
});

/** Cuenta recién creada: no tiene claves publicadas todavía. */
function sinClaves(nombre: string) {
  counter += 1;
  return repo.createUser({
    name: `${nombre} ${counter}`,
    email: `sinclaves${counter}@example.org`,
    passwordHash: "hash",
    city: "Bremen",
  });
}

test("sin clave propia no se puede mandar un mensaje cifrado", async () => {
  const nueva = sinClaves("Sin Clave");
  const listado = nuevoEjemplar(nueva.id);
  const peticion = repo.createRequest("usr_diego", listado.id, "¿Sigue libre?");
  repo.updateRequestStatus(peticion.id, nueva.id, "accepted");

  const error = errorDe(() =>
    repo.addEncryptedMessage(peticion.id, nueva.id, { keyId: "cualquiera", envelopes: [] }),
  );
  assert.equal(error.status, 409);
  assert.match(error.message, /Publica tu clave de cifrado/);
});

test("no se puede abrir un hilo contigo mismo ni escribir sin claves", async () => {
  const mismo = errorDe(() => repo.directThread("usr_ana", "usr_ana"));
  assert.equal(mismo.status, 409);
  assert.match(mismo.message, /ti mismo/);

  const nueva = sinClaves("Recién Llegada");
  repo.setFollow(nueva.id, "usr_ana", true);
  repo.setFollow("usr_ana", nueva.id, true);

  // Seguimiento mutuo sí, claves no: el envío se explica, no se rompe.
  const sinClave = errorDe(() =>
    repo.sendDirectMessage(nueva.id, "usr_ana", { keyId: "x", envelopes: [] }),
  );
  assert.equal(sinClave.status, 409);
  assert.match(sinClave.message, /Publica tu clave/);

  // Y al revés: la otra persona aún no ha activado el cifrado.
  const claveAna = repo.setPublicKey("usr_ana", (await nuevoDispositivo()).jwk);
  const sinDestino = errorDe(() =>
    repo.sendDirectMessage("usr_ana", nueva.id, { keyId: claveAna.keyId, envelopes: [] }),
  );
  assert.equal(sinDestino.status, 409);
  assert.match(sinDestino.message, /todavía no ha activado el cifrado/);

  // Con las dos claves publicadas, un sobre dirigido a una clave ajena se rechaza:
  // si no, el mensaje viajaría cifrado para quien no debe poder leerlo.
  repo.setPublicKey(nueva.id, (await nuevoDispositivo()).jwk);
  const sobreAjeno = errorDe(() =>
    repo.sendDirectMessage("usr_ana", nueva.id, {
      keyId: claveAna.keyId,
      ciphertext: "x",
      iv: "y",
      envelopes: [{ keyId: "clave_de_otra_persona", ciphertext: "z", iv: "w" }],
    }),
  );
  assert.equal(sobreAjeno.status, 400);
  assert.match(sobreAjeno.message, /no es de la otra persona/);

  // Marcar como leído un hilo que no existe no es un error: es un no-op.
  assert.doesNotThrow(() => repo.markDirectThreadRead("usr_marcos", "usr_lucia"));
  assert.equal(repo.countUnreadDirectMessages("usr_marcos"), 0);
});

/* ----------------------- baja de cuenta y bloqueos ---------------------- */

test("cancelar las conversaciones de una cuenta libera sus ejemplares reservados", () => {
  const listing = nuevoEjemplar("usr_lucia");
  const request = repo.createRequest("usr_marcos", listing.id);
  repo.updateRequestStatus(request.id, "usr_lucia", "accepted");
  assert.equal(estadoDelEjemplar(listing.id, "usr_lucia"), "reserved");

  const canceladas = repo.cancelExchangesForAccount("usr_lucia");
  assert.ok(canceladas >= 1);
  assert.equal(estado(request.id, "usr_marcos"), "cancelled");
  assert.equal(estadoDelEjemplar(listing.id, "usr_lucia"), "available");
});

test("bloquear a la otra parte corta la conversación sin cerrar el intercambio", () => {
  const { request } = intercambioAceptado("usr_clara", "usr_diego");
  repo.blockUser("usr_diego", "usr_clara");

  const error = errorDe(() => repo.addMessage(request.id, "usr_diego", "Hola"));
  assert.equal(error.status, 409);
  assert.match(error.message, /No puedes enviar mensajes/);
  // El intercambio sigue en pie: el bloqueo impide hablar, no deshace el trato.
  assert.equal(estado(request.id, "usr_diego"), "accepted");
  repo.unblockUser("usr_diego", "usr_clara");
});

/* ---------------------- sobres para todos los aparatos ------------------- */

test("un mensaje con un sobre de menos se rechaza", async () => {
  const { request } = intercambioAceptado("usr_ana", "usr_diego");
  const deAna = await nuevoDispositivo();
  const claveAna = repo.setPublicKey("usr_ana", deAna.jwk);

  const navegador = await nuevoDispositivo();
  const movil = await nuevoDispositivo();
  const claveNavegador = repo.setPublicKey("usr_diego", navegador.jwk, "initial", "web");
  const claveMovil = repo.setPublicKey("usr_diego", movil.jwk, "initial", "android");

  // Diego tiene dos aparatos; con un solo sobre, el móvil se quedaría sin leer
  // el mensaje y nadie se enteraría hasta días después.
  const error = errorDe(() =>
    repo.addEncryptedMessage(request.id, "usr_ana", {
      keyId: claveAna.keyId,
      envelopes: [{ keyId: claveNavegador.keyId, ciphertext: "uno", iv: "iv1" }],
    }),
  );
  assert.equal(error.status, 409);
  assert.match(error.message, /Faltan sobres/);

  const mensaje = repo.addEncryptedMessage(request.id, "usr_ana", {
    keyId: claveAna.keyId,
    envelopes: [
      { keyId: claveNavegador.keyId, ciphertext: "uno", iv: "iv1" },
      { keyId: claveMovil.keyId, ciphertext: "dos", iv: "iv2" },
    ],
  });
  assert.deepEqual(
    mensaje.envelopes.map((sobre) => sobre.keyId).sort(),
    [claveNavegador.keyId, claveMovil.keyId].sort(),
    "con los dos sobres, el mensaje entra",
  );
});

test("la exportación lleva los sobres de las conversaciones propias", async () => {
  const { request } = intercambioAceptado("usr_lucia", "usr_marcos");
  const deLucia = await nuevoDispositivo();
  const deMarcos = await nuevoDispositivo();
  const claveLucia = repo.setPublicKey("usr_lucia", deLucia.jwk);
  const claveMarcos = repo.setPublicKey("usr_marcos", deMarcos.jwk);

  const mensaje = repo.addEncryptedMessage(request.id, "usr_lucia", {
    keyId: claveLucia.keyId,
    envelopes: [{ keyId: claveMarcos.keyId, ciphertext: "sobre-1", iv: "iv-1" }],
  });

  const datos = repo.exportAccountData("usr_marcos") as {
    messageEnvelopes: { message_id: string; key_id: string; ciphertext: string }[];
    messagesReceived: { id: string; key_id: string | null }[];
  };
  const sobre = datos.messageEnvelopes.find((fila) => fila.message_id === mensaje.id);
  assert.ok(sobre, "el destinatario recibe el sobre de su conversación");
  assert.equal(sobre!.key_id, claveMarcos.keyId);
  assert.equal(sobre!.ciphertext, "sobre-1", "el sobre va entero: sin él no se puede descifrar");
  assert.equal(
    datos.messagesReceived.find((fila) => fila.id === mensaje.id)?.key_id,
    claveLucia.keyId,
    "y el mensaje dice con qué clave firmó el remitente",
  );

  // Nadie exporta sobres de una conversación que no es suya.
  const ajeno = repo.exportAccountData("usr_ana") as {
    messageEnvelopes: { message_id: string }[];
  };
  assert.equal(
    ajeno.messageEnvelopes.some((fila) => fila.message_id === mensaje.id),
    false,
  );

  // El remitente tampoco recibe el sobre dirigido al destinatario: solo los
  // sobres de sus propias claves, no los de la otra parte.
  const remitente = repo.exportAccountData("usr_lucia") as {
    messageEnvelopes: { message_id: string; key_id: string }[];
  };
  assert.equal(
    remitente.messageEnvelopes.some(
      (fila) => fila.message_id === mensaje.id && fila.key_id === claveMarcos.keyId,
    ),
    false,
  );
});

/* --------------------------- historial paginado --------------------------- */

test("el historial se pagina por cursor sin repetir ni saltarse filas", () => {
  // Cinco intercambios seguidos: pueden compartir marca de tiempo, que es justo
  // el caso en el que un `OFFSET` se salta filas o las repite.
  for (let index = 0; index < 5; index += 1) {
    const listing = nuevoEjemplar("usr_clara");
    const request = repo.createRequest("usr_diego", listing.id);
    repo.updateRequestStatus(request.id, "usr_clara", "accepted");
  }

  const vistos: string[] = [];
  let cursor: { updatedAt: string; id: string } | undefined;
  // El número de páginas depende de cuántos intercambios haya dejado la suite:
  // un límite fijo se quedaba corto al añadir casos nuevos.
  const paginasMaximas = Math.ceil(repo.countRequests("usr_clara") / 2) + 2;
  for (let pagina = 0; pagina < paginasMaximas; pagina += 1) {
    const page = repo.listRequestsPage("usr_clara", { limit: 2, before: cursor });
    assert.ok(page.items.length <= 2, "la página respeta el límite");
    vistos.push(...page.items.map((request) => request.id));
    if (!page.hasMore) {
      assert.equal(page.next, null, "sin más páginas no hay cursor");
      break;
    }
    assert.ok(page.next, "con más páginas hay cursor");
    cursor = page.next!;
  }

  assert.equal(new Set(vistos).size, vistos.length, "ninguna fila repetida");
  const todos = repo.listRequests("usr_clara").map((request) => request.id);
  assert.deepEqual([...vistos].sort(), [...todos].sort(), "no falta ninguna");
  assert.equal(repo.countRequests("usr_clara"), todos.length, "el total coincide");
});

test("listar intercambios prepara un número constante de consultas", () => {
  // La lista ya no lleva cuatro subconsultas correlacionadas por fila: la
  // página se enriquece con cuatro consultas agrupadas. Si alguien vuelve al
  // patrón anterior, el recuento se dispara con el tamaño de la página.
  const db = dbModule.getDb() as unknown as { prepare: (sql: string) => unknown };
  const original = db.prepare;
  let count = 0;
  db.prepare = function (this: unknown, sql: string) {
    count += 1;
    return original.call(this, sql);
  };
  try {
    repo.listRequests("usr_clara");
  } finally {
    db.prepare = original;
  }
  assert.ok(count <= 6, `la página de intercambios prepara ${count} consultas`);
});

test("el historial de claves incluye las claves anteriores a una rotación", async () => {
  const persona = sinClaves("Historial Claves").id;
  const vieja = await nuevoDispositivo();
  const nueva = await nuevoDispositivo();
  const primera = repo.setPublicKey(persona, vieja.jwk);
  const segunda = repo.setPublicKey(persona, nueva.jwk, "rotation");
  const historial = repo.listPublicKeyHistoryEntries(persona).map((item) => item.keyId);
  assert.ok(historial.includes(primera.keyId), "la clave antigua sigue disponible para descifrar");
  assert.ok(historial.includes(segunda.keyId), "y la activa también");
});
