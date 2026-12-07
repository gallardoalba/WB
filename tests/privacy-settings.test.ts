import assert from "node:assert/strict";
import { before, test } from "node:test";

process.env.WANDERBIBLIOTHEK_DB = ":memory:";

type RepoModule = typeof import("../src/lib/repo.ts");

let repo: RepoModule;

before(async () => {
  repo = await import("../src/lib/repo.ts");
});

const params = (overrides: Record<string, unknown> = {}) => ({
  view: "discover" as const,
  q: "",
  category: "Todos",
  language: "Todos" as const,
  sort: "recent" as const,
  radius: 0,
  shelf: "all" as const,
  feed: "all" as const,
  tag: "",
  tab: "conversations" as const,
  scope: "region" as const,
  page: 1,
  ...overrides,
});

/** Preferencias por defecto = comportamiento anterior. */
const DEFAULT_PRIVACY = {
  profileVisibility: "members",
  cityPrecision: "exact",
  signAs: "name",
  dmPolicy: "mutual",
};

function owner() {
  const first = repo.catalogPage("usr_ana", params()).items[0];
  assert.ok(first, "el catálogo de demostración está vacío");
  return first;
}

test("las preferencias se guardan y se leen con el usuario", () => {
  repo.setUserPrivacy("usr_ana", {
    profileVisibility: "followers",
    cityPrecision: "hidden",
    signAs: "community",
    dmPolicy: "exchanged",
  });
  const user = repo.getUserById("usr_ana");
  assert.ok(user);
  assert.equal(user.profileVisibility, "followers");
  assert.equal(user.cityPrecision, "hidden");
  assert.equal(user.signAs, "community");
  assert.equal(user.dmPolicy, "exchanged");
  repo.setUserPrivacy("usr_ana", DEFAULT_PRIVACY);
});

test("con la ciudad oculta solo la ve quien la publica", () => {
  const listing = owner();
  const ownDistance = repo.getListing(listing.id, listing.owner.id)?.distanceKm;
  assert.notEqual(ownDistance, null, "el propietario debe ver su distancia");
  repo.setUserPrivacy(listing.owner.id, { ...DEFAULT_PRIVACY, cityPrecision: "hidden" });

  assert.equal(repo.getListing(listing.id, "usr_ana")?.city, "");
  assert.equal(repo.getListing(listing.id, "usr_ana")?.distanceKm, null);
  assert.equal(repo.getListing(listing.id, listing.owner.id)?.city, listing.city);
  assert.equal(repo.getListing(listing.id, listing.owner.id)?.distanceKm, ownDistance);
  // Y tampoco aparece en el perfil público.
  assert.equal(repo.getPublicProfile(listing.owner.id, "usr_ana")?.user.city, "");

  repo.setUserPrivacy(listing.owner.id, DEFAULT_PRIVACY);
  assert.equal(repo.getListing(listing.id, "usr_ana")?.city, listing.city);
  assert.equal(repo.getListing(listing.id, "usr_ana")?.distanceKm, listing.distanceKm);
});

test("un perfil «solo yo» queda reservado para el resto", () => {
  repo.setUserPrivacy("usr_diego", { ...DEFAULT_PRIVACY, profileVisibility: "private" });

  const ajeno = repo.getPublicProfile("usr_diego", "usr_ana");
  assert.ok(ajeno);
  assert.equal(ajeno.restricted, true);
  assert.equal(ajeno.listings.length, 0);
  assert.equal(ajeno.user.city, "");
  assert.equal(ajeno.user.bio, "");
  // El nombre se sigue viendo: es lo que permite reconocer a quién se sigue.
  assert.ok(ajeno.user.name.length > 0);

  const propio = repo.getPublicProfile("usr_diego", "usr_diego");
  assert.ok(propio);
  assert.equal(propio.restricted, false);
});

test("«solo a quienes me siguen» se abre con el seguimiento", () => {
  repo.setUserPrivacy("usr_lucia", { ...DEFAULT_PRIVACY, profileVisibility: "followers" });

  const antes = repo.getPublicProfile("usr_lucia", "usr_ana");
  assert.ok(antes);
  assert.equal(antes.restricted, true);

  repo.setFollow("usr_ana", "usr_lucia", true);
  const despues = repo.getPublicProfile("usr_lucia", "usr_ana");
  assert.ok(despues);
  assert.equal(despues.restricted, false);
  assert.ok(despues.listings.every((item) => item.owner.name.length > 0));
});

test("firmar como comunidad oculta el nombre en los comentarios", () => {
  const listing = owner();
  repo.setUserPrivacy("usr_diego", { ...DEFAULT_PRIVACY, signAs: "community" });
  const comment = repo.createBookComment({
    bookId: listing.bookId,
    authorId: "usr_diego",
    body: "Un comentario de prueba sobre el libro.",
    spoiler: false,
  });

  const vistos = repo.listBookComments(listing.bookId, { id: "usr_ana", isAdmin: false });
  const ajeno = vistos.comments.find((item) => item.id === comment.id);
  assert.ok(ajeno, "el comentario no aparece en el hilo");
  assert.equal(ajeno.authorAnonymous, true);
  assert.equal(ajeno.author.name, "");
  assert.equal(ajeno.author.id, "");

  // Quien lo escribió sí se reconoce.
  const propios = repo.listBookComments(listing.bookId, { id: "usr_diego", isAdmin: false });
  const mio = propios.comments.find((item) => item.id === comment.id);
  assert.ok(mio);
  assert.equal(mio.authorAnonymous, false);
  assert.ok(mio.author.name.length > 0);

  repo.setUserPrivacy("usr_diego", DEFAULT_PRIVACY);
});

test("los mensajes siguen el ajuste de quien los recibe", () => {
  // Por defecto: seguimiento mutuo.
  assert.equal(repo.canDirectMessage("usr_ana", "usr_marcos"), false);
  repo.setFollow("usr_ana", "usr_marcos", true);
  repo.setFollow("usr_marcos", "usr_ana", true);
  assert.equal(repo.canDirectMessage("usr_ana", "usr_marcos"), true);

  // «Solo tras un intercambio» cierra la puerta aunque haya seguimiento.
  repo.setUserPrivacy("usr_marcos", { ...DEFAULT_PRIVACY, dmPolicy: "exchanged" });
  assert.equal(repo.canDirectMessage("usr_ana", "usr_marcos"), false);

  repo.setUserPrivacy("usr_marcos", { ...DEFAULT_PRIVACY, dmPolicy: "mutual" });
  assert.equal(repo.canDirectMessage("usr_ana", "usr_marcos"), true);
});

test("la ciudad oculta no se revela en una solicitud pendiente", () => {
  // Diego pide el libro de Clara (`req_seed_2`, pendiente). Con la ciudad
  // oculta, Clara no debe ver dónde está Diego hasta aceptar el intercambio.
  repo.setUserPrivacy("usr_diego", { ...DEFAULT_PRIVACY, cityPrecision: "hidden" });

  const pendiente = repo.getRequest("req_seed_2", "usr_clara");
  assert.ok(pendiente);
  assert.equal(pendiente.requester.city, "", "la ciudad no puede verse antes de aceptar");
  assert.equal(pendiente.owner.city, "Stuttgart", "quien publica sí ve la suya");

  // Quien la publicó la sigue viendo siempre.
  assert.equal(repo.getRequest("req_seed_2", "usr_diego")?.requester.city, "Mannheim");

  repo.updateRequestStatus("req_seed_2", "usr_clara", "accepted");
  const aceptada = repo.getRequest("req_seed_2", "usr_clara");
  assert.equal(aceptada?.requester.city, "Mannheim", "sin ciudad no se puede quedar");

  repo.setUserPrivacy("usr_diego", DEFAULT_PRIVACY);
});

test("una lista anónima no publica quién la firma", () => {
  const list = repo.createReadingList("usr_ana", {
    title: "Lista sin firma",
    description: "",
    showOwner: false,
  });

  // Sin firma, el nombre y el id solo los ve la propia persona.
  assert.deepEqual(repo.getReadingList(list.id, null)?.owner, { id: "", name: "" });
  assert.deepEqual(repo.getReadingList(list.id, "usr_diego")?.owner, { id: "", name: "" });
  assert.deepEqual(repo.getReadingList(list.id, "usr_ana")?.owner, {
    id: "usr_ana",
    name: "Ana Martínez",
  });

  // Si se firma, vuelve a verse también sin sesión.
  repo.updateReadingList("usr_ana", list.id, {
    title: "Lista firmada",
    description: "",
    showOwner: true,
  });
  assert.equal(repo.getReadingList(list.id, null)?.owner.name, "Ana Martínez");
});

test("las notas de una lista solo las devuelve a su dueño", async () => {
  const { getDb } = await import("../src/lib/db/index.ts");
  const list = repo.createReadingList("usr_ana", {
    title: "Notas privadas",
    description: "",
  });
  repo.addToList("usr_ana", list.id, "bok_1");
  getDb()
    .prepare("UPDATE reading_list_items SET note = ? WHERE list_id = ? AND book_id = ?")
    .run("Lo dejo a nombre de mi madre.", list.id, "bok_1");

  assert.equal(
    repo.getReadingList(list.id, "usr_ana")!.books[0]?.note,
    "Lo dejo a nombre de mi madre.",
  );
  assert.equal(repo.getReadingList(list.id, "usr_diego")!.books[0]?.note, "");
  assert.equal(repo.getReadingList(list.id, null)!.books[0]?.note, "");
});

test("el directorio respeta la visibilidad del perfil", () => {
  const viewers = (viewerId: string) => repo.listReaders({ viewerId });
  repo.setFollow("usr_ana", "usr_lucia", false);

  // «Solo yo»: no aparece en el directorio.
  repo.setUserPrivacy("usr_lucia", { ...DEFAULT_PRIVACY, profileVisibility: "private" });
  assert.equal(
    viewers("usr_ana").readers.some((reader) => reader.user.id === "usr_lucia"),
    false,
  );

  // «Solo a quienes me siguen»: aparece con el nombre (reconocer a quién sigues) pero
  // sin biografía hasta que hay seguimiento.
  repo.setUserPrivacy("usr_lucia", { ...DEFAULT_PRIVACY, profileVisibility: "followers" });
  const sinSeguir = viewers("usr_ana").readers.find((reader) => reader.user.id === "usr_lucia");
  assert.ok(sinSeguir);
  assert.equal(sinSeguir.user.name, "Lucía Prieto");
  assert.equal(sinSeguir.user.bio, "");

  repo.setFollow("usr_ana", "usr_lucia", true);
  const siguiendo = viewers("usr_ana").readers.find((reader) => reader.user.id === "usr_lucia");
  assert.equal(siguiendo?.user.bio, "Novela contemporánea.");

  repo.setFollow("usr_ana", "usr_lucia", false);
  repo.setUserPrivacy("usr_lucia", DEFAULT_PRIVACY);
});

test("la ciudad oculta tampoco se filtra en las listas de seguidores", () => {
  repo.setFollow("usr_diego", "usr_ana", true);
  repo.setUserPrivacy("usr_diego", { ...DEFAULT_PRIVACY, cityPrecision: "hidden" });

  const followEdges = repo.listFollowEdges("usr_ana", "followers", "usr_clara");
  const diego = followEdges.find((entry) => entry.user.id === "usr_diego");
  assert.ok(diego, "Diego debería aparecer como seguidor");
  assert.equal(diego.user.city, "");

  repo.setUserPrivacy("usr_diego", DEFAULT_PRIVACY);
  repo.setFollow("usr_diego", "usr_ana", false);
});

test("el hilo directo no revela una ciudad oculta", () => {
  repo.setUserPrivacy("usr_diego", { ...DEFAULT_PRIVACY, cityPrecision: "hidden" });
  repo.setFollow("usr_ana", "usr_diego", true);
  repo.setFollow("usr_diego", "usr_ana", true);

  assert.equal(repo.directThread("usr_ana", "usr_diego").peer.city, "");

  repo.setFollow("usr_ana", "usr_diego", false);
  repo.setFollow("usr_diego", "usr_ana", false);
  repo.setUserPrivacy("usr_diego", DEFAULT_PRIVACY);
});

test("una obra con ciudad oculta sigue existiendo sin publicar la ciudad", () => {
  const user = repo.createUser({
    name: "Obra Reservada",
    email: "obra-reservada@wanderbibliothek.test",
    passwordHash: "scrypt$00$00",
    city: "Zzyzx",
  });
  const listing = repo.createListing(user.id, {
    title: "Obra con una sola copia oculta",
    author: "Autora Reservada",
    category: "Ficción",
    condition: "Buen estado",
    isbn: null,
    city: "Zzyzx",
    tags: [],
  });
  repo.setUserPrivacy(user.id, {
    profileVisibility: "members",
    cityPrecision: "hidden",
    signAs: "name",
    dmPolicy: "mutual",
  });
  repo.invalidatePublicWorksCache();
  const work = repo
    .listPublicWorks()
    .find((entry) => entry.id === listing.bookId || entry.title === "Obra con una sola copia oculta");
  assert.ok(work, "la obra no desaparece del catálogo público");
  assert.equal(work!.copies, 1);
  assert.equal(work!.cities.length, 0, "la ciudad oculta no se publica");
});

test("el directorio oculta la ciudad de un perfil solo para seguidores", () => {
  const target = repo.createUser({
    name: "Perfil Reservado",
    email: "perfil-reservado@wanderbibliothek.test",
    passwordHash: "scrypt$00$00",
    city: "Leipzig",
  });
  const viewer = repo.createUser({
    name: "Visitante",
    email: "visitante-directorio@wanderbibliothek.test",
    passwordHash: "scrypt$00$00",
    city: "Leipzig",
  });
  repo.createListing(target.id, {
    title: "Libro del perfil reservado",
    author: "Autora",
    category: "Ficción",
    condition: "Buen estado",
    isbn: null,
    city: "Leipzig",
    tags: [],
  });
  repo.setUserPrivacy(target.id, {
    profileVisibility: "followers",
    cityPrecision: "exact",
    signAs: "name",
    dmPolicy: "mutual",
  });

  const antes = repo.listReaders({ viewerId: viewer.id }).readers.find(
    (entry) => entry.user.id === target.id,
  );
  assert.equal(antes?.user.city, "", "sin seguir el perfil, no se revela la ciudad");
  assert.equal(antes?.distanceKm, null);

  repo.setFollow(viewer.id, target.id, true);
  const despues = repo.listReaders({ viewerId: viewer.id }).readers.find(
    (entry) => entry.user.id === target.id,
  );
  assert.equal(despues?.user.city, "Leipzig");
});

test("actividad y comentarios filtrados por ciudad no revelan una ciudad oculta", () => {
  const user = repo.createUser({
    name: "Ciudad Ocultada",
    email: "ciudad-ocultada-actividad@wanderbibliothek.test",
    passwordHash: "scrypt$00$00",
    city: "Hiddenville",
  });
  const listing = repo.createListing(user.id, {
    title: "Libro oculto en actividad",
    author: "Autora",
    category: "Ficción",
    condition: "Buen estado",
    isbn: null,
    city: "Hiddenville",
    tags: [],
  });
  repo.createBookComment({
    bookId: listing.bookId,
    authorId: user.id,
    body: "Un comentario en una ciudad que no se muestra.",
    spoiler: false,
  });
  repo.setUserPrivacy(user.id, {
    profileVisibility: "members",
    cityPrecision: "hidden",
    signAs: "name",
    dmPolicy: "mutual",
  });

  assert.equal(
    repo.listActivity(50, "Hiddenville").some((item) => item.listingId === listing.id),
    false,
  );
  assert.equal(
    repo.listRecentComments(50, null, "Hiddenville").some((item) => item.bookId === listing.bookId),
    false,
  );
});

test("el hilo directo respeta la visibilidad del perfil y no entrega claves sin permiso", () => {
  const target = repo.createUser({
    name: "Perfil Directo Reservado",
    email: "perfil-directo@wanderbibliothek.test",
    passwordHash: "scrypt$00$00",
    city: "Leipzig",
  });
  const viewer = repo.createUser({
    name: "Visitante Directo",
    email: "visitante-directo@wanderbibliothek.test",
    passwordHash: "scrypt$00$00",
    city: "Leipzig",
  });
  repo.setPublicKey(target.id, { kty: "EC", crv: "P-256", x: "directo-target-x", y: "directo-target-y" });
  repo.setPublicKey(viewer.id, { kty: "EC", crv: "P-256", x: "directo-viewer-x", y: "directo-viewer-y" });

  repo.setUserPrivacy(target.id, {
    profileVisibility: "private",
    cityPrecision: "exact",
    signAs: "name",
    dmPolicy: "mutual",
  });
  const privado = repo.directThread(viewer.id, target.id);
  assert.equal(privado.peer.city, "", "un perfil «solo yo» no revela la ciudad por el hilo directo");
  assert.equal(privado.peer.keys.length, 0, "sin permiso no se entregan claves públicas");

  repo.setUserPrivacy(target.id, {
    profileVisibility: "followers",
    cityPrecision: "exact",
    signAs: "name",
    dmPolicy: "mutual",
  });
  assert.equal(repo.directThread(viewer.id, target.id).peer.city, "");

  repo.setFollow(viewer.id, target.id, true);
  repo.setFollow(target.id, viewer.id, true);
  const abierto = repo.directThread(viewer.id, target.id);
  assert.equal(abierto.peer.city, "Leipzig");
  assert.ok(abierto.peer.keys.length > 0, "con permiso sí se entregan las claves");
});

test("se puede responder a un comentario de otra edición de la misma obra", () => {
  const owner = repo.createUser({
    name: "Autora de la Obra Compartida",
    email: "obra-compartida@wanderbibliothek.test",
    passwordHash: "scrypt$00$00",
    city: "Leipzig",
  });
  const editionA = repo.createListing(owner.id, {
    title: "Obra Compartida Entre Ediciones",
    author: "Autora Única",
    category: "Ficción",
    condition: "Buen estado",
    isbn: "9780000000017",
    city: "Leipzig",
    tags: [],
  });
  const editionB = repo.createListing(owner.id, {
    title: "Obra Compartida Entre Ediciones",
    author: "Autora Única",
    category: "Ficción",
    condition: "Buen estado",
    isbn: "9780000000024",
    city: "Leipzig",
    tags: [],
  });
  assert.notEqual(editionA.bookId, editionB.bookId);

  const parent = repo.createBookComment({
    bookId: editionB.bookId,
    authorId: "usr_ana",
    body: "Comentario escrito en la edición B.",
    spoiler: false,
  });
  const reply = repo.createBookComment({
    bookId: editionA.bookId,
    authorId: "usr_clara",
    body: "Respuesta desde la edición A.",
    spoiler: false,
    parentId: parent.id,
  });
  assert.ok(reply.id);
});

test("el bloqueo reserva también la cabecera del perfil y la actividad", () => {
  const bloqueador = repo.createUser({
    name: "Bloqueador Actividad",
    email: "bloqueador-actividad@wanderbibliothek.test",
    passwordHash: "scrypt$00$00",
    city: "Leipzig",
  });
  const bloqueado = repo.createUser({
    name: "Bloqueado Actividad",
    email: "bloqueado-actividad@wanderbibliothek.test",
    passwordHash: "scrypt$00$00",
    city: "Leipzig",
  });
  const listing = repo.createListing(bloqueador.id, {
    title: "Libro del bloqueador",
    author: "Autora",
    category: "Ficción",
    condition: "Buen estado",
    isbn: null,
    city: "Leipzig",
    tags: [],
  });
  repo.blockUser(bloqueador.id, bloqueado.id);

  const perfil = repo.getPublicProfile(bloqueador.id, bloqueado.id);
  assert.ok(perfil);
  assert.equal(perfil.restricted, true);
  assert.equal(perfil.user.city, "");
  assert.equal(perfil.listings.length, 0);
  assert.equal(
    repo.listActivity(50, null, bloqueado.id).some((item) => item.listingId === listing.id),
    false,
  );
  assert.equal(repo.listUserActivity(bloqueador.id, 8, bloqueado.id).length, 0);
});
