import { randomUUID } from "node:crypto";

import { getDb } from "../db";
import type { CatalogParams } from "../validation";
import { catalogParamsSchema } from "../validation";
import { normalizeText } from "../text";
import {
  BLOCK_FILTER,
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
  createdAt: string;
};

type RawRow = {
  id: string;
  name: string;
  query_json: string;
  last_run_at: string | null;
  created_at: string;
};

const MAX_PER_USER = 20;

function mapRow(row: RawRow): SavedSearchRow {
  return {
    id: row.id,
    name: row.name,
    query: catalogParamsSchema.parse(JSON.parse(row.query_json)),
    queryJson: row.query_json,
    lastRunAt: row.last_run_at,
    createdAt: row.created_at,
  };
}

export function listSavedSearches(userId: string): SavedSearchRow[] {
  const rows = getDb()
    .prepare(
      `SELECT id, name, query_json, last_run_at, created_at
         FROM saved_searches WHERE user_id = ? ORDER BY created_at DESC`,
    )
    .all(userId) as RawRow[];
  return rows.map(mapRow);
}

export function createSavedSearch(
  userId: string,
  input: { name: string; query: CatalogParams },
): SavedSearchRow {
  const db = getDb();
  const count = db
    .prepare("SELECT COUNT(*) AS n FROM saved_searches WHERE user_id = ?")
    .get(userId) as { n: number };
  if (count.n >= MAX_PER_USER) {
    throw new Error(`Puedes guardar hasta ${MAX_PER_USER} búsquedas.`);
  }
  const id = `srch_${randomUUID()}`;
  const now = nowIso();
  const queryJson = JSON.stringify(input.query);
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
    createdAt: now,
  };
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
): boolean {
  const db = getDb();
  const tokens = normalizeText(params.q).split(" ").filter(Boolean);
  const distance = distanceParts(userId);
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
    clauses.push("l.city = @filterCity");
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
export function processSavedSearches(now = nowIso()): { checked: number; notified: number } {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT s.id, s.user_id, s.name, s.query_json, s.last_run_at, s.created_at,
              b.title, l.city, l.id AS listing_id, l.book_id
         FROM saved_searches s
         CROSS JOIN listings l
         JOIN books b ON b.id = l.book_id
        WHERE l.status = 'available'
          AND l.created_at > COALESCE(s.last_run_at, s.created_at)
        ORDER BY s.created_at ASC, l.created_at ASC
        LIMIT 500`,
    )
    .all() as {
    id: string;
    user_id: string;
    name: string;
    query_json: string;
    last_run_at: string | null;
    created_at: string;
    title: string;
    city: string;
    listing_id: string;
    book_id: string;
  }[];

  let notified = 0;
  const seen = new Set<string>();
  for (const row of rows) {
    const key = `${row.id}:${row.listing_id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    let params: CatalogParams;
    try {
      params = catalogParamsSchema.parse(JSON.parse(row.query_json));
    } catch {
      continue;
    }
    if (!matchesSavedSearch(row.listing_id, row.user_id, params)) continue;

    const already = db
      .prepare(
        `SELECT 1 FROM notifications
          WHERE user_id = ? AND type = 'want' AND listing_id = ?
          LIMIT 1`,
      )
      .get(row.user_id, row.listing_id);
    if (already) continue;

    notify({
      userId: row.user_id,
      type: "want",
      title: "Un libro que buscas ya está disponible",
      body: `«${row.title}» acaba de publicarse en ${row.city}.`,
      listingId: row.listing_id,
      bookId: row.book_id,
      link: `/libro/${row.listing_id}`,
    });
    notified += 1;
  }

  db.prepare("UPDATE saved_searches SET last_run_at = ? WHERE last_run_at IS NULL OR last_run_at < ?").run(
    now,
    now,
  );
  return { checked: rows.length, notified };
}
