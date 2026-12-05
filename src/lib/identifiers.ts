/**
 * Identificadores persistentes de obras y personas.
 *
 * El catálogo acepta ISBN y datos de Open Library/DNB, pero para enlazar con
 * Wikidata, GND, ORCID o ISNI hace falta normalizar y validar cada esquema.
 * Este módulo es puro: no toca la base y se puede probar sin SQLite.
 */
import { isValidIsbn, normalizeIsbn } from "./text";

export const IDENTIFIER_SCHEMES = [
  "isbn",
  "wikidata",
  "gnd",
  "orcid",
  "isni",
  "oclc",
  "doi",
  "url",
] as const;

export type IdentifierScheme = (typeof IDENTIFIER_SCHEMES)[number];

export type IdentifierInput = {
  scheme: IdentifierScheme;
  value: string;
  url?: string | null;
  source?: string | null;
};

function compact(value: string): string {
  return value.trim().replace(/\s+/g, " ");
}

function digits(value: string): string {
  return value.replace(/[^0-9Xx]/g, "").toUpperCase();
}

/** Valor canónico de un identificador, o `null` si no es válido. */
export function normalizeIdentifier(scheme: IdentifierScheme, raw: string): string | null {
  const value = compact(raw);
  if (!value) return null;

  if (scheme === "isbn") {
    const isbn = normalizeIsbn(value);
    return isbn && isValidIsbn(isbn) ? isbn : null;
  }

  if (scheme === "wikidata") {
    const match = /(?:Q|q)\s*([0-9]+)/.exec(value) ?? /\/(?:wiki|entity)\/(Q[0-9]+)/i.exec(value);
    if (match) {
      const raw = match[1]!.toUpperCase();
      const qid = raw.startsWith("Q") ? raw : `Q${raw}`;
      return /^Q[0-9]+$/.test(qid) ? qid : null;
    }
    return null;
  }

  if (scheme === "gnd") {
    const match = /(?:gnd[:/\s]*)?([0-9]{3,})/i.exec(value);
    return match ? match[1]! : null;
  }

  if (scheme === "orcid") {
    const normalized = digits(value);
    return /^[0-9]{4}[0-9]{4}[0-9]{4}[0-9]{3}[0-9X]$/.test(normalized)
      ? `${normalized.slice(0, 4)}-${normalized.slice(4, 8)}-${normalized.slice(8, 12)}-${normalized.slice(12)}`
      : null;
  }

  if (scheme === "isni") {
    const normalized = digits(value);
    return /^[0-9]{15}[0-9X]$/.test(normalized) ? normalized : null;
  }

  if (scheme === "oclc") {
    const normalized = digits(value);
    return /^[0-9]+$/.test(normalized) ? normalized : null;
  }

  if (scheme === "doi") {
    const normalized = value
      .replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, "")
      .replace(/^doi:\s*/i, "")
      .trim()
      .toLowerCase();
    return /^10\.[0-9]{4,9}\/\S+$/.test(normalized) ? normalized : null;
  }

  if (scheme === "url") {
    try {
      const url = new URL(value);
      return url.protocol === "http:" || url.protocol === "https:" ? url.href : null;
    } catch {
      return null;
    }
  }

  return null;
}

/** URL pública canónica del identificador, si existe. */
export function identifierUrl(scheme: IdentifierScheme, value: string): string | null {
  if (scheme === "wikidata") return `https://www.wikidata.org/wiki/${value}`;
  if (scheme === "gnd") return `https://d-nb.info/gnd/${value}`;
  if (scheme === "orcid") return `https://orcid.org/${value}`;
  if (scheme === "isni") return `https://isni.org/isni/${value}`;
  if (scheme === "oclc") return `https://search.worldcat.org/oclc/${value}`;
  if (scheme === "doi") return `https://doi.org/${value}`;
  if (scheme === "isbn") return `https://openlibrary.org/isbn/${value}`;
  if (scheme === "url") return value;
  return null;
}

/** Identificador legible para mostrar en la ficha. */
export function identifierLabel(scheme: IdentifierScheme): string {
  const labels: Record<IdentifierScheme, string> = {
    isbn: "ISBN",
    wikidata: "Wikidata",
    gnd: "GND",
    orcid: "ORCID",
    isni: "ISNI",
    oclc: "OCLC",
    doi: "DOI",
    url: "Web",
  };
  return labels[scheme];
}
