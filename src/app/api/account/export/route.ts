import { ApiError } from "@/lib/errors";
import { exportAccountData, getTotpState, verifySecondFactorWithLockout } from "@/lib/repo";
import { accountExportSchema } from "@/lib/validation";
import { route } from "@/lib/route";

/**
 * Exportación completa de la cuenta.
 *
 * Es una descarga con todos los metadatos y sobres cifrados, así que con 2FA
 * activo exige el segundo factor además de la sesión. Se hace por `POST` para
 * que el código no viaje en la URL (historial, Referer o registros de proxy).
 */
export const POST = route(
  {
    body: accountExportSchema,
    limit: { bucket: "account:export", limit: 5, windowMs: 60 * 60 * 1000 },
  },
  async ({ user, body }) => {
    if (getTotpState(user.id).enabled && !(await verifySecondFactorWithLockout(user.id, body.code ?? ""))) {
      throw new ApiError(403, "El código de verificación no es válido o ha caducado.");
    }
    const data = exportAccountData(user.id);
    return new Response(JSON.stringify(data, null, 2), {
      headers: {
        "content-type": "application/json; charset=utf-8",
        "content-disposition": `attachment; filename="wanderbibliothek-${user.id}.json"`,
        "cache-control": "no-store",
        "x-robots-tag": "noindex",
      },
    });
  },
);

/**
 * Compatibilidad con clientes que descargaban por `GET`. Solo se permite si la
 * cuenta **no** tiene 2FA: con segundo factor activo, la exportación exige el
 * código por `POST` para no ponerlo en la URL.
 */
export const GET = route(
  { limit: { bucket: "account:export", limit: 5, windowMs: 60 * 60 * 1000 } },
  async ({ user }) => {
    if (getTotpState(user.id).enabled) {
      throw new ApiError(
        428,
        "Activa el segundo factor por POST: esta cuenta tiene verificación en dos pasos.",
      );
    }
    const data = exportAccountData(user.id);
    return new Response(JSON.stringify(data, null, 2), {
      headers: {
        "content-type": "application/json; charset=utf-8",
        "content-disposition": `attachment; filename="wanderbibliothek-${user.id}.json"`,
        "cache-control": "no-store",
        "x-robots-tag": "noindex",
      },
    });
  },
);
