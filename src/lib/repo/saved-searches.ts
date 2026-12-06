import { randomUUID } from "node:crypto";

import { getDb } from "../db";
import { ApiError } from "../errors";
import type { CatalogParams } from "../validation";
import { catalogParamsSchema } from "../validation";
import { normalizeText } from "../text";
import {
  BLOCK_FILTER,
  CITY_VISIBLE,
  distanceParts,
  ftsQuery,
  nowIso,
  OWNER_ACTIVE,
  VISIBILITY,
} from "./shared";
import { notify } from "./notifications";

export type SavedSearchRow = {
  id: string;
  name: string;
  query: CatalogParams;
  queryJson: string;
  lastRunAt: string | null;
  lastRunListingId: string | null;
  createdAt: string;
};

type RawRow = {
  id: string;
  name: string;
  query_json: string;
  last_run_at: string | null;
  last_run_listing_id: string | null;
  created_at: string;
};

const MAX_PER_USER = 20;

function mapRow(row: RawRow): SavedSearchRow | null {
  try {
    return {
      id: row.id,
      name: row.name,
      query: catalogParamsSchema.parse(JSON.parse(row.query_json)),
      queryJson: row.query_json,
      lastRunAt: row.last_run_at,
      lastRunListingId: row.last_run_listing_id,
      createdAt: row.created_at,
    };
  } catch {
    return null;
  }
}

export function listSavedSearches(userId: string): SavedSearchRow[] {
  const rows = getDb()
    .prepare(
      `SELECT id, name, query_json, last_run_at, last_run_listing_id, created_at
         FROM saved_searches WHERE user_id = ? ORDER BY created_at DESC`,
    )
    .all(userId) as RawRow[];
  return rows
    .map(mapRow)
    .filter((row): row is SavedSearchRow => row !== null);
}

export function createSavedSearch(
  userId: string,
  input: { name: string; query: CatalogParams },
): SavedSearchRow {
  const db = getDb();
  const id = `srch_${randomUUID()}`;
  const queryJson = JSON.stringify(input.query);

  // Conteo e inserción en la misma transacción de escritura: dos procesos que
  // guardan a la vez no pueden dejar la cuenta por encima del límite.
  return db.transaction(() => {
    const count = db
      .prepare("SELECT COUNT(*) AS n FROM saved_searches WHERE user_id = ?")
      .get(userId) as { n: number };
    if (count.n >= MAX_PER_USER) {
      throw new ApiError(422, `Puedes guardar hasta ${MAX_PER_USER} búsquedas.`);
    }
    const now = nowIso();
    db.prepare(
      `INSERT INTO saved_searches (id, user_id, name, query_json, last_run_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    ).run(id, userId, input.name, queryJson, now, now);
    return {
      id,
      name: input.name,
      query: input.query,
      queryJson,
      lastRunAt: now,
      lastRunListingId: null,
      createdAt: now,
    };
  }).immediate();
}

export function deleteSavedSearch(userId: string, id: string): boolean {
  return (
    getDb()
      .prepare("DELETE FROM saved_searches WHERE id = ? AND user_id = ?")
      .run(id, userId).changes > 0
  );
}

/**
 * ¿Este ejemplar cumple la búsqueda guardada?
 *
 * Se reutilizan las mismas condiciones que el catálogo: visibilidad, bloqueos,
 * categoría, idioma, etiqueta, radio y FTS. No se notifica un ejemplar que
 * quien guardó la búsqueda no podría ver.
 */
export function matchesSavedSearch(
  listingId: string,
  userId: string,
  params: CatalogParams,
  // Se puede pasar ya calculado: dentro del cron se reutiliza para todos los
  // candidatos de una misma búsqueda y se evita una consulta por ejemplar.
  distance = distanceParts(userId),
): boolean {
  const db = getDb();
  const tokens = normalizeText(params.q).split(" ").filter(Boolean);
  const radius = distance.expression !== "NULL" ? params.radius : 0;
  const binds: Record<string, unknown> = { listingId, userId };
  const clauses = [VISIBILITY, OWNER_ACTIVE, BLOCK_FILTER, "l.id = @listingId", "l.status = 'available'"];

  if (params.category && params.category !== "Todos") {
    clauses.push("b.category = @category");
    binds.category = params.category;
  }
  if (params.language && params.language !== "Todos") {
    clauses.push("b.language = @language");
    binds.language = params.language;
  }
  if (params.tag) {
    clauses.push(
      "EXISTS (SELECT 1 FROM listing_tags lt WHERE lt.listing_id = l.id AND lt.tag = @tag)",
    );
    binds.tag = params.tag;
  }
  if (params.city) {
    clauses.push(`${CITY_VISIBLE} AND l.city = @filterCity`);
    binds.filterCity = params.city;
  }
  if (params.condition) {
    clauses.push("l.condition = @filterCondition");
    binds.filterCondition = params.condition;
  }
  if (radius > 0) {
    clauses.push(`(${distance.expression}) IS NOT NULL AND (${distance.expression}) <= @radius`);
    binds.radius = radius;
    binds.fromCity = distance.fromCity;
  }
  if (tokens.length > 0) {
    clauses.push(
      "l.rowid IN (SELECT rowid FROM listings_fts WHERE listings_fts MATCH @match)",
    );
    binds.match = ftsQuery(tokens);
  }

  const row = db
    .prepare(
      `SELECT 1
         FROM listings l
         JOIN books b ON b.id = l.book_id
         JOIN users u ON u.id = l.owner_id
         ${radius > 0 ? distance.join : ""}
        WHERE ${clauses.join(" AND ")}
        LIMIT 1`,
    )
    .get(binds);
  return Boolean(row);
}

/**
 * Recorre las búsquedas guardadas y avisa de ejemplares nuevos.
 *
 * `last_run_at` se actualiza aunque no haya coincidencias para no repetir
 * ejemplares antiguos. El aviso reutiliza el tipo `want`, que ya está traducido
 * y tiene correo con tope.
 */
export function processSavedSearches(
  now = nowIso(),
  batchLimit = 100,
  options: { maxSearches?: number; timeBudgetMs?: number } = {},
): { checked: number; notified: number } {
  const db = getDb();
  const maxSearches = Math.max(1, Math.trunc(options.maxSearches ?? 500));
  const timeBudgetMs = Math.max(0, options.timeBudgetMs ?? 5_000);
  const startedAt = performance.now();
  // Las más atrasadas primero: así una cuenta con muchas búsquedas no deja
  // siempre a las mismas al final de la cola.
  const searches = db
    .prepare(
      `SELECT id, user_id, query_json, last_run_at, last_run_listing_id, created_at
         FROM saved_searches
        ORDER BY COALESCE(last_run_at, created_at) ASC, created_at ASC
        LIMIT ?`,
    )
    .all(maxSearches) as {
    id: string;
    user_id: string;
    query_json: string;
    last_run_at: string | null;
    last_run_listing_id: string | null;
    created_at: string;
  }[];

  let checked = 0;
  let notified = 0;

  for (const search of searches) {
    if (timeBudgetMs > 0 && performance.now() - startedAt >= timeBudgetMs) break;

    let params: CatalogParams;
    try {
      params = catalogParamsSchema.parse(JSON.parse(search.query_json));
    } catch {
      // Una fila corrupta no puede bloquear al resto de la cola.
      db.prepare(
        "UPDATE saved_searches SET last_run_at = ?, last_run_listing_id = NULL WHERE id = ?",
      ).run(now, search.id);
      continue;
    }

    // El cursor es (created_at, id): `created_at` solo no distingue varios
    // ejemplares publicados en el mismo milisegundo y podía saltarse el resto
    // del grupo. Si la fila viene de antes de la v83, `id` es NULL y se revisa
    // una vez ese milisegundo; los avisos ya enviados se deduplican después.
    const cursorAt = search.last_run_at ?? search.created_at;
    const cursorId = search.last_run_at ? (search.last_run_listing_id ?? "") : "";
    const candidates = db
      .prepare(
        `SELECT l.id AS listing_id, l.book_id, l.city, b.title, l.created_at
           FROM listings l
           JOIN books b ON b.id = l.book_id
          WHERE l.status = 'available'
            AND (l.created_at > ? OR (l.created_at = ? AND l.id > ?))
          ORDER BY l.created_at ASC, l.id ASC
          LIMIT ?`,
      )
      .all(cursorAt, cursorAt, cursorId, batchLimit) as {
      listing_id: string;
      book_id: string;
      city: string;
      title: string;
      created_at: string;
    }[];

    checked += candidates.length;
    let lastProcessed: (typeof candidates)[number] | null = null;
    let ranOutOfTime = false;
    // La distancia depende solo de quien guardó la búsqueda, no del candidato.
    const distance = distanceParts(search.user_id);
    for (const candidate of candidates) {
      if (timeBudgetMs > 0 && performance.now() - startedAt >= timeBudgetMs) {
        ranOutOfTime = true;
        break;
      }
      lastProcessed = candidate;
      if (!matchesSavedSearch(candidate.listing_id, search.user_id, params, distance)) continue;
      const already = db
        .prepare(
          `SELECT 1 FROM notifications
            WHERE user_id = ? AND type = 'want' AND listing_id = ?
            LIMIT 1`,
        )
        .get(search.user_id, candidate.listing_id);
      if (already) continue;

      try {
        notify({
          userId: search.user_id,
          type: "want",
          title: "Un libro que buscas ya está disponible",
          body: `«${candidate.title}» acaba de publicarse en ${candidate.city}.`,
          listingId: candidate.listing_id,
          bookId: candidate.book_id,
          link: `/libro/${candidate.listing_id}`,
        });
        notified += 1;
      } catch (error) {
        // Otra pasada del cron pudo insertar el mismo aviso entre la consulta
        // y el INSERT. El índice único lo impide; aquí se ignora esa carrera.
        const code = (error as { code?: string }).code;
        if (code !== "SQLITE_CONSTRAINT_UNIQUE" && code !== "SQLITE_CONSTRAINT") {
          throw error;
        }
      }
    }

    // Solo se avanza hasta el último ejemplar revisado. Si se agotó el tiempo,
    // `lastProcessed` puede quedar antes del final de la tanda: la siguiente
    // pasada continúa exactamente donde se quedó.
    if (lastProcessed) {
      db.prepare(
        "UPDATE saved_searches SET last_run_at = ?, last_run_listing_id = ? WHERE id = ?",
      ).run(lastProcessed.created_at, lastProcessed.listing_id, search.id);
    } else if (candidates.length === 0) {
      db.prepare(
        "UPDATE saved_searches SET last_run_at = ?, last_run_listing_id = NULL WHERE id = ?",
      ).run(now, search.id);
    }
    if (ranOutOfTime) break;
  }

  return { checked, notified };
}
