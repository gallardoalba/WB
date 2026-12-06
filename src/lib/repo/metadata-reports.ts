import { randomUUID } from "node:crypto";

import { getDb } from "../db";
import { ApiError } from "../errors";
import { notify } from "./notifications";
import { writeAudit } from "./moderation";
import { nowIso } from "./shared";

export type MetadataReport = {
  id: string;
  bookId: string;
  reporterId: string | null;
  reason: string;
  details: string;
  status: string;
  createdAt: string;
  resolvedAt: string | null;
};

type RawRow = {
  id: string;
  book_id: string;
  reporter_id: string | null;
  reason: string;
  details: string;
  status: string;
  created_at: string;
  resolved_at: string | null;
};

function map(row: RawRow): MetadataReport {
  return {
    id: row.id,
    bookId: row.book_id,
    reporterId: row.reporter_id,
    reason: row.reason,
    details: row.details,
    status: row.status,
    createdAt: row.created_at,
    resolvedAt: row.resolved_at,
  };
}

export function createMetadataReport(input: {
  bookId: string;
  reporterId: string | null;
  reason: string;
  details?: string;
}): MetadataReport {
  const db = getDb();
  if (!db.prepare("SELECT 1 FROM books WHERE id = ?").get(input.bookId)) {
    throw new ApiError(404, "Esa obra no existe.");
  }
  const id = `mdr_${randomUUID()}`;
  const createdAt = nowIso();
  db.prepare(
    `INSERT INTO metadata_reports (id, book_id, reporter_id, reason, details, status, created_at)
     VALUES (?, ?, ?, ?, ?, 'open', ?)`,
  ).run(id, input.bookId, input.reporterId, input.reason, input.details ?? "", createdAt);
  return {
    id,
    bookId: input.bookId,
    reporterId: input.reporterId,
    reason: input.reason,
    details: input.details ?? "",
    status: "open",
    createdAt,
    resolvedAt: null,
  };
}

export function listMetadataReports(
  status: string | null = "open",
  limit = 100,
  offset = 0,
): MetadataReport[] {
  const rows = getDb()
    .prepare(
      `SELECT id, book_id, reporter_id, reason, details, status, created_at, resolved_at
         FROM metadata_reports
        ${status ? "WHERE status = ?" : ""}
        ORDER BY created_at ASC
        LIMIT ? OFFSET ?`,
    )
    .all(...(status ? [status, limit, offset] : [limit, offset])) as RawRow[];
  return rows.map(map);
}

export function countMetadataReports(status: string | null = "open"): number {
  const row = getDb()
    .prepare(
      `SELECT COUNT(*) AS n FROM metadata_reports ${status ? "WHERE status = ?" : ""}`,
    )
    .get(...(status ? [status] : [])) as { n: number };
  return row.n;
}

export function resolveMetadataReport(
  id: string,
  reviewerId: string,
  status: "resolved" | "dismissed",
): MetadataReport {
  const db = getDb();
  // La transición y la lectura de book/reporter son una sola operación: dos
  // administradores no pueden auditar ni avisar dos veces el mismo informe.
  const current = db
    .prepare(
      `UPDATE metadata_reports
          SET status = ?, resolved_at = ?, resolved_by = ?
        WHERE id = ? AND status = 'open'
        RETURNING book_id, reporter_id`,
    )
    .get(status, nowIso(), reviewerId, id) as
    | { book_id: string; reporter_id: string | null }
    | undefined;
  if (!current) throw new ApiError(404, "Ese informe no existe o ya está cerrado.");

  writeAudit(db, reviewerId, "resolve_metadata_report", "book", current.book_id, status);

  if (current.reporter_id) {
    const book = db.prepare("SELECT title FROM books WHERE id = ?").get(current.book_id) as
      | { title: string }
      | undefined;
    notify({
      userId: current.reporter_id,
      type: "moderation",
      title: "Tu informe de metadatos se ha revisado",
      body: book ? `«${book.title}»` : "",
      bookId: current.book_id,
    });
  }

  const row = db
    .prepare(
      `SELECT id, book_id, reporter_id, reason, details, status, created_at, resolved_at
         FROM metadata_reports WHERE id = ?`,
    )
    .get(id) as RawRow;
  return map(row);
}

export function metadataQualityReport(): {
  openReports: number;
  booksWithoutIsbn: number;
  booksWithoutIdentifiers: number;
  duplicateCandidates: number;
} {
  const db = getDb();
  const open = db
    .prepare("SELECT COUNT(*) AS n FROM metadata_reports WHERE status = 'open'")
    .get() as { n: number };
  const withoutIsbn = db
    .prepare("SELECT COUNT(*) AS n FROM books WHERE isbn IS NULL OR isbn = ''")
    .get() as { n: number };
  const withoutIdentifiers = db
    .prepare(
      `SELECT COUNT(*) AS n FROM books b
        WHERE NOT EXISTS (SELECT 1 FROM book_identifiers i WHERE i.book_id = b.id)`,
    )
    .get() as { n: number };
  const duplicates = db
    .prepare(
      `SELECT COUNT(*) AS n FROM (
         SELECT lower(trim(title)) AS t, lower(trim(author)) AS a, COUNT(*) AS c
           FROM books GROUP BY t, a HAVING c > 1
       )`,
    )
    .get() as { n: number };
  return {
    openReports: open.n,
    booksWithoutIsbn: withoutIsbn.n,
    booksWithoutIdentifiers: withoutIdentifiers.n,
    duplicateCandidates: duplicates.n,
  };
}
