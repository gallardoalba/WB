import { ApiError } from "@/lib/errors";
import {
  exportAccountData,
  getTotpState,
  getUserWithPassword,
  verifyPasswordWithLockout,
  verifySecondFactorWithLockout,
} from "@/lib/repo";
import { accountExportSchema } from "@/lib/validation";
import { route } from "@/lib/route";

/**
 * Exportación completa de la cuenta.
 *
 * Es una descarga con todos los metadatos y sobres cifrados, así que exige
 * reautenticación: contraseña y, con 2FA activo, el segundo factor. Se hace por
 * `POST` para que el código no viaje en la URL (historial, Referer o registros
 * de proxy). El antiguo `GET` solo pedía sesión y agregaba todos los datos en
 * una sola descarga; se retiró para que una sesión robada no baste.
 */
export const POST = route(
  {
    body: accountExportSchema,
    limit: { bucket: "account:export", limit: 5, windowMs: 60 * 60 * 1000 },
  },
  async ({ user, body }) => {
    const account = getUserWithPassword(user.email);
    if (
      !account ||
      !(await verifyPasswordWithLockout(user.id, account.passwordHash, body.password))
    ) {
      throw new ApiError(401, "La contraseña no es correcta.");
    }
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
