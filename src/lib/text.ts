import { DEFAULT_LOCALE, localeTag, type Locale } from "./locale";

const TONES = ["sage", "ochre"] as const;

/**
 * Lowercases and strips diacritics so "Martínez" matches "martinez".
 *
 * Conserva letras y números de cualquier alfabeto (`\p{L}\p{N}`): limitar a
 * `[a-z0-9]` borraba por completo títulos en chino, árabe, cirílico o griego,
 * lo que fusionaba obras distintas y dejaba la búsqueda sin filtro.
 */
export function normalizeText(value: string): string {
  return value
    .normalize("NFD")
    // Quita cualquier marca diacrítica (no solo el rango latino 0300-036F):
    // también las que descompone NFD en árabe, griego u otros alfabetos.
    .replace(/\p{M}+/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

/** True when every token of the query appears in the haystack, ignoring case and accents. */
export function matchesQuery(haystack: string, query: string): boolean {
  const normalizedQuery = normalizeText(query);
  if (!normalizedQuery) return true;
  const normalizedHaystack = normalizeText(haystack);
  return normalizedQuery.split(" ").every((token) => normalizedHaystack.includes(token));
}

/**
 * Colapsa espacios y recorta los extremos.
 *
 * Los datos llegan normalizados al guardarse, pero las filas antiguas y los
 * catálogos externos pueden traer huecos dobles o finales. Lo que se pinta en
 * la tarjeta social y en el título del enlace no debe arrastrarlos.
 */
export function cleanWhitespace(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

export function initialsOf(name: string): string {
  return name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part.charAt(0).toUpperCase())
    .join("");
}

export function normalizeIsbn(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const cleaned = raw.replace(/[^0-9Xx]/g, "").toUpperCase();
  return cleaned.length === 0 ? null : cleaned;
}

export function isValidIsbn(isbn: string): boolean {
  if (/^\d{13}$/.test(isbn)) {
    // ISBN-13: los 12 primeros dígitos pesan 1 y 3 alternos; el último cuadra.
    let sum = 0;
    for (let index = 0; index < 12; index += 1) {
      sum += Number(isbn[index]) * (index % 2 === 0 ? 1 : 3);
    }
    return (10 - (sum % 10)) % 10 === Number(isbn[12]);
  }
  if (/^\d{9}[\dX]$/.test(isbn)) {
    // ISBN-10: pesos 10…2 y módulo 11 (la X vale 10).
    let sum = 0;
    for (let index = 0; index < 9; index += 1) {
      sum += Number(isbn[index]) * (10 - index);
    }
    sum += isbn[9] === "X" ? 10 : Number(isbn[9]);
    return sum % 11 === 0;
  }
  return false;
}

/**
 * Deja la portada en su sitio o la anula.
 *
 * Solo hay un origen válido: la imagen que subió quien publica el ejemplar
 * (`/api/cover/book/<id>`). Las URLs de versiones anteriores —las externas de
 * Open Library y las que se servían por ISBN— se anulan al leer, para que
 * ningún dato viejo pueda volver a pintar una portada de terceros ni pedir una
 * ruta que ya no existe.
 */
export function normalizeCoverUrl(coverUrl: string | null): string | null {
  if (!coverUrl) return null;
  if (coverUrl.startsWith("https://covers.openlibrary.org/")) return null;
  if (coverUrl.startsWith("/api/cover/") && !coverUrl.startsWith("/api/cover/book/")) return null;
  return coverUrl;
}

export function toneForId(id: string): (typeof TONES)[number] {
  let hash = 0;
  for (let index = 0; index < id.length; index += 1) {
    hash = (hash * 31 + id.charCodeAt(index)) % 100000;
  }
  return TONES[hash % TONES.length];
}

/** Número con el formato del idioma (1.234 en español, 1.234 en alemán). */
export function formatNumber(value: number, locale: Locale): string {
  return new Intl.NumberFormat(localeTag(locale)).format(value);
}

const DATE_FORMATTERS = {
  es: new Intl.DateTimeFormat("es-ES", { day: "numeric", month: "short", timeZone: "Europe/Berlin" }),
  de: new Intl.DateTimeFormat("de-DE", { day: "numeric", month: "short", timeZone: "Europe/Berlin" }),
  en: new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "Europe/Berlin" }),
} as const;

/** Deterministic date label so server and client render the same text. */
export function formatWhen(
  isoDate: string,
  locale: Locale = DEFAULT_LOCALE,
): string {
  const date = new Date(isoDate);
  if (Number.isNaN(date.getTime())) return "";
  return DATE_FORMATTERS[locale].format(date);
}

const MONTH_FORMATTERS = {
  es: new Intl.DateTimeFormat("es-ES", { month: "short", year: "numeric", timeZone: "UTC" }),
  de: new Intl.DateTimeFormat("de-DE", { month: "short", year: "numeric", timeZone: "UTC" }),
  en: new Intl.DateTimeFormat("en-GB", { month: "short", year: "numeric", timeZone: "UTC" }),
} as const;

/**
 * Mes y año de una fecha `YYYY-MM`.
 *
 * El recorrido de un ejemplar no enseña el día: con el mes basta para leer el
 * viaje y evita cruzar la fecha exacta con otros datos.
 */
export function formatMonth(month: string, locale: Locale = DEFAULT_LOCALE): string {
  const date = new Date(`${month}-01T00:00:00Z`);
  if (Number.isNaN(date.getTime())) return "";
  return MONTH_FORMATTERS[locale].format(date);
}

export function formatDistance(
  distanceKm: number | null,
  locale: Locale = DEFAULT_LOCALE,
): string {
  // Sin ciudad conocida no se inventa una distancia.
  if (distanceKm === null) {
    if (locale === "de") return "Ohne Angabe";
    if (locale === "en") return "No distance";
    return "Sin distancia";
  }
  const formatted = new Intl.NumberFormat(localeTag(locale), {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  }).format(distanceKm);
  return `${formatted} km`;
}

