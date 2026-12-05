import { getDb } from "../db";
import { normalizeText } from "../text";

export type DuplicateCandidate = {
  id: string;
  title: string;
  author: string;
  isbn: string | null;
  score: number;
  reasons: string[];
};

/**
 * Detección determinista de duplicados.
 *
 * No usa ningún modelo externo: compara claves normalizadas de título y
 * autoría. Es el «piloto» seguro de IA del plan: sirve para revisar el catálogo
 * sin enviar datos a terceros. Las sugerencias nunca se aplican solas.
 */
export function duplicateCandidates(bookId: string, limit = 10): DuplicateCandidate[] {
  const db = getDb();
  const book = db
    .prepare("SELECT id, title, author, isbn, title_key FROM books WHERE id = ?")
    .get(bookId) as
    | { id: string; title: string; author: string; isbn: string | null; title_key: string }
    | undefined;
  if (!book) return [];

  const authorKey = normalizeText(book.author);
  const rows = db
    .prepare(
      `SELECT id, title, author, isbn, title_key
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
  }[];

  return rows
    .map((row) => {
      const reasons: string[] = [];
      let score = 0;
      if (row.title_key === book.title_key) {
        reasons.push("mismo título normalizado");
        score += 50;
      }
      if (normalizeText(row.author) === authorKey) {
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
      return { ...row, score, reasons };
    })
    .filter((candidate) => candidate.score >= 30)
    .sort((a, b) => b.score - a.score || a.title.localeCompare(b.title, "de"))
    .slice(0, limit);
}
