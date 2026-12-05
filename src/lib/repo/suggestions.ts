import { getDb } from "../db";
import { tagsForCategory } from "../domain";
import { normalizeText } from "../text";

export type DuplicateCandidate = {
  id: string;
  title: string;
  author: string;
  isbn: string | null;
  score: number;
  confidence: "alta" | "media" | "baja";
  sameWork: boolean;
  reasons: string[];
};

/**
 * Detección determinista de duplicados.
 *
 * No usa ningún modelo externo: compara claves normalizadas de título y
 * autoría. Sirve para revisar el catálogo sin enviar datos a terceros. Las
 * sugerencias nunca se aplican solas.
 */
export function duplicateCandidates(bookId: string, limit = 10): DuplicateCandidate[] {
  const db = getDb();
  const book = db
    .prepare("SELECT id, title, author, isbn, title_key, work_id FROM books WHERE id = ?")
    .get(bookId) as
    | { id: string; title: string; author: string; isbn: string | null; title_key: string; work_id: string | null }
    | undefined;
  if (!book) return [];

  const authorKey = normalizeText(book.author);
  const rows = db
    .prepare(
      `SELECT id, title, author, isbn, title_key, work_id
         FROM books
        WHERE id <> ?
          AND (
            title_key = ?
            OR lower(trim(author)) = lower(trim(?))
            OR (isbn IS NOT NULL AND isbn = ?)
          )
        LIMIT 50`,
    )
    .all(book.id, book.title_key, book.author, book.isbn ?? "") as {
    id: string;
    title: string;
    author: string;
    isbn: string | null;
    title_key: string;
    work_id: string | null;
  }[];

  return rows
    .map((row) => {
      const reasons: string[] = [];
      let score = 0;
      if (row.title_key === book.title_key) {
        reasons.push("mismo título normalizado");
        score += 50;
      }
      const rowAuthor = normalizeText(row.author);
      if (rowAuthor === authorKey) {
        reasons.push("misma autoría normalizada");
        score += 30;
      }
      if (row.isbn && book.isbn && row.isbn === book.isbn) {
        reasons.push("mismo ISBN");
        score += 40;
      }
      const titleTokens = new Set(book.title_key.split(" ").filter(Boolean));
      const otherTokens = new Set(row.title_key.split(" ").filter(Boolean));
      const shared = [...titleTokens].filter((token) => otherTokens.has(token)).length;
      if (shared > 0) {
        score += Math.min(20, shared * 4);
        reasons.push(`${shared} palabra(s) de título en común`);
      }
      const titleUnion = new Set([...titleTokens, ...otherTokens]).size;
      if (titleUnion > 0 && shared / titleUnion >= 0.6 && row.title_key !== book.title_key) {
        score += 10;
        reasons.push("título muy parecido");
      }
      const authorTokens = new Set(authorKey.split(" ").filter(Boolean));
      const otherAuthorTokens = new Set(rowAuthor.split(" ").filter(Boolean));
      const sharedAuthor = [...authorTokens].filter((token) => otherAuthorTokens.has(token)).length;
      if (sharedAuthor > 0 && rowAuthor !== authorKey) {
        score += Math.min(10, sharedAuthor * 4);
        reasons.push(`${sharedAuthor} palabra(s) de autoría en común`);
      }
      const sameWork = Boolean(book.work_id && row.work_id === book.work_id);
      if (sameWork) reasons.push("misma obra, edición distinta");
      return {
        ...row,
        score,
        confidence: (score >= 70 ? "alta" : score >= 45 ? "media" : "baja") as DuplicateCandidate["confidence"],
        sameWork,
        reasons,
      };
    })
    .filter((candidate) => candidate.score >= 30)
    .sort((a, b) => b.score - a.score || a.title.localeCompare(b.title, "de"))
    .slice(0, limit);
}

/**
 * Sugerencias de etiquetas para una obra.
 *
 * Combina las etiquetas del género con las que ya usan otras obras de la misma
 * categoría. Es determinista y no envía nada fuera. La administración decide
 * si las aplica.
 */
export function suggestTags(bookId: string, limit = 3): string[] {
  const db = getDb();
  const book = db
    .prepare("SELECT id, category FROM books WHERE id = ?")
    .get(bookId) as { id: string; category: string } | undefined;
  if (!book) return [];

  const current = new Set(
    (db
      .prepare(
        `SELECT DISTINCT lt.tag FROM listing_tags lt
           JOIN listings l ON l.id = lt.listing_id
          WHERE l.book_id = ?`,
      )
      .all(bookId) as { tag: string }[]).map((row) => row.tag),
  );

  const frequent = db
    .prepare(
      `SELECT lt.tag, COUNT(*) AS n
         FROM listing_tags lt
         JOIN listings l ON l.id = lt.listing_id
         JOIN books b ON b.id = l.book_id
        WHERE b.category = ? AND b.id <> ?
        GROUP BY lt.tag
        ORDER BY n DESC, lt.tag ASC
        LIMIT 8`,
    )
    .all(book.category, bookId) as { tag: string; n: number }[];

  const ordered = [
    ...frequent.map((row) => row.tag),
    ...tagsForCategory(book.category),
  ];
  const result: string[] = [];
  for (const tag of ordered) {
    if (current.has(tag) || result.includes(tag)) continue;
    result.push(tag);
    if (result.length >= limit) break;
  }
  return result;
}
