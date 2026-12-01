import { NextResponse, type NextRequest } from "next/server";
import {
  LOCALE_COOKIE,
  LOCALE_HEADER,
  matchLocale,
  splitLocalePath,
  type Locale,
} from "@/lib/locale";
import { requestIdFrom, REQUEST_ID_HEADER } from "@/lib/observability";

/**
 * Rutas que no deben indexarse: la misma lista que el `disallow` de
 * `robots.txt`, más `/buscar` (que ya lleva `noindex` en sus metadatos).
 */
const PRIVATE_PREFIXES = [
  "/api/",
  "/descubrir",
  "/libro/",
  "/obra/",
  "/u/",
  "/lectores",
  "/comunidad",
  "/estanteria",
  "/intercambios",
  "/mensajes",
  "/cuenta",
  "/ofrecer",
  "/verificar",
  "/verificacion",
  "/restablecer",
  "/buscar",
];

/**
 * Cabeceras de seguridad para todas las rutas.
 *
 * La CSP usa un nonce por petición: Next lo propaga a sus propios scripts y así
 * un XSS que inyecte `<script>` no puede ejecutarse. En desarrollo se añade
 * `unsafe-eval` porque el refresco en caliente lo necesita.
 */
/**
 * Si la petición es una navegación de documento y no una petición del router.
 *
 * Next pide **precargas** de las rutas que hay en pantalla: con la lista de
 * obras en castellano, prefetchea `/es/werk/…`. Si el proxy guarda el idioma en
 * cada una de esas respuestas, elegir alemán dura hasta la siguiente precarga,
 * que devuelve la cookie a castellano (medido: una de cada ocho veces en la
 * suite, y en producción cada vez que alguien cambia de idioma y la página
 * vuelve a precargar). El idioma se guarda **solo** cuando la persona navega.
 */
function esNavegacionDeDocumento(request: NextRequest): boolean {
  // Las marcas propias de Next (`RSC`, `Next-Router-Prefetch`, `?_rsc=…`) no
  // llegan aquí: Next las consume antes de llamar al proxy, comprobado con una
  // sonda en el servidor (la URL llegaba sin query y sin esas cabeceras). Las
  // que sí llegan son las del navegador: `Sec-Fetch-Mode` distingue navegación
  // de `fetch`, y donde no está —navegadores anteriores a 2023— una precarga
  // pide `*/*` mientras un documento pide `text/html`.
  const modo = request.headers.get("sec-fetch-mode");
  if (modo) return modo === "navigate";
  const acepta = request.headers.get("accept");
  if (acepta) return acepta.includes("text/html");
  return request.method === "GET";
}

/**
 * Si la petición llegó por HTTPS.
 *
 * El idioma lo guarda el proxy en una cookie y el selector la reescribe desde el
 * navegador. Si el proxy marca `Secure` en una conexión que no lo es, el
 * navegador rechaza la reescritura y el selector parece no hacer nada: pasaba
 * con el build de producción servido en claro en las pruebas. El esquema real
 * llega en `X-Forwarded-Proto`; solo si no está se mira la URL.
 */
function esHttps(request: NextRequest): boolean {
  const forwarded = request.headers.get("x-forwarded-proto")?.split(",")[0]?.trim().toLowerCase();
  if (forwarded) return forwarded === "https";
  return new URL(request.url).protocol === "https:";
}

export function proxy(request: NextRequest) {
  const isDev = process.env.NODE_ENV !== "production";
  const https = esHttps(request);
  const nonce = Buffer.from(crypto.randomUUID()).toString("base64");
  // Solo se habilita el host de Turnstile si el registro lo usa.
  const turnstile = Boolean(process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY);
  const turnstileScript = turnstile ? " https://challenges.cloudflare.com" : "";
  const turnstileFrame = turnstile ? "frame-src https://challenges.cloudflare.com;" : "";
  const turnstileConnect = turnstile
    ? " https://challenges.cloudflare.com"
    : "";

  const csp = [
    "default-src 'self'",
    // `wasm-unsafe-eval` solo permite **compilar WebAssembly**, no evaluar
    // JavaScript: es lo que necesita libolm para arrancar el ratchet de v2 en
    // el navegador. Sin él, el protocolo no se puede usar (lo comprueba el
    // humo de `scripts/olm-assets.ts` contra el servidor de producción).
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic' 'wasm-unsafe-eval'${isDev ? " 'unsafe-eval'" : ""}${turnstileScript}`,
    // Next inyecta estilos inline; no se pueden marcar todos con nonce.
    "style-src 'self' 'unsafe-inline'",
    // Las portadas se sirven desde `/api/cover/...`: el navegador no habla con
    // ningún tercero, así que no se autoriza ningún origen externo de imagen.
    "img-src 'self' data: blob:",
    "font-src 'self'",
    `connect-src 'self'${isDev ? " ws: wss:" : ""}${turnstileConnect}`,
    turnstileFrame,
    "frame-ancestors 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "object-src 'none'",
  ]
    .filter(Boolean)
    .join("; ");

  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("x-nonce", nonce);
  requestHeaders.set("content-security-policy", csp);
  // Un id por petición, del proxy de delante si lo manda. Viaja a la respuesta,
  // a las rutas de API (que lo usan en el cuerpo del error) y al registro.
  requestHeaders.set(REQUEST_ID_HEADER, requestIdFrom(request.headers));

  // Los correos llevan el idioma en el que se escribieron (`?lang=es`): la
  // página del token se abre en ese idioma aunque el navegador no tenga la
  // cookie, y la preferencia se queda guardada para el resto del flujo. Se
  // reescribe también la cabecera de la petición para que este primer render
  // ya salga en ese idioma.
  const fromQuery = matchLocale(request.nextUrl.searchParams.get("lang"));

  // Un proxy por delante (nginx) puede normalizar la barra final: la petición
  // a `/api/requests` acaba llegando como `/api/requests/`. Antes de esto Next
  // respondía a esa barra con un 308 de vuelta —emitido antes del proxy, así
  // que no había forma de interceptarlo— y, unido al 301 del proxy, dejaba un
  // bucle que ni el navegador ni la app podían seguir. Con
  // `skipTrailingSlashRedirect` Next atiende la ruta tal cual llega, sin
  // reescribir ni redirigir nada: el manejador de `/api/requests` responde
  // también en `/api/requests/`.
  //
  // Las páginas sí mantienen su URL canónica sin barra: se redirigen (308, como
  // hacía Next) para no servir dos URL del mismo contenido.
  const conBarraFinal =
    request.nextUrl.pathname !== "/" && request.nextUrl.pathname.endsWith("/");
  const esApi = request.nextUrl.pathname.startsWith("/api/");

  if (conBarraFinal && !esApi) {
    const clean = new URL(request.url);
    clean.pathname = request.nextUrl.pathname.replace(/\/+$/, "");
    return NextResponse.redirect(clean, 308);
  }

  // Idioma por URL (`/es/...`, `/en/...`). El alemán es el idioma por defecto y
  // su URL canónica no lleva prefijo, así que `/de/...` redirige a `/...` para
  // no servir el mismo contenido en dos direcciones.
  //
  // Aquí no se reescribe nada: el recorte del prefijo está en `rewrites()` de
  // `next.config.ts`, que siempre es interno. Un `rewrite` del proxy necesita
  // una URL absoluta y, detrás de nginx, el `Host` que ve Node es
  // `localhost:3000`: Next lo tomaba por una reescritura externa y respondía
  // 500. Lo que sí hace falta desde aquí es el idioma, que viaja en una cabecera
  // (lo que `getLocale()` puede leer en el render) y se guarda en la cookie para
  // que al navegar dentro de la aplicación se siga viendo igual.
  const prefijo = esApi ? null : splitLocalePath(request.nextUrl.pathname);
  const usaPrefijo = prefijo !== null && !prefijo.path.startsWith("/_next/");

  /**
   * Redirige dejando el idioma guardado en la cookie.
   *
   * Sin esto, entrar en `/de/…` o abrir un enlace con `?lang=…` cambiaba la
   * vista pero no la preferencia: la siguiente navegación volvía al idioma
   * anterior y el selector parecía no hacer nada.
   */
  /** Deja el idioma elegido en la cookie, con los atributos de siempre. */
  const guardarIdioma = (response: NextResponse, locale: Locale) => {
    response.cookies.set(LOCALE_COOKIE, locale, {
      path: "/",
      maxAge: 31536000,
      sameSite: "lax",
      secure: https,
    });
  };

  const redirectConIdioma = (url: URL, status: number, locale: Locale) => {
    const response = NextResponse.redirect(url, status);
    if (esNavegacionDeDocumento(request)) guardarIdioma(response, locale);
    return response;
  };

  if (usaPrefijo && prefijo.locale === "de") {
    const clean = new URL(request.url);
    clean.pathname = prefijo.path;
    clean.searchParams.delete("lang");
    return redirectConIdioma(clean, 308, "de");
  }

  // `?lang=` llega en los enlaces del correo para abrir la página en el idioma
  // en que se escribió. Es de un solo uso: se guarda en la cookie y **se quita
  // de la URL**. Si se quedara, cada navegación volvería a imponer ese idioma y
  // cambiar a otro en el selector no tendría efecto.
  if (!esApi && !usaPrefijo && fromQuery) {
    const clean = new URL(request.url);
    clean.searchParams.delete("lang");
    return redirectConIdioma(clean, 307, fromQuery);
  }

  const idiomaForzado = usaPrefijo ? prefijo.locale : fromQuery;
  if (idiomaForzado) {
    const kept = (request.headers.get("cookie") ?? "")
      .split(";")
      .map((part) => part.trim())
      .filter((part) => part.length > 0 && !part.startsWith(`${LOCALE_COOKIE}=`));
    requestHeaders.set("cookie", [...kept, `${LOCALE_COOKIE}=${idiomaForzado}`].join("; "));
    requestHeaders.set(LOCALE_HEADER, idiomaForzado);
  }

  const response = NextResponse.next({ request: { headers: requestHeaders } });
  if (idiomaForzado && esNavegacionDeDocumento(request)) {
    guardarIdioma(response, idiomaForzado);
  }
  response.headers.set("Content-Security-Policy", csp);
  response.headers.set("X-Content-Type-Options", "nosniff");
  response.headers.set("X-Frame-Options", "DENY");
  // Las páginas que reciben un enlace de un solo uso llevan el token en la
  // query: sin `no-referrer`, los recursos de la propia página lo mandarían en
  // el `Referer` y acabaría en el registro. En el resto basta el valor normal.
  // Se mira la ruta interna: con `/es/verificar` el prefijo sobraba.
  const rutaInterna = usaPrefijo ? prefijo.path : request.nextUrl.pathname;
  const unaSolaVez =
    rutaInterna === "/verificar" ||
    rutaInterna === "/restablecer" ||
    rutaInterna === "/apelar";
  response.headers.set(
    "Referrer-Policy",
    unaSolaVez ? "no-referrer" : "strict-origin-when-cross-origin",
  );
  // Sin el escáner de ISBN no queda ninguna función que use la cámara: se
  // cierra también esa.
  response.headers.set("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
  response.headers.set("Cross-Origin-Opener-Policy", "same-origin");
  // Vistas con sesión: `robots.txt` ya las bloquea, pero sin sesión responden
  // 200 con una redirección en el cliente (Next no puede cambiar el estado una
  // vez emitido el shell). La cabecera cierra el caso de la URL descubierta por
  // un enlace externo: Google no la indexa aunque llegue a pedirla.
  if (PRIVATE_PREFIXES.some((prefix) => rutaInterna.startsWith(prefix))) {
    response.headers.set("X-Robots-Tag", "noindex, nofollow");
  }
  if (rutaInterna.startsWith("/admin")) {
    response.headers.set("X-Robots-Tag", "noindex, nofollow");
  }
  response.headers.set("Cross-Origin-Resource-Policy", "same-origin");
  response.headers.set(REQUEST_ID_HEADER, requestHeaders.get(REQUEST_ID_HEADER)!);
  if (!isDev) {
    response.headers.set("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
  }
  return response;
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
