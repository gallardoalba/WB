import { json } from "@/lib/api";
import { issueHumanChallenge } from "@/lib/captcha";
import { route } from "@/lib/route";

/**
 * Reto de tiempo para el formulario de registro.
 *
 * El servidor firma la marca de tiempo: el cliente ya no puede enviar una fecha
 * antigua inventada para saltarse la espera mínima. No sustituye a Turnstile
 * (un bot puede pedir el reto y esperar), pero elimina el control del reloj.
 */
export const GET = route<undefined, "none">(
  {
    auth: "none",
    limit: { by: "ip", bucket: "auth:challenge", limit: 60, windowMs: 60_000 },
  },
  () => {
    return json({ token: issueHumanChallenge() });
  },
);
