import { randomUUID } from "node:crypto";

import { getDb } from "../db";
import { ApiError } from "../errors";
import {
  identifierUrl,
  normalizeIdentifier,
  type IdentifierInput,
  type IdentifierScheme,
} from "../identifiers";
import { cleanWhitespace } from "../text";
import { nowIso } from "./shared";

export type BookIdentifier = {
  id: string;
  scheme: IdentifierScheme;
  value: string;
  url: string | null;
  source: string | null;
  createdAt: string;
};

export type BookContributor = {
  entityId: string;
  kind: string;
  name: string;
  role: string;
  position: number;
  wikidataId: string | null;
  gndId: string | null;
  orcid: string | null;
  isni: string | null;
};

type IdentifierRow = {
  id: string;
  scheme: IdentifierScheme;
  value: string;
  url: string | null;
  source: string | null;
  created_at: string;
};

export function listBookIdentifiers(bookId: string): BookIdentifier[] {
  const rows = getDb()
    .prepare(
      `SELECT id, scheme, value, url, source, created_at
         FROM book_identifiers
        WHERE book_id = ?
        ORDER BY scheme ASC, created_at ASC`,
    )
    .all(bookId) as IdentifierRow[];
  return rows.map((row) => ({
    id: row.id,
    scheme: row.scheme,
    value: row.value,
    url: row.url,
    source: row.source,
    createdAt: row.created_at,
  }));
}

export function addBookIdentifier(bookId: string, input: IdentifierInput): BookIdentifier {
  const db = getDb();
  if (!db.prepare("SELECT 1 FROM books WHERE id = ?").get(bookId)) {
    throw new ApiError(404, "Esa obra no existe.");
  }
  const value = normalizeIdentifier(input.scheme, input.value);
  if (!value) throw new ApiError(422, "El identificador no tiene un formato válido.");
  const url = cleanWhitespace(input.url ?? "") || identifierUrl(input.scheme, value);

  const existing = db
    .prepare(
      `SELECT id, book_id, scheme, value, url, source, created_at
         FROM book_identifiers WHERE scheme = ? AND value = ?`,
    )
    .get(input.scheme, value) as (IdentifierRow & { book_id: string }) | undefined;
  if (existing) {
    if (existing.book_id === bookId) return mapIdentifier(existing);
    throw new ApiError(409, "Ese identificador ya está asociado a otra obra.");
  }

  const id = `bid_${randomUUID()}`;
  const createdAt = nowIso();
  db.prepare(
    `INSERT INTO book_identifiers (id, book_id, scheme, value, url, source, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).run(id, bookId, input.scheme, value, url, input.source ?? null, createdAt);
  return {
    id,
    scheme: input.scheme,
    value,
    url,
    source: input.source ?? null,
    createdAt,
  };
}

export function removeBookIdentifier(id: string): boolean {
  return getDb().prepare("DELETE FROM book_identifiers WHERE id = ?").run(id).changes > 0;
}

function mapIdentifier(row: IdentifierRow): BookIdentifier {
  return {
    id: row.id,
    scheme: row.scheme,
    value: row.value,
    url: row.url,
    source: row.source,
    createdAt: row.created_at,
  };
}

export function listBookContributors(bookId: string): BookContributor[] {
  return getDb()
    .prepare(
      `SELECT e.id AS entity_id, e.kind, e.preferred_name AS name,
              c.role, c.position, e.wikidata_id, e.gnd_id, e.orcid, e.isni
         FROM book_contributors c
         JOIN entities e ON e.id = c.entity_id
        WHERE c.book_id = ?
        ORDER BY c.position ASC, c.role ASC, e.preferred_name ASC`,
    )
    .all(bookId)
    .map((row) => {
      const item = row as {
        entity_id: string;
        kind: string;
        name: string;
        role: string;
        position: number;
        wikidata_id: string | null;
        gnd_id: string | null;
        orcid: string | null;
        isni: string | null;
      };
      return {
        entityId: item.entity_id,
        kind: item.kind,
        name: item.name,
        role: item.role,
        position: item.position,
        wikidataId: item.wikidata_id,
        gndId: item.gnd_id,
        orcid: item.orcid,
        isni: item.isni,
      };
    });
}

export type EntityInput = {
  kind: "person" | "organisation" | "place" | "work";
  name: string;
  sortName?: string | null;
  wikidataId?: string | null;
  gndId?: string | null;
  orcid?: string | null;
  isni?: string | null;
};

export function findOrCreateEntity(input: EntityInput): string {
  const db = getDb();
  const name = cleanWhitespace(input.name);
  if (!name) throw new ApiError(422, "El nombre de la entidad no puede estar vacío.");

  const byAuthority = db
    .prepare(
      `SELECT id FROM entities
        WHERE (wikidata_id IS NOT NULL AND wikidata_id = @wikidata)
           OR (gnd_id IS NOT NULL AND gnd_id = @gnd)
           OR (orcid IS NOT NULL AND orcid = @orcid)
           OR (isni IS NOT NULL AND isni = @isni)
        LIMIT 1`,
    )
    .get({
      wikidata: input.wikidataId ?? null,
      gnd: input.gndId ?? null,
      orcid: input.orcid ?? null,
      isni: input.isni ?? null,
    }) as { id: string } | undefined;
  if (byAuthority) return byAuthority.id;

  const byName = db
    .prepare("SELECT id FROM entities WHERE kind = ? AND lower(preferred_name) = lower(?) LIMIT 1")
    .get(input.kind, name) as { id: string } | undefined;
  if (byName) return byName.id;

  const id = `ent_${randomUUID()}`;
  db.prepare(
    `INSERT INTO entities
       (id, kind, preferred_name, sort_name, wikidata_id, gnd_id, orcid, isni, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    input.kind,
    name,
    cleanWhitespace(input.sortName ?? "") || null,
    input.wikidataId ?? null,
    input.gndId ?? null,
    input.orcid ?? null,
    input.isni ?? null,
    nowIso(),
  );
  return id;
}

export function addBookContributor(
  bookId: string,
  entityId: string,
  role = "author",
  position = 0,
): void {
  getDb()
    .prepare(
      `INSERT INTO book_contributors (book_id, entity_id, role, position)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(book_id, entity_id, role) DO UPDATE SET position = excluded.position`,
    )
    .run(bookId, entityId, role, position);
}

export function removeBookContributor(bookId: string, entityId: string, role = "author"): boolean {
  return (
    getDb()
      .prepare("DELETE FROM book_contributors WHERE book_id = ? AND entity_id = ? AND role = ?")
      .run(bookId, entityId, role).changes > 0
  );
}
