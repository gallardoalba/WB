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

/** Dígito de control ISO 7064 MOD 11-2 que usan ORCID e ISNI. */
function validIso7064(value: string): boolean {
  let total = 0;
  for (const char of value.slice(0, -1)) {
    total = (total + Number(char)) * 2;
  }
  const check = (12 - (total % 11)) % 11;
  return value.at(-1) === (check === 10 ? "X" : String(check));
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
    const match =
      /^(?:Q|q)\s*([0-9]+)$/.exec(value) ??
      /^https?:\/\/(?:www\.)?wikidata\.org\/(?:wiki|entity)\/(Q[0-9]+)\/?$/i.exec(value);
    if (!match) return null;
    const number = Number(match[1]!.replace(/^Q/i, ""));
    return Number.isSafeInteger(number) && number > 0 ? `Q${number}` : null;
  }

  if (scheme === "gnd") {
    // La GND usa 9 o 10 caracteres que empiezan por 1 y terminan en 0-9/X.
    // No imponemos un checksum que no está documentado de forma uniforme para
    // todos los rangos históricos.
    const match =
      /^(?:GND[:\s-]*)?([1][0-9]{7,8}[0-9X])$/i.exec(value) ??
      /^https?:\/\/d-nb\.info\/gnd\/([1][0-9]{7,8}[0-9X])\/?$/i.exec(value);
    return match ? match[1]!.toUpperCase() : null;
  }

  if (scheme === "orcid") {
    const match =
      /^(?:https?:\/\/orcid\.org\/)?(?:ORCID[:/\s]*)?([0-9]{4}[- ]?[0-9]{4}[- ]?[0-9]{4}[- ]?[0-9]{3}[0-9X])$/i.exec(
        value,
      );
    if (!match) return null;
    const normalized = digits(match[1]!);
    return validIso7064(normalized)
      ? `${normalized.slice(0, 4)}-${normalized.slice(4, 8)}-${normalized.slice(8, 12)}-${normalized.slice(12)}`
      : null;
  }

  if (scheme === "isni") {
    const match =
      /^(?:https?:\/\/isni\.org\/isni\/)?([0-9]{4}[- ]?[0-9]{4}[- ]?[0-9]{4}[- ]?[0-9]{3}[0-9X])$/i.exec(
        value,
      );
    if (!match) return null;
    const normalized = digits(match[1]!);
    return validIso7064(normalized) ? normalized : null;
  }

  if (scheme === "oclc") {
    const match = /^(?:https?:\/\/search\.worldcat\.org\/oclc\/|OCLC[:\s]*)?([0-9]+)$/i.exec(
      value,
    );
    return match ? match[1]! : null;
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
