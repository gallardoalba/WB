import { cache } from "react";

import { getDb } from "../db";
import { normalizeCoverUrl } from "../text";

/**
 * Catálogo público: lo único del catálogo que puede indexar un buscador.
 *
 * Publica la obra y cifras agregadas, nunca datos de personas. El nombre, el id
 * y el perfil de quien ofrece una copia no salen de aquí: publicar «quién tiene
 * qué libro y en qué ciudad» en Google fue el motivo por el que `robots.txt`
 * bloquea `/libro/`, `/u/` y el resto de vistas con sesión.
 *
 * Las ediciones de una misma obra (mismo `work_key`) comparten página: la URL
 * canónica es la edición más antigua, igual que en `workBooks()`.
 */
export type PublicWorkCity = { city: string; copies: number };

export type PublicWork = {
  /** Edición canónica: la más antigua de la obra. Es la que va en la URL. */
  id: string;
  title: string;
  author: string;
  category: string;
  language: string;
  isbn: string | null;
  coverUrl: string | null;
  /** Verlag, Erscheinungsjahr y Reihe de la edición canónica. */
  publisher: string | null;
  year: string | null;
  series: string | null;
  /** Páginas de la edición canónica. */
  pages: number | null;
  /** Ejemplares disponibles sumando todas las ediciones de la obra. */
  copies: number;
  /** Ciudades con ejemplares, de más a menos. Nunca quién los tiene. */
  cities: PublicWorkCity[];
};

type BookRow = {
  id: string;
  title: string;
  author: string;
  category: string;
  language: string;
  isbn: string | null;
  cover_url: string | null;
  work_key: string | null;
  work_id: string | null;
  publisher: string | null;
  year: string | null;
  series: string | null;
  pages: number | null;
};

type AvailableRow = { book_id: string; city: string };

/**
 * Todas las ediciones de una obra comparten página.
 *
 * Manda `work_id` (v57); `work_key` sigue valiendo para una fila que aún no lo
 * tenga, y una obra de una sola edición cae en su propio id, como siempre.
 */
function workGroupOf(book: { id: string; work_id: string | null; work_key: string | null }): string {
  return book.work_id || book.work_key || book.id;
}

function readBooks(): BookRow[] {
  // Orden por antigüedad: la primera fila de cada obra es la canónica.
  return getDb()
    .prepare(
      `SELECT id, title, author, category, language, isbn, cover_url, work_key, work_id,
              publisher, year, series, pages
         FROM books
        ORDER BY created_at ASC, id ASC`,
    )
    .all() as BookRow[];
}

function readAvailable(): AvailableRow[] {
  return getDb()
    .prepare(
      `SELECT l.book_id AS book_id,
              CASE WHEN u.city_precision = 'hidden' THEN '' ELSE l.city END AS city
         FROM listings l
         JOIN users u ON u.id = l.owner_id
        WHERE l.status = 'available' AND u.is_suspended = 0`,
    )
    .all() as AvailableRow[];
}

function sortedCities(cities: Map<string, number>): PublicWorkCity[] {
  return [...cities.entries()]
    .filter(([city]) => city !== "")
    .map(([city, copies]) => ({ city, copies }))
    .sort((a, b) => b.copies - a.copies || a.city.localeCompare(b.city, "de"));
}

function toPublicWork(book: BookRow, cities: Map<string, number>): PublicWork {
  let copies = 0;
  for (const count of cities.values()) copies += count;
  return {
    id: book.id,
    title: book.title,
    author: book.author,
    category: book.category,
    language: book.language,
    isbn: book.isbn,
    coverUrl: normalizeCoverUrl(book.cover_url),
    publisher: book.publisher ?? null,
    year: book.year ?? null,
    series: book.series ?? null,
    pages: book.pages ?? null,
    copies,
    cities: sortedCities(cities),
  };
}

/**
 * Índice completo en memoria. El catálogo es pequeño (una fila por ejemplar) y
 * así se agrupan ediciones, se suman ciudades y se ordena de una sola pasada,
 * sin una consulta por obra.
 */
function buildCatalogIndex(): { works: PublicWork[]; byBook: Map<string, PublicWork> } {
  const groups = new Map<string, BookRow[]>();
  for (const book of readBooks()) {
    const key = workGroupOf(book);
    const group = groups.get(key);
    if (group) group.push(book);
    else groups.set(key, [book]);
  }

  const copiesByBook = new Map<string, Map<string, number>>();
  for (const row of readAvailable()) {
    const cities = copiesByBook.get(row.book_id) ?? new Map<string, number>();
    cities.set(row.city, (cities.get(row.city) ?? 0) + 1);
    copiesByBook.set(row.book_id, cities);
  }

  const works: PublicWork[] = [];
  const byBook = new Map<string, PublicWork>();
  for (const editions of groups.values()) {
    const cities = new Map<string, number>();
    for (const edition of editions) {
      for (const [city, count] of copiesByBook.get(edition.id) ?? []) {
        cities.set(city, (cities.get(city) ?? 0) + count);
      }
    }
    // Sin ejemplares disponibles no hay nada que ofrecer. Las copias con
    // ciudad oculta cuentan como copias, pero no aportan ciudad.
    if ([...cities.values()].reduce((total, count) => total + count, 0) === 0) continue;
    const work = toPublicWork(editions[0]!, cities);
    works.push(work);
    for (const edition of editions) byBook.set(edition.id, work);
  }

  works.sort((a, b) => b.copies - a.copies || a.title.localeCompare(b.title, "de"));
  return { works, byBook };
}

type CatalogIndex = { works: PublicWork[]; byBook: Map<string, PublicWork> };

/** Un minuto: la ficha, el feed y la tarjeta social comparten el mismo trabajo. */
const CATALOG_CACHE_MS = 60_000;
let cachedIndex: { at: number; revision: number; index: CatalogIndex } | null = null;

/** SQLite cambia `data_version` cuando otra conexión escribe en la base. */
function catalogRevision(): number {
  return Number(getDb().pragma("data_version", { simple: true }));
}

/** Tira la copia en proceso. La llama `invalidatePublicData()` al mutar. */
export function invalidatePublicWorksCache(): void {
  cachedIndex = null;
}

/**
 * Índice del catálogo, reutilizado dentro de una misma representación.
 *
 * `generateMetadata` y la página piden la misma obra: sin esto cada visita a una
 * ficha recorría el catálogo dos veces. `cache()` de React deduplica por
 * petición y, fuera de un render (pruebas, scripts), se comporta como una
 * llamada normal.
 */
const catalogIndex = cache((): CatalogIndex => {
  // En producción se guarda un minuto: el barrido es O(catálogo) y es síncrono,
  // así que una ráfaga de rastreadores lo pagaría entero en cada página. Fuera
  // de producción se lee siempre, para que las pruebas vean lo que acaban de
  // escribir.
  if (process.env.NODE_ENV !== "production") return buildCatalogIndex();
  // `performance.now()` y no `Date.now()`: esta función también corre en el
  // prerender, y Next aborta el render con «encountered the unstable value
  // Date.now()». El reloj monótono no es un dato que se pinte —solo decide si
  // la copia en proceso sigue fresca—, así que es lo correcto aquí: además no
  // salta si alguien ajusta la hora del servidor.
  const now = performance.now();
  const revision = catalogRevision();
  if (
    cachedIndex &&
    cachedIndex.revision === revision &&
    now - cachedIndex.at < CATALOG_CACHE_MS
  ) {
    return cachedIndex.index;
  }
  const index = buildCatalogIndex();
  cachedIndex = { at: now, revision, index };
  return index;
});

/** Página de obras con al menos un ejemplar disponible, de más a menos. */
export function listPublicWorksPage(
  options: { limit?: number; offset?: number } = {},
): { total: number; works: PublicWork[] } {
  // `total` y la página salen de la misma instantánea del índice: si el
  // catálogo cambia entre dos peticiones, no se mezclan dos recuentos.
  const { works } = catalogIndex();
  const offset = Math.max(0, options.offset ?? 0);
  const limit = options.limit === undefined ? works.length : Math.max(0, options.limit);
  return { total: works.length, works: works.slice(offset, offset + limit) };
}

/** Obras con al menos un ejemplar disponible, de más ofertadas a menos. */
export function listPublicWorks(options: { limit?: number; offset?: number } = {}): PublicWork[] {
  return listPublicWorksPage(options).works;
}

/** Cuántas obras se pueden enseñar en público (para paginar y para el sitemap). */
export function publicWorkCount(): number {
  return catalogIndex().works.length;
}

/**
 * Obra por cualquiera de sus ediciones. Devuelve `null` si el libro no existe;
 * si existe pero no tiene ejemplares, devuelve la obra con `copies: 0` para que
 * la página pueda responder con su propio aviso (y `noindex`).
 */
export function getPublicWork(bookId: string): PublicWork | null {
  const indexed = catalogIndex().byBook.get(bookId);
  if (indexed) return indexed;

  const book = getDb()
    .prepare(
      `SELECT id, title, author, category, language, isbn, cover_url, work_key, work_id,
              publisher, year, series, pages
         FROM books WHERE id = ?`,
    )
    .get(bookId) as BookRow | undefined;
  if (!book) return null;
  return toPublicWork(book, new Map());
}
