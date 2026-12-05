/**
 * Registro agregado de búsquedas sin resultados.
 *
 * No guarda quién busca ni desde dónde: solo el texto normalizado, el día y un
 * contador. Sirve para detectar huecos del catálogo y alimentar las
 * sugerencias. La retención se poda desde el mantenimiento.
 */
import { createHash } from "node:crypto";

import { getDb } from "./db";
import { normalizeText } from "./text";

export function logSearchMiss(query: string, maxLength = 120): void {
  const text = cleanQuery(query, maxLength);
  if (!text) return;
  const key = createHash("sha256").update(text).digest("hex").slice(0, 24);
  getDb()
    .prepare(
      `INSERT INTO search_misses (day, query_key, query_text, hits, first_seen_at, last_seen_at)
       VALUES (strftime('%Y-%m-%d','now'), ?, ?, 1,
               strftime('%Y-%m-%dT%H:%M:%fZ','now'),
               strftime('%Y-%m-%dT%H:%M:%fZ','now'))
       ON CONFLICT(day, query_key) DO UPDATE SET
         hits = hits + 1,
         last_seen_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')`,
    )
    .run(key, text);
}

function cleanQuery(query: string, maxLength: number): string {
  const normalized = normalizeText(query);
  return Array.from(normalized).slice(0, maxLength).join("").trim();
}

export function purgeSearchMisses(days = 180): number {
  return getDb()
    .prepare("DELETE FROM search_misses WHERE day < strftime('%Y-%m-%d','now', ?)")
    .run(`-${days} days`).changes;
}

export type SearchMiss = { day: string; query: string; hits: number };
export function topSearchMisses(limit = 20): SearchMiss[] {
  return getDb()
    .prepare(
      `SELECT MIN(day) AS day, query_text AS query, SUM(hits) AS hits
         FROM search_misses
        GROUP BY query_text
        ORDER BY hits DESC, query ASC
        LIMIT ?`,
    )
    .all(limit) as SearchMiss[];
}
