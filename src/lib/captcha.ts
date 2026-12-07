import { createHmac, timingSafeEqual } from "node:crypto";
import { ApiError } from "./errors";

export type HumanCheck = {
  token?: string | null;
  honeypot?: string | null;
  startedAt?: number | null;
  /** Reto firmado emitido por `/api/auth/challenge` (sustituye al reloj del cliente). */
  challenge?: string | null;
};

const MIN_FILL_MS = 1_200;
const MAX_FORM_AGE_MS = 2 * 60 * 60 * 1000;

/**
 * Dominio de este despliegue, para no dar por bueno un token emitido para otro
 * sitio que compartiera el mismo secreto.
 */
function siteHost(): string {
  const raw = process.env.NEXT_PUBLIC_SITE_URL?.trim();
  if (!raw) return "";
  try {
    return new URL(raw).hostname;
  } catch {
    return "";
  }
}

if (process.env.NODE_ENV === "production" && !process.env.TURNSTILE_SECRET) {
  console.warn(
    "[captcha] TURNSTILE_SECRET no está configurado: el registro solo tiene honeypot y tiempo mínimo.",
  );
}

/**
 * Clave del reto de formulario: HMAC de la marca de tiempo. En producción no
 * se cae a una clave fija: si falta `APP_ENCRYPTION_KEY`, falla.
 */
function challengeKey(): Buffer {
  const configured = process.env.APP_ENCRYPTION_KEY?.trim();
  if (!configured && process.env.NODE_ENV === "production") {
    throw new Error("APP_ENCRYPTION_KEY es obligatoria en producción.");
  }
  const master = configured || "desarrollo-wanderbibliothek";
  return createHmac("sha256", master).update("wanderbibliothek:captcha:v1").digest();
}

/** Emite un sello de tiempo firmado que el cliente no puede falsificar. */
export function issueHumanChallenge(now = Date.now()): string {
  const ts = String(now);
  const mac = createHmac("sha256", challengeKey()).update(ts).digest("base64url");
  return `${ts}.${mac}`;
}

/** Devuelve la marca de tiempo del reto o `null` si la firma no cuadra. */
export function verifyHumanChallenge(token: string): number | null {
  const [ts, mac] = token.split(".");
  if (!ts || !mac) return null;
  const expected = createHmac("sha256", challengeKey()).update(ts).digest("base64url");
  const received = Buffer.from(mac);
  const candidate = Buffer.from(expected);
  if (received.length !== candidate.length || !timingSafeEqual(received, candidate)) return null;
  const value = Number(ts);
  return Number.isFinite(value) ? value : null;
}

/**
 * Prueba de humanidad del registro.
 *
 * Con `TURNSTILE_SECRET` configurado se valida el token de Cloudflare Turnstile.
 * Sin proveedor se exige que el formulario no sea instantáneo (≥1,2 s) y que el
 * campo trampa (`website`) esté vacío. Es una barrera básica: activa Turnstile
 * en producción para protección real.
 */
export async function assertHuman(input: HumanCheck): Promise<void> {
  const secret = process.env.TURNSTILE_SECRET;

  if (secret) {
    if (!input.token) throw new ApiError(400, "Completa la verificación humana.");
    // No se envía `remoteip`: Cloudflare no necesita la IP del lector para
    // validar el token y así se evita una transferencia de dato personal.
    const body = new URLSearchParams({ secret, response: input.token });

    let success = false;
    try {
      const response = await fetch(
        "https://challenges.cloudflare.com/turnstile/v0/siteverify",
        {
          method: "POST",
          body,
          signal: AbortSignal.timeout(5_000),
        },
      );
      const data = (await response.json()) as { success?: boolean; hostname?: unknown };
      success = Boolean(data.success);
      // `siteverify` dice para qué host se emitió el token: si no es el nuestro,
      // no vale aunque el secreto coincida.
      const esperado = siteHost();
      const emitidoPara = typeof data.hostname === "string" ? data.hostname : "";
      if (success && esperado && emitidoPara && emitidoPara !== esperado) success = false;
    } catch (error) {
      console.error("[captcha] no se pudo verificar Turnstile", error);
      throw new ApiError(503, "No se pudo verificar la petición. Inténtalo de nuevo.");
    }
    if (!success) throw new ApiError(400, "La verificación humana no es válida.");
    return;
  }

  // Campo trampa: los bots rellenan todo lo que encuentran.
  if ((input.honeypot ?? "").trim().length > 0) {
    throw new ApiError(400, "No se pudo verificar la petición.");
  }

  // El reto firmado manda sobre el reloj del cliente. Sin reto se acepta el
  // `startedAt` heredado solo fuera de producción: en producción un cliente
  // podría enviar una fecha antigua y saltarse la espera mínima.
  let startedAt = input.startedAt ?? null;
  if (input.challenge) {
    startedAt = verifyHumanChallenge(input.challenge);
    if (startedAt === null) throw new ApiError(400, "Vuelve a enviar el formulario.");
  } else if (process.env.NODE_ENV === "production") {
    throw new ApiError(400, "Vuelve a abrir el formulario e inténtalo de nuevo.");
  }
  const now = Date.now();
  if (!startedAt || !Number.isFinite(startedAt)) {
    throw new ApiError(400, "Vuelve a enviar el formulario.");
  }
  if (now - startedAt < MIN_FILL_MS) {
    throw new ApiError(429, "Espera un momento antes de enviar el formulario.");
  }
  if (now - startedAt > MAX_FORM_AGE_MS || startedAt > now + 60_000) {
    throw new ApiError(400, "Vuelve a enviar el formulario.");
  }
}
