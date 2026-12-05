/**
 * Render de la tarjeta social de una obra y su caché.
 *
 * La ruta `/api/og/werk/[id]` solo delega aquí: así el mismo código pinta la
 * imagen cuando la pide un rastreador y cuando el mantenimiento la genera por
 * adelantado. La caché por huella está en `og-cache.ts`.
 */
import path from "node:path";

import { ImageResponse } from "next/og";

import { getDb } from "./db";
import { imageDimensions } from "./cover-convert";
import { readUploadedCover } from "./covers";
import {
  ogCardFingerprint,
  ogCardPath,
  readOgCard,
  writeOgCard,
  type OgCardSubject,
} from "./og-cache";
import { getPublicWork, type PublicWork } from "./repo/public-works";
import { cleanWhitespace, normalizeCoverUrl } from "./text";

/* El mismo libro abierto del icono de la app, invertido: crema sobre el verde de
   la tarjeta, porque el verde del icono original se confunde con el fondo. */
const BOOK_ICON = `data:image/svg+xml;utf8,${encodeURIComponent(
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="14" fill="#f7f6f1"/><g fill="#2f5741"><path d="M31 17.33C25.33 13.07 16.67 12.53 10.67 14.13v33.07c6-1.6 14.67-1.07 20.33 3.2V17.33z"/><path d="M33 17.33c5.67-4.26 14.33-4.8 20.33-3.2v33.07c-6-1.6-14.67-1.07-20.33 3.2V17.33z"/></g></svg>`,
)}`;

/** Alto de la portada dentro de la tarjeta; el ancho sale de su proporción. */
const COVER_HEIGHT = 520;
/** Tope de ancho: con una portada apaisada, el texto necesita su mitad. */
const COVER_MAX_WIDTH = 400;
/** Margen interior y separación entre portada y texto. */
const PADDING_X = 64;
const GAP = 52;
const CARD_WIDTH = 1200;
const CARD_HEIGHT = 630;
/** Cuerpo máximo del título: el que usan los títulos cortos. */
const MAX_TITLE_SIZE = 84;
/** Mínimo cuando el título se reparte en dos líneas. */
const MIN_TWO_LINE_SIZE = 60;
/** Mínimo cuando el título necesita tres líneas. */
const MIN_THREE_LINE_SIZE = 40;
/** Ancho medio por carácter en negrita, en emes. */
const TITLE_AVG_EM = 0.515;
/**
 * El margen vertical se deduce de la portada: así la marca arranca a la misma
 * altura que el borde superior del libro y el dominio acaba a la del inferior,
 * en vez de sobresalir por arriba y por abajo.
 */
const PADDING_Y = Math.round((CARD_HEIGHT - COVER_HEIGHT) / 2);

type CardCover = { src: string; width: number; height: number };

function toSubject(work: PublicWork): OgCardSubject {
  return {
    id: work.id,
    title: work.title,
    author: work.author,
    coverUrl: work.coverUrl,
  };
}

/**
 * Una tarjeta por obra canónica.
 *
 * El catálogo agrupa las ediciones por `work_id` (o `work_key`, y si no hay, el
 * propio id). Se toma la edición más antigua, que es la que usa la página
 * pública. Así el mantenimiento no repinta la misma obra una vez por edición.
 */
function canonicalSubjects(): OgCardSubject[] {
  const rows = getDb()
    .prepare(
      `SELECT id, title, author, cover_url, work_id, work_key
         FROM books
        ORDER BY created_at ASC, id ASC`,
    )
    .all() as {
    id: string;
    title: string;
    author: string;
    cover_url: string | null;
    work_id: string | null;
    work_key: string | null;
  }[];

  const groups = new Map<string, OgCardSubject>();
  for (const row of rows) {
    const key = row.work_id || row.work_key || row.id;
    if (groups.has(key)) continue;
    groups.set(key, {
      id: row.id,
      title: row.title,
      author: row.author,
      coverUrl: normalizeCoverUrl(row.cover_url),
    });
  }
  return [...groups.values()];
}

/** Nombres de fichero de las tarjetas que corresponden a la ficha actual. */
export function currentOgCardFiles(): Set<string> {
  return new Set(
    canonicalSubjects().map((subject) => path.basename(ogCardPath(subject))),
  );
}

/** Corta por puntos de código un texto que no cabe en la tarjeta. */
function clamp(text: string, max: number): string {
  const chars = Array.from(text);
  return chars.length <= max ? text : `${chars.slice(0, max - 1).join("").trimEnd()}…`;
}

/**
 * Cuerpo del título según el ancho disponible.
 *
 * Prioriza dos líneas con un tamaño legible; si no caben, calcula para tres.
 * La aproximación (`TITLE_AVG_EM`) evita que un título largo se desborde a
 * cuatro líneas como pasaba con el cuerpo fijo de 84 px.
 */
function titleFontSize(title: string, width: number): number {
  const chars = Math.max(1, Array.from(title).length);
  const twoLines = Math.round((width * 2) / (chars * TITLE_AVG_EM));
  if (twoLines >= MIN_TWO_LINE_SIZE) return Math.min(MAX_TITLE_SIZE, twoLines);
  const threeLines = Math.round((width * 2.7) / (chars * TITLE_AVG_EM));
  return Math.min(MAX_TITLE_SIZE, Math.max(MIN_THREE_LINE_SIZE, threeLines));
}

/**
 * Portada de la obra con sus dimensiones finales, como `data:` para que Satori
 * no tenga que salir a la red. Sin portada subida, la tarjeta sale solo con
 * texto.
 */
async function cardCover(bookId: string): Promise<CardCover | null> {
  const cover = readUploadedCover(bookId);
  if (!cover) return null;
  const size = imageDimensions(cover.data);
  if (!size) return null;
  const scale = Math.min(COVER_HEIGHT / size.height, COVER_MAX_WIDTH / size.width);
  return {
    src: `data:${cover.contentType};base64,${cover.data.toString("base64")}`,
    width: Math.round(size.width * scale),
    height: Math.round(size.height * scale),
  };
}

/** Pinta el PNG de la tarjeta a partir de los datos de la obra. */
async function renderOgCard(subject: OgCardSubject): Promise<Buffer> {
  const cover = await cardCover(subject.id);
  const title = clamp(cleanWhitespace(subject.title), 90);
  const author = clamp(cleanWhitespace(subject.author), 64);
  // El ancho del texto se calcula en píxeles: con `flexGrow` a secas, Satori
  // deja crecer el bloque y un título largo se sale de la tarjeta.
  const textWidth = CARD_WIDTH - PADDING_X * 2 - GAP - (cover?.width ?? 0);
  const titleSize = titleFontSize(title, textWidth);

  const image = new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          // `stretch` para que la columna de texto ocupe todo el alto: con la
          // marca arriba y el dominio abajo, la mitad derecha no queda vacía.
          alignItems: "stretch",
          gap: GAP,
          background: "linear-gradient(135deg, #2f5741 0%, #24452f 100%)",
          color: "#f7f6f1",
          padding: `${PADDING_Y}px ${PADDING_X}px`,
          fontFamily: "sans-serif",
        }}
      >
        {cover ? (
          <div style={{ display: "flex", alignSelf: "center", flexShrink: 0 }}>
            {/* Satori solo entiende `img`; el SVG de la marca va incrustado arriba.
                Sin sombra: recorta `box-shadow` y no aplica `filter: blur`, así
                que el borde claro es lo que separa la portada del fondo. */}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={cover.src}
              alt=""
              width={cover.width}
              height={cover.height}
              style={{ borderRadius: 3, border: "4px solid #f7f6f1" }}
            />
          </div>
        ) : null}

        <div
          style={{
            display: "flex",
            flexDirection: "column",
            // La marca arriba, la obra en el centro y el dominio abajo: así la
            // mitad derecha se lee de arriba abajo y no queda un hueco vacío
            // debajo de un título corto.
            justifyContent: "space-between",
            alignItems: "flex-start",
            textAlign: "left",
            width: textWidth,
            flexShrink: 0,
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={BOOK_ICON} alt="" width={48} height={48} style={{ borderRadius: 12 }} />
            <span style={{ display: "flex", fontSize: 28, fontWeight: 700, letterSpacing: -0.2 }}>
              Wanderbibliothek
            </span>
          </div>

          <div
            style={{
              display: "flex",
              flexDirection: "column",
              alignItems: "flex-start",
              gap: 18,
              width: textWidth,
            }}
          >
            <div
              style={{
                display: "flex",
                width: textWidth,
                fontSize: titleSize,
                fontWeight: 700,
                lineHeight: 1.02,
                letterSpacing: -2,
                lineClamp: 3,
                textAlign: "left",
              }}
            >
              {title}
            </div>

            <div
              style={{
                display: "flex",
                fontSize: 38,
                lineHeight: 1.25,
                opacity: 0.88,
                textAlign: "left",
              }}
            >
              {author}
            </div>
          </div>

          <div
            style={{
              display: "flex",
              fontSize: 18,
              letterSpacing: 2.4,
              textTransform: "uppercase",
              color: "#f7f6f1",
            }}
          >
            wanderbibliothek.org
          </div>
        </div>
      </div>
    ),
    { width: CARD_WIDTH, height: CARD_HEIGHT },
  );

  return Buffer.from(await image.arrayBuffer());
}

/**
 * Asegura la tarjeta de una obra. Devuelve `true` si la ha generado y `false`
 * si ya estaba en caché.
 */
export async function ensureOgCard(
  bookId: string,
  options: { force?: boolean } = {},
): Promise<boolean> {
  const work = getPublicWork(bookId);
  if (!work) return false;
  const subject = toSubject(work);
  if (!options.force && readOgCard(subject)) return false;
  const data = await renderOgCard(subject);
  writeOgCard(subject, data);
  return true;
}

/**
 * Genera las tarjetas que falten o estén desactualizadas.
 *
 * Se ejecuta desde el cron de mantenimiento para que toda obra tenga su tarjeta
 * antes de que alguien comparta el enlace. `limit` acota el trabajo por pasada:
 * el catálogo puede ser grande y rasterizar es caro; las siguientes pasadas
 * siguen por donde se quedó esta.
 */
export async function ensureMissingOgCards(
  options: { limit?: number; force?: boolean } = {},
): Promise<{ checked: number; generated: number; failed: number; remaining: number }> {
  const limit = options.limit ?? 100;
  const subjects = canonicalSubjects();
  let missing = 0;
  let generated = 0;
  let failed = 0;

  for (const subject of subjects) {
    if (!options.force && readOgCard(subject)) continue;
    missing += 1;
    if (generated + failed >= limit) continue;
    try {
      const data = await renderOgCard(subject);
      writeOgCard(subject, data);
      generated += 1;
    } catch (error) {
      failed += 1;
      console.warn(`[og] no se pudo generar la tarjeta de ${subject.id}`, error);
    }
  }

  return {
    checked: subjects.length,
    generated,
    failed,
    remaining: Math.max(0, missing - generated - failed),
  };
}

function matchesEtag(header: string | null, etag: string): boolean {
  if (!header) return false;
  const trimmed = header.trim();
  if (trimmed === "*") return true;
  return trimmed
    .split(",")
    .some((value) => value.trim().replace(/^W\//, "") === etag);
}

/**
 * Respuesta HTTP de la tarjeta: caché en disco y, si falta, pintado al vuelo.
 * La URL versionada del `og:image` es la que invalida las cachés externas.
 */
export async function ogCardResponse(bookId: string, request?: Request): Promise<Response> {
  const work = getPublicWork(bookId);
  if (!work) return new Response("Not found", { status: 404 });

  const subject = toSubject(work);
  let data = readOgCard(subject);
  if (!data) {
    data = await renderOgCard(subject);
    writeOgCard(subject, data);
  }

  const etag = `"${ogCardFingerprint(subject)}"`;
  const headers: Record<string, string> = {
    "content-type": "image/png",
    "cache-control": "public, max-age=3600, stale-while-revalidate=86400",
    "x-content-type-options": "nosniff",
    etag,
  };
  if (request && matchesEtag(request.headers.get("if-none-match"), etag)) {
    return new Response(null, { status: 304, headers });
  }
  return new Response(new Uint8Array(data), { headers });
}
