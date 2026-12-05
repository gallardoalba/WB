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
  const explicitUrl = cleanWhitespace(input.url ?? "");
  const normalizedUrl = explicitUrl ? normalizeIdentifier("url", explicitUrl) : null;
  if (explicitUrl && !normalizedUrl) {
    throw new ApiError(422, "La URL del identificador no es válida.");
  }
  const url = normalizedUrl || identifierUrl(input.scheme, value);

  return db.transaction(() => {
    const existing = db
      .prepare(
        `SELECT id, book_id, scheme, value, url, source, created_at
           FROM book_identifiers
          WHERE book_id = ? AND scheme = ? AND value = ?`,
      )
      .get(bookId, input.scheme, value) as (IdentifierRow & { book_id: string }) | undefined;
    if (existing) return mapIdentifier(existing);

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
  }).immediate();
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

function authorityId(
  scheme: "wikidata" | "gnd" | "orcid" | "isni",
  raw: string | null | undefined,
): string | null {
  const value = cleanWhitespace(raw ?? "");
  if (!value) return null;
  const normalized = normalizeIdentifier(scheme, value);
  if (!normalized) {
    throw new ApiError(422, `El identificador ${scheme} no tiene un formato válido.`);
  }
  return normalized;
}

export function findOrCreateEntity(input: EntityInput): string {
  const db = getDb();
  const name = cleanWhitespace(input.name);
  if (!name) throw new ApiError(422, "El nombre de la entidad no puede estar vacío.");
  const wikidata = authorityId("wikidata", input.wikidataId);
  const gnd = authorityId("gnd", input.gndId);
  const orcid = authorityId("orcid", input.orcid);
  const isni = authorityId("isni", input.isni);

  // Búsqueda e inserción en la misma transacción: dos peticiones simultáneas
  // con la misma autoridad no deben crear dos entidades.
  return db.transaction(() => {
    const authorityIds = new Set<string>();
    const lookups: Array<["wikidata_id" | "gnd_id" | "orcid" | "isni", string | null]> = [
      ["wikidata_id", wikidata],
      ["gnd_id", gnd],
      ["orcid", orcid],
      ["isni", isni],
    ];
    for (const [column, value] of lookups) {
      if (!value) continue;
      // El nombre de columna viene de esta lista fija, nunca de la entrada.
      const rows = db
        .prepare(`SELECT id FROM entities WHERE ${column} = ? LIMIT 2`)
        .all(value) as { id: string }[];
      for (const row of rows) authorityIds.add(row.id);
    }
    if (authorityIds.size > 1) {
      throw new ApiError(
        409,
        "Los identificadores de autoridad apuntan a entidades distintas; hace falta revisión humana.",
      );
    }
    if (authorityIds.size === 1) {
      const id = [...authorityIds][0]!;
      const row = db
        .prepare(
          "SELECT wikidata_id, gnd_id, orcid, isni FROM entities WHERE id = ?",
        )
        .get(id) as {
        wikidata_id: string | null;
        gnd_id: string | null;
        orcid: string | null;
        isni: string | null;
      };
      const stored: Record<string, string | null> = {
        wikidata_id: row.wikidata_id,
        gnd_id: row.gnd_id,
        orcid: row.orcid,
        isni: row.isni,
      };
      const updates: Array<[string, string]> = [];
      for (const [column, value] of lookups) {
        if (!value) continue;
        if (stored[column] && stored[column] !== value) {
          throw new ApiError(
            409,
            "La entidad ya tiene otra autoridad para ese esquema; hace falta revisión humana.",
          );
        }
        if (!stored[column]) updates.push([column, value]);
      }
      if (updates.length > 0) {
        // Los nombres de columna vienen de la lista fija de arriba.
        db.prepare(
          `UPDATE entities SET ${updates.map(([column]) => `${column} = ?`).join(", ")} WHERE id = ?`,
        ).run(...updates.map(([, value]) => value), id);
      }
      return id;
    }

    // No se fusiona por nombre: dos personas distintas pueden llamarse igual.
    // La revisión humana decidirá si son la misma entidad.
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
      wikidata,
      gnd,
      orcid,
      isni,
      nowIso(),
    );
    return id;
  }).immediate();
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
