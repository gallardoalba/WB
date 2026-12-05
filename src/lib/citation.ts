/**
 * Exportación de citas en formatos que entienden los gestores bibliográficos.
 *
 * Es deliberadamente pequeño: RIS, BibTeX y CSL-JSON cubren Zotero, Mendeley,
 * JabRef y la mayoría de gestores. No se intenta generar MARC ni citas
 * formateadas según un estilo concreto; para eso están los CSL.
 */
import { cleanWhitespace } from "./text";

export const CITATION_FORMATS = ["ris", "bibtex", "csl-json"] as const;
export type CitationFormat = (typeof CITATION_FORMATS)[number];

export type CitationRecord = {
  title: string;
  authors: string[];
  publisher?: string | null;
  year?: string | null;
  isbn?: string | null;
  url: string;
  language?: string | null;
  accessed?: string;
};

export function citationRecord(input: {
  title: string;
  author: string;
  authors?: string[];
  publisher?: string | null;
  year?: string | null;
  isbn?: string | null;
  url: string;
  language?: string | null;
  accessed?: string;
}): CitationRecord {
  const authors = (input.authors?.length ? input.authors : [input.author])
    .map(cleanWhitespace)
    .filter(Boolean);
  return {
    title: cleanWhitespace(input.title),
    authors: authors.length > 0 ? authors : [cleanWhitespace(input.author)],
    publisher: input.publisher ? cleanWhitespace(input.publisher) : null,
    year: input.year ? cleanWhitespace(input.year) : null,
    isbn: input.isbn ? cleanWhitespace(input.isbn) : null,
    url: input.url,
    language: input.language ?? null,
    accessed: input.accessed,
  };
}

function risLine(tag: string, value: string | null | undefined): string {
  return value ? `${tag}  - ${value.replace(/\r?\n/g, " ")}` : "";
}

function cslName(name: string): { literal: string } | { family: string; given: string } {
  // Instituciones y colectivos no tienen apellido/nombre: CSL los representa
  // como `literal`. Para personas, separar familia y nombre mejora la
  // importación en Zotero y otros gestores.
  if (
    /\b(Bibliothek|Biblioteca|Instituto|Institut|Universidad|Universität|University|Nacional|National|Verlag|GmbH|Inc\.?|Society|Association|National|Library|Museum|Archiv|Akademie|Stiftung)\b/i.test(
      name,
    )
  ) {
    return { literal: name };
  }
  const parts = name.split(/\s+/).filter(Boolean);
  if (parts.length < 2) return { literal: name };
  return { family: parts.at(-1)!, given: parts.slice(0, -1).join(" ") };
}

export function toRis(record: CitationRecord): string {
  const lines = [
    "TY  - BOOK",
    risLine("TI", record.title),
    ...record.authors.map((author) => risLine("AU", author)),
    risLine("PB", record.publisher),
    risLine("PY", record.year),
    risLine("SN", record.isbn),
    risLine("LA", record.language),
    risLine("UR", record.url),
    ...(record.accessed ? [risLine("Y2", record.accessed)] : []),
    "ER  -",
  ];
  return `${lines.filter(Boolean).join("\n")}\n`;
}

function bibtexKey(record: CitationRecord): string {
  const first = record.authors[0] ?? "anon";
  const surname = first.split(/\s+/).filter(Boolean).at(-1) ?? "anon";
  const year = record.year?.replace(/[^0-9]/g, "") || "s.f.";
  const word = record.title
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .split(/\s+/)
    .find((token) => /^[A-Za-z]{3,}$/.test(token))
    ?.toLowerCase();
  return `${surname}${year}${word ?? ""}`.replace(/[^A-Za-z0-9]/g, "") || "wanderbibliothek";
}

function bibtexEscape(value: string): string {
  // Las llaves de BibTeX protegen mayúsculas y estructura: no se tiran. Se
  // recorren los caracteres especiales en una sola pasada para no depender de
  // sustituciones encadenadas que CodeQL no puede demostrar seguras.
  return value
    .replace(/[\\&%$#_~^]/g, (char) => {
      if (char === "\\") return "\\textbackslash{}";
      if (char === "~") return "\\textasciitilde{}";
      if (char === "^") return "\\textasciicircum{}";
      return `\\${char}`;
    })
    .replace(/\s+/g, " ")
    .trim();
}

export function toBibtex(record: CitationRecord): string {
  const fields: [string, string][] = [
    ["title", `{${bibtexEscape(record.title)}}`],
    ["author", `{${record.authors.map(bibtexEscape).join(" and ")}}`],
  ];
  if (record.publisher) fields.push(["publisher", `{${bibtexEscape(record.publisher)}}`]);
  if (record.year) fields.push(["year", `{${bibtexEscape(record.year)}}`]);
  if (record.isbn) fields.push(["isbn", `{${bibtexEscape(record.isbn)}}`]);
  if (record.language) fields.push(["language", `{${bibtexEscape(record.language)}}`]);
  fields.push(["url", `{${bibtexEscape(record.url)}}`]);
  const body = fields.map(([key, value]) => `  ${key} = ${value}`).join(",\n");
  return `@book{${bibtexKey(record)},\n${body}\n}\n`;
}

/**
 * Fecha CSL: `date-parts` solo si es una fecha ISO reconocible; si no, se
 * conserva el texto original en `literal` (por ejemplo «s. f.» o «2012?»).
 */
function cslDate(value: string): { "date-parts": number[][] } | { literal: string } {
  const match = /^(\d{4})(?:-(\d{2})(?:-(\d{2}))?)?$/.exec(value);
  if (!match) return { literal: value };
  return {
    "date-parts": [[Number(match[1]), ...(match[2] ? [Number(match[2])] : []), ...(match[3] ? [Number(match[3])] : [])]],
  };
}

export function toCslJson(record: CitationRecord): string {
  const issued = record.year ? cslDate(record.year) : undefined;
  return `${JSON.stringify(
    {
      type: "book",
      title: record.title,
      author: record.authors.map(cslName),
      ...(record.publisher ? { publisher: record.publisher } : {}),
      ...(issued ? { issued } : {}),
      ...(record.isbn ? { ISBN: record.isbn } : {}),
      ...(record.language ? { language: record.language } : {}),
      URL: record.url,
      ...(record.accessed ? { accessed: cslDate(record.accessed) } : {}),
    },
    null,
    2,
  )}\n`;
}

export function formatCitation(record: CitationRecord, format: CitationFormat): string {
  if (format === "ris") return toRis(record);
  if (format === "bibtex") return toBibtex(record);
  return toCslJson(record);
}

export function citationContentType(format: CitationFormat): string {
  if (format === "bibtex") return "application/x-bibtex; charset=utf-8";
  if (format === "csl-json") return "application/vnd.citationstyles.csl+json; charset=utf-8";
  return "application/x-research-info-systems; charset=utf-8";
}

export function citationExtension(format: CitationFormat): string {
  if (format === "bibtex") return "bib";
  if (format === "csl-json") return "json";
  return "ris";
}
