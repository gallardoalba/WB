/**
 * Facetas del catálogo calculadas sobre SQLite.
 *
 * No hay motor de búsqueda externo: el catálogo es pequeño y FTS5 ya resuelve
 * la búsqueda. Aquí solo se agrupan los resultados que el catálogo ya conoce,
 * omitiendo la dimensión que se cuenta para que sus opciones no se recorten a
 * lo que ya está seleccionado.
 */
import { getDb } from "./db";
import type { CatalogParams } from "./validation";
import { normalizeText } from "./text";
import {
  BLOCK_FILTER,
  CITY_VISIBLE,
  distanceParts,
  ftsQuery,
  OWNER_ACTIVE,
  VISIBILITY,
} from "./repo/shared";

export type FacetValue = { value: string; count: number };
export type CatalogFacets = {
  category: FacetValue[];
  language: FacetValue[];
  tag: FacetValue[];
  city: FacetValue[];
  condition: FacetValue[];
};

type Dimension = keyof CatalogFacets;

function baseQuery(
  userId: string | null,
  params: CatalogParams,
  omit?: Dimension,
): { from: string; where: string; binds: Record<string, unknown> } {
  const viewer = userId ?? "";
  const tokens = normalizeText(params.q).split(" ").filter(Boolean);
  const distance = distanceParts(viewer);
  const radius = userId && distance.expression !== "NULL" ? params.radius : 0;
  // Al contar la dimensión de ciudad se omite también el radio: su JOIN usa
  // @fromCity y, si se saltaba la condición, quedaba un parámetro sin enlazar.
  const useRadius = radius > 0 && omit !== "city";
  const binds: Record<string, unknown> = { userId: viewer };
  const clauses = [VISIBILITY, OWNER_ACTIVE, BLOCK_FILTER, "l.status = 'available'"];

  if (params.category && params.category !== "Todos" && omit !== "category") {
    clauses.push("b.category = @category");
    binds.category = params.category;
  }
  if (params.language && params.language !== "Todos" && omit !== "language") {
    clauses.push("b.language = @language");
    binds.language = params.language;
  }
  if (params.tag && omit !== "tag") {
    clauses.push(
      "EXISTS (SELECT 1 FROM listing_tags lt WHERE lt.listing_id = l.id AND lt.tag = @tag)",
    );
    binds.tag = params.tag;
  }
  if (params.city && omit !== "city") {
    clauses.push(`${CITY_VISIBLE} AND l.city = @filterCity`);
    binds.filterCity = params.city;
  }
  if (params.condition && omit !== "condition") {
    clauses.push("l.condition = @filterCondition");
    binds.filterCondition = params.condition;
  }
  if (useRadius) {
    clauses.push(`(${distance.expression}) IS NOT NULL AND (${distance.expression}) <= @radius`);
    binds.radius = radius;
    binds.fromCity = distance.fromCity;
    binds.userId = viewer;
  }
  if (tokens.length > 0) {
    clauses.push(
      "l.rowid IN (SELECT rowid FROM listings_fts WHERE listings_fts MATCH @match)",
    );
    binds.match = ftsQuery(tokens);
  }

  const from = `FROM listings l
    JOIN books b ON b.id = l.book_id
    JOIN users u ON u.id = l.owner_id
    ${useRadius ? distance.join : ""}`;
  return { from, where: `WHERE ${clauses.join(" AND ")}`, binds };
}

function values(
  dimension: Dimension,
  userId: string | null,
  params: CatalogParams,
): FacetValue[] {
  const { from, where, binds } = baseQuery(userId, params, dimension);
  const db = getDb();
  if (dimension === "tag") {
    return db
      .prepare(
        `SELECT lt.tag AS value, COUNT(DISTINCT l.id) AS count
           ${from}
           JOIN listing_tags lt ON lt.listing_id = l.id
           ${where}
          GROUP BY lt.tag
          HAVING count > 0
          ORDER BY count DESC, value ASC
          LIMIT 24`,
      )
      .all(binds) as FacetValue[];
  }
  const column =
    dimension === "category"
      ? "b.category"
      : dimension === "language"
        ? "b.language"
        : dimension === "city"
          ? "CASE WHEN u.city_precision = 'hidden' THEN '' ELSE l.city END"
          : "l.condition";
  return db
    .prepare(
      `SELECT ${column} AS value, COUNT(DISTINCT l.id) AS count
         ${from}
         ${where}
        GROUP BY ${column}
        HAVING count > 0 AND value <> ''
        ORDER BY count DESC, value ASC
        LIMIT 24`,
    )
    .all(binds) as FacetValue[];
}

export function catalogFacets(
  userId: string | null,
  params: CatalogParams,
): CatalogFacets {
  // Las cinco dimensiones comparten una transacción de lectura: no se mezclan
  // contadores de momentos distintos si el catálogo cambia a mitad del cálculo.
  // Es `deferred` a propósito: `transaction()` abre en modo inmediato (escritura)
  // porque el resto de llamadas escriben, pero estas facetas solo leen y no
  // deben bloquear a otros procesos.
  const read = getDb().transaction(() => ({
    category: values("category", userId, params),
    language: values("language", userId, params),
    tag: values("tag", userId, params),
    city: values("city", userId, params),
    condition: values("condition", userId, params),
  }));
  return read.deferred();
}
