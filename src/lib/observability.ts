/** Longitud máxima de un texto que sale de aquí (mensaje, traza, contexto). */
const MAX_TEXTO = 300;
/** Una traza de pila recortada sigue sirviendo; entera puede llevar rutas y datos. */
const MAX_TRAZA = 2_000;
/** Tope de claves por objeto del contexto, para que un volcado no se lleve la memoria. */
const MAX_CLAVES = 20;

/** Claves cuyo valor nunca sale del proceso. */
const CLAVE_SENSIBLE =
  /token|password|contrase[ñn]a|secret|clave|authorization|cookie|code|c[oó]digo|e-?mail|correo/i;

/**
 * Recorta y enmascara un texto antes de mandarlo fuera.
 *
 * El webhook es un tercero y la consola del servidor acaba en un fichero que se
 * rota, así que ni uno ni otro deben recibir «el correo x@y falló», un Bearer ni
 * el token de un enlace de reseteo. Se conserva lo que permite diagnosticar
 * (el dominio del correo y algo de contexto) y se tapa el resto.
 */
export function redactarTexto(valor: string, max = MAX_TEXTO): string {
  const sinCorreo = valor.replace(
    /([\w.+-])[\w.+-]*@([\w-]+(?:\.[\w-]+)+)/g,
    "$1***@$2",
  );
  const sinToken = sinCorreo
    .replace(/\bBearer\s+[\w.~+/-]+=*/gi, "Bearer [oculto]")
    .replace(/\b[a-f0-9]{24,}\b/gi, "[token]")
    .replace(/\b[A-Za-z0-9_-]{40,}\b/g, "[token]");
  return sinToken.length > max ? `${sinToken.slice(0, max)}…` : sinToken;
}

/** Aplica `redactarTexto` a un valor de contexto, con profundidad y tamaño acotados. */
export function redactarContexto(valor: unknown, profundidad = 0): unknown {
  if (valor === null || valor === undefined) return valor;
  if (typeof valor === "string") return redactarTexto(valor);
  if (typeof valor === "number" || typeof valor === "boolean") return valor;
  if (valor instanceof Error) return redactarTexto(valor.message);
  if (profundidad >= 2) return "[…]";
  if (Array.isArray(valor)) {
    return valor.slice(0, MAX_CLAVES).map((item) => redactarContexto(item, profundidad + 1));
  }
  if (typeof valor === "object") {
    const salida: Record<string, unknown> = {};
    for (const [clave, item] of Object.entries(valor as Record<string, unknown>).slice(
      0,
      MAX_CLAVES,
    )) {
      salida[clave] = CLAVE_SENSIBLE.test(clave) ? "[oculto]" : redactarContexto(item, profundidad + 1);
    }
    return salida;
  }
  return "[…]";
}

/**
 * Registro de errores de servidor.
 *
 * Siempre escribe en consola; si `ERROR_WEBHOOK_URL` está definido, envía
 * además un JSON al endpoint (Sentry, Logtail, un webhook propio…). El envío
 * no bloquea la respuesta y tiene timeout.
 *
 * Mensaje, traza y contexto pasan por `redactarTexto`/`redactarContexto`: un
 * webhook de errores no debe recibir correos, tokens ni el cuerpo de una
 * petición.
 */
export function reportError(error: unknown, context: Record<string, unknown> = {}): void {
  reportedErrors += 1;
  const contexto = (redactarContexto(context) ?? {}) as Record<string, unknown>;
  const payload = {
    level: "error",
    at: new Date().toISOString(),
    message: redactarTexto(error instanceof Error ? error.message : String(error)),
    stack: error instanceof Error && error.stack
      ? redactarTexto(error.stack, MAX_TRAZA)
      : undefined,
    context: contexto,
  };

  // El objeto `error` **no** se pasa tal cual: su mensaje y su traza son los
  // mismos datos que se acaban de redactar, y `console.error` los volcaría
  // crudos al journal (que se rota, se copia y lo lee más gente que este
  // proceso). Se registra exactamente el mismo `payload` que va al webhook.
  console.error(`[error] ${payload.message}`, {
    context: contexto,
    stack: payload.stack,
  });

  const url = process.env.ERROR_WEBHOOK_URL;
  if (!url) return;

  const headers: Record<string, string> = { "content-type": "application/json" };
  if (process.env.ERROR_WEBHOOK_TOKEN) {
    headers.authorization = `Bearer ${process.env.ERROR_WEBHOOK_TOKEN}`;
  }

  void fetch(url, {
    method: "POST",
    headers,
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(3_000),
  }).catch((failure: unknown) => {
    console.warn("[error] no se pudo enviar el error al webhook", failure);
  });
}

/* ---------------------------------------------------------------------------
 * Identificador de petición y latencia
 *
 * Sin un id por petición, el 500 que ve una persona y la traza del registro son
 * dos historias que no se pueden unir. El id viaja en la cabecera
 * `x-request-id` (se respeta el que mande el proxy de delante), se devuelve en
 * la respuesta y es el mismo que aparece en el cuerpo del error y en la línea
 * de registro de la petición.
 * ------------------------------------------------------------------------- */

export const REQUEST_ID_HEADER = "x-request-id";
/** A partir de aquí una petición se marca como lenta en el registro. */
export const SLOW_REQUEST_MS = 500;

/** Un id de fuera solo se acepta si es corto y sin caracteres raros. */
export function sanitizeRequestId(value: string | null): string | null {
  if (!value) return null;
  const trimmed = value.trim();
  return /^[A-Za-z0-9._-]{8,64}$/.test(trimmed) ? trimmed : null;
}

/** El id de la petición: el del proxy si es válido, uno nuevo si no. */
export function requestIdFrom(headers: { get(name: string): string | null }): string {
  return sanitizeRequestId(headers.get(REQUEST_ID_HEADER)) ?? crypto.randomUUID();
}

export type RequestLog = {
  id: string;
  method: string;
  path: string;
  status: number;
  ms: number;
};

/**
 * Plantillas de las rutas que llevan un identificador en el camino.
 *
 * El registro no debe convertirse en un segundo grafo social: `/api/direct/usr_…`
 * dice con quién habla la sesión que hizo la petición y `/u/usr_…` dice a quién
 * estaba mirando. Se guarda la plantilla, nunca el valor. La lista es explícita
 * para que una ruta nueva sin regla se vea en revisión, en vez de colarse por un
 * reemplazo genérico que también borraría `login` o `register`.
 */
const PRIVATE_PATH_RULES: Array<[RegExp, string]> = [
  [/^\/api\/direct\/[^/]+$/u, "/api/direct/:userId"],
  [/^\/api\/direct\/[^/]+\/read$/u, "/api/direct/:userId/read"],
  [
    /^\/api\/users\/[^/]+\/devices\/[^/]+\/(claim|proof)$/u,
    "/api/users/:userId/devices/:deviceId/$1",
  ],
  [/^\/api\/users\/[^/]+\/devices$/u, "/api/users/:userId/devices"],
  [/^\/api\/users\/[^/]+\/follow$/u, "/api/users/:userId/follow"],
  [
    /^\/api\/requests\/[^/]+(\/events|\/incident|\/messages|\/read|\/review)?$/u,
    "/api/requests/:requestId$1",
  ],
  [/^\/api\/books\/[^/]+\/(comments|reading-state|want)$/u, "/api/books/:bookId/$1"],
  [/^\/api\/comments\/[^/]+(\/body|\/like)?$/u, "/api/comments/:commentId$1"],
  [/^\/api\/listings\/[^/]+(\/favorite)?$/u, "/api/listings/:listingId$1"],
  [/^\/api\/lists\/[^/]+(\/items)?$/u, "/api/lists/:listId$1"],
  [/^\/api\/notifications\/[^/]+(\/go)?$/u, "/api/notifications/:notificationId$1"],
  [/^\/api\/cover\/book\/[^/]+$/u, "/api/cover/book/:bookId"],
  [/^\/api\/og\/werk\/[^/]+$/u, "/api/og/werk/:bookId"],
  [/^\/api\/account\/devices\/[^/]+$/u, "/api/account/devices/:deviceId"],
  [/^\/api\/admin\/(appeals|reports)\/[^/]+$/u, "/api/admin/$1/:id"],
  // Comodines por familia: una subruta que no exista (404) no debe colar el id
  // de la persona o del hilo solo porque no estaba en la lista de arriba.
  [/^\/api\/direct\/[^/]+(\/.*)?$/u, "/api/direct/:userId$1"],
  [/^\/api\/users\/[^/]+\/devices\/[^/]+(\/.*)?$/u, "/api/users/:userId/devices/:deviceId$1"],
  [/^\/api\/users\/[^/]+(\/.*)?$/u, "/api/users/:userId$1"],
  [/^\/api\/requests\/[^/]+(\/.*)?$/u, "/api/requests/:requestId$1"],
  [/^\/api\/books\/[^/]+(\/.*)?$/u, "/api/books/:bookId$1"],
  [/^\/api\/comments\/[^/]+(\/.*)?$/u, "/api/comments/:commentId$1"],
  [/^\/api\/listings\/[^/]+(\/.*)?$/u, "/api/listings/:listingId$1"],
  [/^\/api\/lists\/[^/]+(\/.*)?$/u, "/api/lists/:listId$1"],
  [/^\/api\/notifications\/[^/]+(\/.*)?$/u, "/api/notifications/:notificationId$1"],
  [/^\/api\/account\/devices\/[^/]+(\/.*)?$/u, "/api/account/devices/:deviceId$1"],
  [/^\/(?:es|en|de)\/(u|libro|obra|werk|listas)\/[^/]+(\/.*)?$/u, "/:locale/$1/:id$2"],
  [/^\/(u|libro|obra|werk|listas)\/[^/]+(\/.*)?$/u, "/$1/:id$2"],
];

/** Prefijos de los identificadores que emite la aplicación. */
const ID_SEGMENT = /\/(?:usr|req|msg|dmt|dmm|evt|lst|bkm|bok|psh|rev|rep|apl|ntf)_[A-Za-z0-9-]+/gu;

/**
 * Decodifica una ruta sin romperse con un `%` suelto.
 *
 * `new URL().pathname` conserva el percent-encoding: `/api/users/%75sr_ana` no
 * coincide con ninguna regla y, sin decodificar, el id viajaría codificado al
 * registro. Se intenta `decodeURIComponent` y, si la secuencia es inválida, se
 * decodifican solo los `%XX` válidos.
 */
function decodePath(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value.replace(/%([0-9A-Fa-f]{2})/g, (_, hex: string) =>
      String.fromCharCode(Number.parseInt(hex, 16)),
    );
  }
}

/** Ruta apta para el registro: plantilla si lleva un identificador. */
export function privacySafePath(path: string): string {
  const clean = path.split("?")[0] ?? path;
  // Dos pasadas: cubre la doble codificación (`%2575sr_…`).
  const decoded = decodePath(decodePath(clean));
  let result = decoded;
  for (const [pattern, replacement] of PRIVATE_PATH_RULES) {
    if (pattern.test(decoded)) {
      result = decoded.replace(pattern, replacement);
      break;
    }
  }
  // Red de seguridad: una ruta que no case con ninguna familia (o un resto con
  // otro id) tampoco debe dejar un `usr_…` en el registro.
  return result.replace(ID_SEGMENT, "/:id");
}

/**
 * Ventana en memoria de las últimas peticiones, para `/api/metrics`.
 *
 * Solo ve las rutas envueltas por `route()`: son las que llaman a
 * `recordRequest`. El campo `scope` de la respuesta lo dice para que nadie lea
 * el p95 como si cubriera toda la API.
 */
const LATENCY_WINDOW = 512;
const latencies: number[] = [];
let latencyIndex = 0;
let loggedRequests = 0;
let reportedErrors = 0;

export function loggedRequestCount(): number {
  return loggedRequests;
}

export function reportedErrorCount(): number {
  return reportedErrors;
}

export function latencySnapshot(): {
  samples: number;
  p50: number | null;
  p95: number | null;
  p99: number | null;
  max: number | null;
} {
  if (latencies.length === 0) {
    return { samples: 0, p50: null, p95: null, p99: null, max: null };
  }
  const sorted = [...latencies].sort((a, b) => a - b);
  const at = (p: number) => sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))];
  const round = (value: number) => Math.round(value * 10) / 10;
  return {
    samples: sorted.length,
    p50: round(at(0.5)),
    p95: round(at(0.95)),
    p99: round(at(0.99)),
    max: round(sorted[sorted.length - 1]),
  };
}

/**
 * ¿Toca escribir en consola una petición que no es lenta ni un error?
 *
 * En producción una línea por petición sin muestrear llena el journal y el
 * disco de la instancia, y hacerlo con tráfico hostil es una vía de agotar
 * recursos. Por defecto solo se registran las lentas y las que fallan; con
 * `LOG_REQUESTS=1` se recupera el detalle completo para diagnosticar. En
 * desarrollo y pruebas se registra todo para no perder visibilidad.
 */
function logEveryRequest(): boolean {
  if (process.env.LOG_REQUESTS === "1") return true;
  return process.env.NODE_ENV !== "production";
}

/**
 * Una línea por petición de API, en JSON y con el mismo id que la respuesta.
 * Es lo que permite calcular el p95 por ruta con `jq` sobre journald.
 */
export function recordRequest(entry: RequestLog): void {
  loggedRequests += 1;
  latencies[latencyIndex] = entry.ms;
  latencyIndex = (latencyIndex + 1) % LATENCY_WINDOW;
  const slow = entry.ms >= SLOW_REQUEST_MS;
  // Un 5xx también interesa siempre: es el fallo que hay que poder cruzar con
  // su id aunque la petición haya sido rápida.
  const warn = slow || entry.status >= 500;
  if (!warn && !logEveryRequest()) return;
  const line = JSON.stringify({
    level: warn ? "warn" : "info",
    at: new Date().toISOString(),
    id: entry.id,
    method: entry.method,
    // La ruta concreta lleva ids de personas y conversaciones: al registro va
    // la plantilla. El id de petición sigue permitiendo cruzar una respuesta
    // concreta con su línea sin reconstruir el grafo social.
    path: privacySafePath(entry.path),
    status: entry.status,
    ms: Math.round(entry.ms * 10) / 10,
    ...(slow ? { slow: true } : {}),
  });
  if (warn) console.warn(`[req] ${line}`);
  else console.log(`[req] ${line}`);
}
