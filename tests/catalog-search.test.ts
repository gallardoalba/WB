/**
 * Buscar obras del catálogo y editar la ficha de un ejemplar.
 *
 * La ficha bibliográfica cuelga de la **obra**, no de la copia: corregir una
 * errata en un ejemplar cambia el título de todas las copias del mismo libro y
 * tiene que reaparecer en las búsquedas. `searchBooks` alimenta el buscador
 * global.
 */
import assert from "node:assert/strict";
import { before, test } from "node:test";

process.env.WANDERBIBLIOTHEK_DB = ":memory:";

type RepoModule = typeof import("../src/lib/repo.ts");
type DbModule = typeof import("../src/lib/db/index.ts");

let repo: RepoModule;
let dbModule: DbModule;

before(async () => {
  repo = await import("../src/lib/repo.ts");
  dbModule = await import("../src/lib/db/index.ts");
});

/** Parámetros del catálogo con solo lo que cambia en cada prueba. */
const catalogParams = (patch: Record<string, unknown> = {}) => ({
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
  ...patch,
});

function nuevaCuenta(nombre: string, email: string) {
  return repo.createUser({
    name: nombre,
    email,
    city: "Leipzig",
    passwordHash: "scrypt$00$00",
  });
}

function publicar(userId: string, title: string, author: string, isbn: string | null = null) {
  return repo.createListing(userId, {
    title,
    author,
    category: "Ficción",
    condition: "Buen estado",
    isbn,
    city: "Leipzig",
    tags: [],
  });
}

test("el catálogo va de quince en quince y el scroll pide una fila", async () => {
  const { PAGE_SIZE } = await import("../src/lib/repo/catalog.ts");
  assert.equal(PAGE_SIZE, 15, "quince tarjetas: tres filas completas de cinco columnas");

  const user = nuevaCuenta("Paginador", "paginador@example.test");
  for (let index = 1; index <= 22; index += 1) {
    publicar(user.id, `Paginador ${String(index).padStart(2, "0")}`, "Autora", null);
  }

  const primera = repo.catalogPage(null, catalogParams({ q: "paginador" }));
  assert.equal(primera.total, 22);
  assert.equal(primera.items.length, 15);
  assert.equal(primera.pageSize, 15);
  assert.equal(primera.hasMore, true);

  const segunda = repo.catalogPage(null, catalogParams({ q: "paginador", page: 2 }));
  assert.equal(segunda.items.length, 7);
  assert.equal(segunda.hasMore, false);
  // Ninguna tarjeta se repite entre páginas.
  const ids = new Set([...primera.items, ...segunda.items].map((listing) => listing.id));
  assert.equal(ids.size, 22);

  // El scroll pide una fila: cinco en pantalla ancha, tres en portátil. Va por
  // desplazamiento porque cada tirada tiene un tamaño distinto según el ancho,
  // y `page` no vale: la página 2 con `pageSize` 5 devolvería lo ya pintado.
  const fila = repo.catalogPage(null, catalogParams({ q: "paginador", pageSize: 5, offset: 15 }));
  assert.equal(fila.items.length, 5);
  assert.equal(fila.pageSize, 5);
  assert.equal(fila.hasMore, true);
  const pintados = new Set(primera.items.map((listing) => listing.id));
  assert.equal(
    fila.items.some((listing) => pintados.has(listing.id)),
    false,
    "la fila nueva no repite ninguna tarjeta de la primera página",
  );

  // La última tirada es más corta que la fila y ya no queda nada detrás.
  const cola = repo.catalogPage(null, catalogParams({ q: "paginador", pageSize: 5, offset: 20 }));
  assert.equal(cola.items.length, 2);
  assert.equal(cola.hasMore, false);

  // Un enlace viejo con una página que ya no existe cae a la última real.
  const fuera = repo.catalogPage(null, catalogParams({ q: "paginador", page: 99 }));
  assert.equal(fuera.page, 2);
  assert.equal(fuera.items.length, 7);
});

test("el catálogo resuelve total y página en una sola pasada", () => {
  const user = nuevaCuenta("Pasada", "pasada-sola-consulta@example.test");
  publicar(user.id, "Consulta Única Del Catálogo", "Autora", null);
  const db = dbModule.getDb() as unknown as { prepare: (sql: string) => unknown };
  const original = db.prepare;
  let count = 0;
  db.prepare = function (this: unknown, sql: string) {
    count += 1;
    return original.call(this, sql);
  };
  let page: ReturnType<typeof repo.catalogPage>;
  try {
    page = repo.catalogPage(null, catalogParams({ q: "consulta única del catálogo" }));
  } finally {
    db.prepare = original;
  }
  assert.equal(page.items.length, 1);
  assert.equal(page.total, 1);
  assert.ok(count <= 1, `el catálogo prepara ${count} consultas para una página con resultados`);
});

test("el buscador ignora términos demasiado cortos y los comodines de SQL", () => {
  assert.deepEqual(repo.searchBooks(""), []);
  assert.deepEqual(repo.searchBooks(" a "), []);
  // `%` y `_` son comodines de `LIKE`: no deben convertirse en «todo».
  assert.deepEqual(repo.searchBooks("%%"), []);
  assert.deepEqual(repo.searchBooks("__"), []);
});

test("el buscador encuentra por título y por autoría sin acentos", () => {
  const user = nuevaCuenta("Buscador", "buscador@example.test");
  publicar(user.id, "El infinito en un junco", "Irene Vallejo", "9788417860790");

  const porTitulo = repo.searchBooks("infinito");
  assert.ok(porTitulo.some((book) => book.title === "El infinito en un junco"));

  const porAutor = repo.searchBooks("vallejo");
  assert.ok(porAutor.some((book) => book.author === "Irene Vallejo"));

  // Consulta con acento contra título sin acento y al revés.
  const conAcento = repo.searchBooks("infínito");
  assert.ok(conAcento.some((book) => book.title === "El infinito en un junco"));
});

test("los títulos no latinos no se fusionan y se pueden buscar", () => {
  const user = nuevaCuenta("Unicode", "unicode@example.test");
  const primero = publicar(user.id, "战争与和平", "托尔斯泰", null);
  const segundo = publicar(user.id, "安娜·卡列尼娜", "托尔斯泰", null);
  assert.notEqual(primero.bookId, segundo.bookId, "dos obras chinas distintas no comparten ficha");

  const resultados = repo.catalogPage(null, catalogParams({ q: "战争" }));
  assert.equal(resultados.total, 1, "la consulta china filtra, no devuelve todo el catálogo");
  assert.equal(resultados.items[0]?.title, "战争与和平");
  assert.equal(resultados.items[0]?.bookId, primero.bookId);
});

test("el buscador devuelve primero los títulos que empiezan por el término", () => {
  const user = nuevaCuenta("Orden", "orden@example.test");
  publicar(user.id, "Der Vorleser", "Bernhard Schlink", null);
  publicar(user.id, "Der Prozess", "Franz Kafka", null);
  publicar(user.id, "Der", "Anónimo", null);

  const resultados = repo.searchBooks("der", 10);
  assert.ok(resultados.length >= 3);
  // El más corto y el que empieza por el término van delante.
  assert.equal(resultados[0]?.title, "Der");
  assert.ok(resultados.findIndex((book) => book.title === "Der Prozess") <
    resultados.findIndex((book) => book.title === "Der Vorleser"));

  // El límite se acota entre 1 y 20 aunque quien llama pida otra cosa.
  assert.equal(repo.searchBooks("der", 0).length, 1);
  assert.ok(repo.searchBooks("der", 100).length <= 20);
});

test("editar la ficha cambia el sello, el año y la colección de la obra", () => {
  const user = nuevaCuenta("Ficha", "ficha@example.test");
  const listing = publicar(user.id, "Libro con ficha", "Autora Ficha", "9783000000010");

  repo.editListing(user.id, listing.id, {
    condition: "Como nuevo",
    city: "Leipzig",
    notes: "",
    tags: [],
    publisher: "  Suhrkamp  ",
    year: "  1999 ",
    series: "  Bibliothek Suhrkamp  ",
  });

  const editado = repo.getListing(listing.id, user.id);
  assert.ok(editado);
  assert.equal(editado.publisher, "Suhrkamp", "se recortan los espacios");
  assert.equal(editado.year, "1999");
  assert.equal(editado.series, "Bibliothek Suhrkamp");

  // Un campo vacío vuelve a `null`, no a cadena vacía.
  repo.editListing(user.id, listing.id, {
    condition: "Como nuevo",
    city: "Leipzig",
    notes: "",
    tags: [],
    publisher: "   ",
    year: "",
    series: " ",
  });
  const limpio = repo.getListing(listing.id, user.id);
  assert.equal(limpio?.publisher, null);
  assert.equal(limpio?.year, null);
  assert.equal(limpio?.series, null);
});

test("corregir el título actualiza la búsqueda de todas las copias", () => {
  const primera = nuevaCuenta("Copia Uno", "copia-uno@example.test");
  const segunda = nuevaCuenta("Copia Dos", "copia-dos@example.test");
  // Mismo ISBN: las dos copias comparten obra.
  const mia = publicar(primera.id, "Titulo con errata", "Autora Compartida", "9783000000011");
  const suya = publicar(segunda.id, "Titulo con errata", "Autora Compartida", "9783000000011");

  repo.editListing(primera.id, mia.id, {
    condition: "Buen estado",
    city: "Leipzig",
    notes: "",
    tags: [],
    title: "Título corregido",
  });

  // La otra copia enseña la corrección: la ficha es de la obra.
  assert.equal(repo.getListing(suya.id, segunda.id)?.title, "Título corregido");

  // Y las dos entran en la búsqueda por el título nuevo.
  const encontrados = repo.searchBooks("corregido");
  assert.ok(encontrados.some((book) => book.title === "Título corregido"));
  const claves = dbModule
    .getDb()
    .prepare("SELECT search_key FROM listings WHERE book_id = (SELECT book_id FROM listings WHERE id = ?)")
    .all(mia.id) as { search_key: string }[];
  assert.equal(claves.length, 2, "las dos copias de la obra");
  for (const fila of claves) {
    assert.match(fila.search_key, /titulo corregido/, "sin tildes, como busca el catálogo");
  }
});

test("quien solo comparte ISBN no puede editar la ficha ni la portada de la obra", () => {
  const creadora = nuevaCuenta("Creadora", "creadora@example.test");
  const copia = nuevaCuenta("Copia", "copia@example.test");
  const original = publicar(creadora.id, "Obra original", "Autora Original", "9783000000099");
  const ajena = publicar(copia.id, "Obra original", "Autora Original", "9783000000099");
  assert.equal(ajena.bookId, original.bookId, "comparten la misma obra por ISBN");

  assert.throws(
    () =>
      repo.editListing(copia.id, ajena.id, {
        condition: "Buen estado",
        city: "Leipzig",
        notes: "",
        tags: [],
        title: "Ficha secuestrada",
      }),
    /Solo quien dio de alta la obra/,
  );
  assert.equal(repo.getListing(original.id, creadora.id)?.title, "Obra original");

  // Enviar la ficha sin cambiarla no cuenta como intento de edición.
  repo.editListing(copia.id, ajena.id, {
    condition: "Como nuevo",
    city: "Leipzig",
    notes: "",
    tags: [],
    title: "Obra original",
    author: "Autora Original",
    publisher: "",
    year: "",
    series: "",
  });
  assert.equal(repo.getListing(ajena.id, copia.id)?.condition, "Como nuevo");

  assert.equal(repo.canManageBookCover(original.bookId, copia.id), false);
  assert.equal(repo.canManageBookCover(original.bookId, creadora.id), true);
});

test("la estantería guardada respeta los bloqueos", () => {
  const lectora = nuevaCuenta("Lectora Bloqueo", "lectora-bloqueo@example.test");
  const autora = nuevaCuenta("Autora Bloqueo", "autora-bloqueo@example.test");
  const listing = publicar(autora.id, "Libro bloqueado", "Autora Bloqueo", null);
  repo.setFavorite(lectora.id, listing.id, true);
  assert.ok(
    repo.shelfListings(lectora.id, "saved").items.some((item) => item.id === listing.id),
    "el guardado se ve antes de bloquear",
  );

  repo.blockUser(lectora.id, autora.id);
  assert.equal(
    repo.shelfListings(lectora.id, "saved").items.some((item) => item.id === listing.id),
    false,
    "un bloqueo también lo saca de la estantería",
  );
});

test("una obra antigua sin created_by deja editar a quien publicó la primera copia", () => {
  const primera = nuevaCuenta("Primera Copia", "primera-copia@example.test");
  const segunda = nuevaCuenta("Segunda Copia", "segunda-copia@example.test");
  const db = dbModule.getDb();
  db.prepare(
    "INSERT INTO books (id, title, title_key, author, category, created_at) VALUES (?, ?, ?, ?, ?, ?)",
  ).run("bok_sin_dueno", "Obra antigua", "obra antigua", "Autora", "Ficción", "2020-01-01T00:00:00Z");
  db.prepare(
    "INSERT INTO listings (id, book_id, owner_id, condition, city, status, search_key, created_at) VALUES (?, ?, ?, ?, ?, 'available', ?, ?)",
  ).run("lst_antigua_1", "bok_sin_dueno", primera.id, "Buen estado", "Leipzig", "", "2020-01-01T00:00:00Z");
  db.prepare(
    "INSERT INTO listings (id, book_id, owner_id, condition, city, status, search_key, created_at) VALUES (?, ?, ?, ?, ?, 'available', ?, ?)",
  ).run("lst_antigua_2", "bok_sin_dueno", segunda.id, "Buen estado", "Leipzig", "", "2020-02-01T00:00:00Z");

  assert.equal(repo.canEditBook("bok_sin_dueno", primera.id), true);
  assert.equal(repo.canEditBook("bok_sin_dueno", segunda.id), false);
  assert.equal(repo.canManageBookCover("bok_sin_dueno", primera.id), true);
});

test("no se edita la ficha de un ejemplar ajeno ni de uno retirado", () => {
  const duena = nuevaCuenta("Dueña", "duena@example.test");
  const otra = nuevaCuenta("Otra", "otra@example.test");
  const listing = publicar(duena.id, "Solo mía", "Autora", null);

  assert.throws(
    () =>
      repo.editListing(otra.id, listing.id, {
        condition: "Buen estado",
        city: "Leipzig",
        notes: "",
        tags: [],
        title: "Robado",
      }),
    /Solo puedes editar tus publicaciones/,
  );

  repo.removeListing(duena.id, listing.id);
  assert.throws(
    () =>
      repo.editListing(duena.id, listing.id, {
        condition: "Buen estado",
        city: "Leipzig",
        notes: "",
        tags: [],
      }),
    /El ejemplar no existe/,
  );
});

test("las obras de una cuenta salen sin duplicados y sin las retiradas", () => {
  const user = nuevaCuenta("Estantería", "estanteria@example.test");
  const primera = publicar(user.id, "Misma obra A", "Autora", "9783000000012");
  const segunda = publicar(user.id, "Misma obra A", "Autora", "9783000000012");
  const tercera = publicar(user.id, "Otra obra B", "Autora", null);

  const libros = repo.listOwnerBooks(user.id);
  assert.deepEqual(
    libros.map((book) => book.title).sort(),
    ["Misma obra A", "Otra obra B"],
    "dos copias de la misma obra son un solo libro",
  );

  // Al retirar **una** copia, la obra sigue estando por la otra.
  repo.removeListing(user.id, primera.id);
  repo.setListingStatus(user.id, tercera.id, "paused");
  assert.deepEqual(
    repo.listOwnerBooks(user.id).map((book) => book.title).sort(),
    ["Misma obra A", "Otra obra B"],
    "una copia retirada no oculta las demás; una pausada sigue siendo suya",
  );

  // Retiradas todas sus copias, la obra desaparece de la lista.
  repo.removeListing(user.id, segunda.id);
  assert.deepEqual(repo.listOwnerBooks(user.id).map((book) => book.title), ["Otra obra B"]);
});

test("los índices FTS siguen al alta, al cambio de título y a la baja", () => {
  // `books_fts` y `listings_fts` se mantienen por triggers: si uno se queda
  // atrás, la búsqueda devuelve lo que ya no está (o no encuentra lo nuevo) y
  // nadie se entera hasta que alguien busca. Aquí se mira el índice, no solo el
  // resultado público —que tiene un `LIKE` de respaldo y taparía el fallo—.
  const user = nuevaCuenta("Índices", "indices@example.test");
  const copia = publicar(user.id, "Niebla escarlata", "Autora Índice");
  const db = dbModule.getDb();
  const enIndice = (tabla: string, termino: string) =>
    (
      db.prepare(`SELECT COUNT(*) AS n FROM ${tabla} WHERE ${tabla} MATCH ?`).get(termino) as {
        n: number;
      }
    ).n;

  // Alta: los dos índices se rellenan por trigger.
  assert.equal(enIndice("books_fts", "niebla"), 1, "la obra entra en books_fts");
  assert.equal(enIndice("listings_fts", "escarlata"), 1, "la copia entra en listings_fts");

  // Cambio de título en la ficha de la obra: se reindexa la obra y la copia.
  repo.editListing(user.id, copia.id, {
    condition: "Buen estado",
    city: "Leipzig",
    notes: "",
    tags: [],
    title: "Claridad de la luna",
  });
  assert.equal(enIndice("books_fts", "niebla"), 0, "el título viejo sale del índice");
  assert.equal(enIndice("books_fts", "claridad"), 1);
  assert.equal(enIndice("listings_fts", "claridad"), 1, "la copia se reindexa con la ficha nueva");

  // Y la búsqueda pública lo refleja.
  assert.ok(repo.searchBooks("clarid").length >= 1);
  assert.equal(repo.catalogPage(null, catalogParams({ q: "claridad" })).total, 1);

  // Baja física: ningún camino del código borra filas (los ejemplares se
  // retiran con `removed`), pero el trigger de baja existe y hay que saber que
  // funciona antes de necesitarlo. Se usan filas propias sin `events` ni
  // referencias, que las de arriba ya arrastran el evento de publicación.
  const ahora = new Date().toISOString();
  db.prepare(
    `INSERT INTO books (id, title, title_key, author, category, created_at)
     VALUES ('bok_borrable', 'Borrable del índice', 'borrable del indice', 'Autora', 'Ficción', ?)`,
  ).run(ahora);
  db.prepare(
    `INSERT INTO listings (id, book_id, owner_id, condition, city, status, search_key, notes, created_at)
     VALUES ('lst_borrable', 'bok_borrable', ?, 'Buen estado', 'Leipzig', 'available',
             'borrable del indice autora leipzig', '', ?)`,
  ).run(user.id, ahora);
  assert.equal(enIndice("books_fts", "borrable"), 1);
  assert.equal(enIndice("listings_fts", "borrable"), 1);

  db.prepare("DELETE FROM listings WHERE id = 'lst_borrable'").run();
  assert.equal(enIndice("listings_fts", "borrable"), 0, "el trigger de baja limpia el índice");
  db.prepare("DELETE FROM books WHERE id = 'bok_borrable'").run();
  assert.equal(enIndice("books_fts", "borrable"), 0);
});

test("la portada enseña una muestra al azar y no los últimos ejemplares", () => {
  const user = nuevaCuenta("Azar", "azar@example.test");
  for (let index = 1; index <= 8; index += 1) {
    publicar(user.id, `Azar ${index}`, "Autora");
  }

  // Cada visita baraja otra vez: recargar la portada trae otros libros.
  const base = catalogParams({ q: "azar", shuffle: true });
  const ordenes = new Set(
    Array.from({ length: 5 }, () =>
      repo.catalogPage(null, base).items.map((listing) => listing.id).join(","),
    ),
  );
  assert.ok(ordenes.size > 1, "cinco visitas no pueden dar la misma portada");

  // Es una muestra del catálogo, no otra lista.
  const barajada = [...ordenes][0].split(",");
  const porFecha = repo.catalogPage(null, catalogParams({ q: "azar" }));
  const conocidos = new Set(porFecha.items.map((listing) => listing.id));
  assert.ok(barajada.every((id) => conocidos.has(id)));
});

test("la portada arranca en el idioma de la interfaz", async () => {
  // La portada no enseña el filtro de idioma: el valor de partida lo pone el
  // idioma de la web, para que quien lee en alemán no aterrice en un estante de
  // libros en castellano. En el catálogo la barra sí lo enseña y lo cambia.
  const { homeCatalogLanguage } = await import("../src/lib/domain.ts");
  assert.equal(homeCatalogLanguage("de", null), "Alemán");
  assert.equal(homeCatalogLanguage("es", undefined), "Español");
  assert.equal(homeCatalogLanguage("en", ""), "Inglés");
  // Una elección en la URL manda, también «Todos» y también un valor raro.
  assert.equal(homeCatalogLanguage("de", "Todos"), null);
  assert.equal(homeCatalogLanguage("de", "Español"), null);
  assert.equal(homeCatalogLanguage("de", "Klingon"), null);

  const user = nuevaCuenta("Idiomas", "idiomas@example.test");
  for (const [title, language] of [
    ["Idioma uno", "Alemán"],
    ["Idioma dos", "Español"],
  ] as const) {
    repo.createListing(user.id, {
      title,
      author: "Autora",
      category: "Ficción",
      condition: "Buen estado",
      isbn: null,
      language,
      city: "Leipzig",
      tags: [],
    });
  }

  const alemanes = repo.catalogPage(null, catalogParams({ q: "idioma", language: "Alemán" }));
  assert.deepEqual(
    alemanes.items.map((listing) => listing.language),
    ["Alemán"],
    "el filtro deja fuera el libro en castellano",
  );
  assert.equal(
    repo.catalogPage(null, catalogParams({ q: "idioma" })).total,
    2,
    "sin filtro la portada enseña la mezcla",
  );
});

/**
 * La obra de una edición no cambia porque otra persona escriba el título de
 * otra forma al publicar el **mismo ISBN**. Antes de la v57 la clave derivada
 * solo se escribía si estaba vacía; al pasar a `work_id` hay que conservar esa
 * garantía, o publicar «Quijote» sobre el ISBN de «Don Quijote de la Mancha»
 * reagruparía el libro entero sin avisar.
 */
test("republicar un ISBN no reagrupa la obra aunque el título se escriba distinto", () => {
  const primera = nuevaCuenta("Primera", "primera-reagrupa@example.test");
  const segunda = nuevaCuenta("Segunda", "segunda-reagrupa@example.test");
  const isbn = "9788420412146";

  const original = publicar(primera.id, "Don Quijote de la Mancha", "Miguel de Cervantes", isbn);
  const libro = original.bookId;
  const obra = () =>
    dbModule.getDb().prepare("SELECT work_id FROM books WHERE id = ?").get(libro) as {
      work_id: string | null;
    };
  const obraOriginal = obra().work_id;
  assert.ok(obraOriginal, "la primera edición estrena su obra");
  const worksAntes = dbModule.getDb().prepare("SELECT COUNT(*) AS count FROM works").get() as {
    count: number;
  };

  // Otra persona publica el mismo ISBN con el título abreviado.
  const repetida = publicar(segunda.id, "Quijote", "Cervantes", isbn);
  assert.equal(repetida.bookId, libro, "es la misma edición: mismo ISBN, mismo libro");
  assert.notEqual(repetida.id, original.id, "pero es otro ejemplar");

  // La edición sigue en la misma obra y no ha aparecido una segunda.
  assert.equal(obra().work_id, obraOriginal, "la obra de la edición no se reagrupa");
  const worksDespues = dbModule.getDb().prepare("SELECT COUNT(*) AS count FROM works").get() as {
    count: number;
  };
  assert.equal(worksDespues.count, worksAntes.count, "no se ha creado una obra nueva");

  const books = dbModule.getDb()
    .prepare("SELECT COUNT(*) AS count FROM books WHERE isbn = ?")
    .get(isbn) as { count: number };
  assert.equal(books.count, 1, "no se ha creado una edición nueva");
});

test("ocultar la ciudad la quita del índice de búsqueda y no la revela por q", () => {
  const user = nuevaCuenta("Ciudad Reservada", "ciudad-reservada@example.test");
  const listing = publicar(user.id, "Libro de ciudad reservada", "Autora Reservada");
  const db = dbModule.getDb();
  db.prepare("UPDATE listings SET city = 'Zzyzx', search_key = ? WHERE id = ?").run(
    "libro de ciudad reservada autora reservada zzyzx",
    listing.id,
  );
  repo.setUserPrivacy(user.id, {
    profileVisibility: "members",
    cityPrecision: "hidden",
    signAs: "name",
    dmPolicy: "mutual",
  });

  const resultados = repo.catalogPage(null, catalogParams({ q: "zzyzx" }));
  assert.equal(resultados.items.some((item) => item.id === listing.id), false);
  const guardado = dbModule
    .getDb()
    .prepare("SELECT search_key FROM listings WHERE id = ?")
    .get(listing.id) as { search_key: string };
  assert.doesNotMatch(guardado.search_key, /zzyzx/);
});
