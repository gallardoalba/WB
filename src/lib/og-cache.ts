/**
 * Caché en disco de las tarjetas sociales de las obras.
 *
 * La tarjeta se pinta con Satori y cuesta CPU; antes se generaba en cada
 * petición. Aquí se guarda el PNG por obra y por versión de sus datos: el
 * nombre lleva una huella de título, autoría y portada, de modo que al cambiar
 * la ficha la tarjeta anterior deja de encontrarse y se genera una nueva.
 *
 * Vive aparte del render (`og-card.tsx`) para que la página pueda pedir solo la
 * URL con versión sin arrastrar `next/og` al bundle, y para poder probar la
 * caché sin rasterizar imágenes.
 */
import { createHash } from "node:crypto";
import {
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";

import { cleanWhitespace } from "./text";

/**
 * Sube cuando cambia el diseño de la tarjeta (tipografía, colores, bordes).
 * Así una release nueva no sigue sirviendo PNG viejos de la caché.
 */
export const OG_CARD_VERSION = 3;

/** Días que se conservan las tarjetas de versiones anteriores. */
export const OG_CARD_RETENTION_DAYS = 30;

/** Lo mínimo de la obra que decide el contenido de la tarjeta. */
export type OgCardSubject = {
  id: string;
  title: string;
  author: string;
  coverUrl: string | null;
};

/** Carpeta de tarjetas: junto a la base, como las portadas. */
export function ogCacheDir(): string {
  const configured = process.env.WANDERBIBLIOTHEK_OG_CACHE?.trim();
  if (configured) return configured;
  const db = process.env.WANDERBIBLIOTHEK_DB?.trim();
  const base =
    db && db !== ":memory:" ? path.dirname(db) : path.join(process.cwd(), ".data");
  return path.join(base, "og");
}

/** Nombre opaco por obra: el id no va al sistema de ficheros. */
function bookKey(bookId: string): string {
  return createHash("sha256").update(bookId).digest("hex").slice(0, 16);
}

/**
 * Huella del contenido de la tarjeta.
 *
 * Incluye la versión del diseño y los datos que se pintan. La portada entra por
 * su URL versionada (`?v=…`), que la aplicación renueva al subir una nueva; así
 * no hace falta leer el fichero para saber si cambió.
 */
export function ogCardFingerprint(subject: OgCardSubject): string {
  return createHash("sha256")
    .update(
      `${OG_CARD_VERSION}\n${subject.id}\n${cleanWhitespace(subject.title)}\n${cleanWhitespace(subject.author)}\n${subject.coverUrl ?? ""}`,
    )
    .digest("hex")
    .slice(0, 16);
}

/** Ruta del PNG que corresponde a la versión actual de la obra. */
export function ogCardPath(subject: OgCardSubject): string {
  return path.join(ogCacheDir(), `${bookKey(subject.id)}.${ogCardFingerprint(subject)}.png`);
}

/**
 * URL pública de la tarjeta, con la versión en la cadena de consulta.
 *
 * La versión no cambia cómo se genera la imagen, pero sí la URL: es lo que
 * invalida las cachés de Mastodon y de los proxies cuando se corrige la ficha.
 */
export function ogCardUrl(subject: OgCardSubject): string {
  return `/api/og/werk/${encodeURIComponent(subject.id)}?v=${ogCardFingerprint(subject)}`;
}

/** PNG guardado para esta versión, o `null` si todavía no existe. */
export function readOgCard(subject: OgCardSubject): Buffer | null {
  try {
    const data = readFileSync(ogCardPath(subject));
    return data.length > 0 ? data : null;
  } catch {
    return null;
  }
}

/** Guarda el PNG de forma atómica, para que nadie lea una imagen a medias. */
export function writeOgCard(subject: OgCardSubject, data: Buffer): string {
  const dir = ogCacheDir();
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const file = ogCardPath(subject);
  const temporary = `${file}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`;
  try {
    writeFileSync(temporary, data, { mode: 0o600 });
    renameSync(temporary, file);
  } catch (error) {
    rmSync(temporary, { force: true });
    throw error;
  }
  return file;
}

/** Borra todas las versiones de la tarjeta de una obra. */
export function invalidateOgCard(bookId: string): number {
  const prefix = `${bookKey(bookId)}.`;
  let entries: string[];
  try {
    entries = readdirSync(/* turbopackIgnore: true */ ogCacheDir());
  } catch {
    return 0;
  }
  let removed = 0;
  for (const entry of entries) {
    if (!entry.startsWith(prefix) || !entry.endsWith(".png")) continue;
    try {
      unlinkSync(path.join(ogCacheDir(), entry));
      removed += 1;
    } catch {
      // Otra pasada ya lo borró.
    }
  }
  return removed;
}

/**
 * Poda las tarjetas de versiones que ya no sirve ninguna ficha actual.
 *
 * `keep` son los ficheros de las versiones vigentes: se saltan aunque sean
 * antiguos, porque el mantenimiento no los repinta mientras la ficha no cambie.
 */
export function pruneOgCards(
  days = OG_CARD_RETENTION_DAYS,
  keep: ReadonlySet<string> = new Set(),
): number {
  const dir = ogCacheDir();
  let entries: string[];
  try {
    entries = readdirSync(/* turbopackIgnore: true */ dir);
  } catch {
    return 0;
  }
  const limit = Date.now() - days * 24 * 60 * 60 * 1000;
  let removed = 0;
  for (const entry of entries) {
    if (!entry.endsWith(".png") || keep.has(entry)) continue;
    const file = path.join(dir, entry);
    try {
      if (statSync(file).mtimeMs < limit) {
        unlinkSync(file);
        removed += 1;
      }
    } catch {
      // Fichero ya borrado por otra pasada.
    }
  }
  return removed;
}
