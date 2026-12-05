/**
 * Sugerencias para una búsqueda sin resultados.
 *
 * Solo consulta los datos del catálogo: etiquetas de obras que coinciden con
 * alguna palabra, obras parecidas y filtros que se pueden ampliar. Sin modelos,
 * sin red y sin datos personales.
 */
import { getDb } from "./db";
import { TAGS } from "./domain";
import type { CatalogParams } from "./validation";
import { normalizeText } from "./text";
import { BLOCK_FILTER, OWNER_ACTIVE, VISIBILITY } from "./repo/shared";

export type SearchSuggestions = {
  tags: string[];
  works: { id: string; title: string; author: string }[];
  broaden: Array<"city" | "condition" | "tag" | "language" | "radius">;
};

function orQuery(query: string): string {
  const tokens = normalizeText(query).split(" ").filter(Boolean);
  return tokens.map((token) => `"${token.replace(/"/g, "")}"*`).join(" OR ");
}

export function suggestionsForMiss(
  params: CatalogParams,
  viewerId: string | null = null,
): SearchSuggestions {
  const query = orQuery(params.q);
  const broaden: SearchSuggestions["broaden"] = [];
  if (params.city) broaden.push("city");
  if (params.condition) broaden.push("condition");
  if (params.tag) broaden.push("tag");
  if (params.language && params.language !== "Todos") broaden.push("language");
  if (params.radius > 0) broaden.push("radius");

  if (!query) return { tags: [], works: [], broaden };

  const db = getDb();
  const tagRows = db
    .prepare(
      `SELECT lt.tag AS tag, COUNT(DISTINCT l.id) AS n
         FROM listing_tags lt
         JOIN listings l ON l.id = lt.listing_id
        WHERE l.rowid IN (SELECT rowid FROM listings_fts WHERE listings_fts MATCH @match)
          AND l.status = 'available'
          AND ${OWNER_ACTIVE}
          AND ${VISIBILITY}
          AND ${BLOCK_FILTER}
        GROUP BY lt.tag
        ORDER BY n DESC, lt.tag ASC
        LIMIT 8`,
    )
    .all({ match: query, userId: viewerId ?? "" }) as { tag: string; n: number }[];
  const tags = tagRows
    .map((row) => row.tag)
    .filter((tag) => (TAGS as readonly string[]).includes(tag))
    .slice(0, 5);

  const works = db
    .prepare(
      `SELECT b.id, b.title, b.author, COUNT(DISTINCT l.id) AS copies
         FROM listings l
         JOIN books b ON b.id = l.book_id
        WHERE l.rowid IN (SELECT rowid FROM listings_fts WHERE listings_fts MATCH @match)
          AND l.status = 'available'
          AND ${OWNER_ACTIVE}
          AND ${VISIBILITY}
          AND ${BLOCK_FILTER}
        GROUP BY b.id
        ORDER BY copies DESC, b.title COLLATE NOCASE ASC
        LIMIT 5`,
    )
    .all({ match: query, userId: viewerId ?? "" }) as {
    id: string;
    title: string;
    author: string;
    copies: number;
  }[];

  return { tags, works: works.map(({ id, title, author }) => ({ id, title, author })), broaden };
}
