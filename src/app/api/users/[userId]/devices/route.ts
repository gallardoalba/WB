import { json } from "@/lib/api";
import { ApiError } from "@/lib/errors";
import { canExchangeKeys, listDevices } from "@/lib/repo";
import { route } from "@/lib/route";

/**
 * Dispositivos públicos de una cuenta.
 *
 * Hace falta sesión para verlos: la lista no es un directorio abierto. Devuelve
 * solo lo que hace falta para abrir una sesión —identificador, claves públicas y
 * la firma del paquete—, nunca claves de un solo uso —esas se reclaman de una en
 * una en la ruta de `claim`— ni cuántas quedan: ese contador solo lo necesita su
 * dueño (`GET /api/account/devices`) y aquí sería una pista para agotarlas.
 */
export const GET = route<undefined, "user", { userId: string }>(
  { limit: { bucket: "device:list", limit: 120, windowMs: 60 * 60 * 1000 } },
  ({ user, params }) => {
    // No es un directorio abierto: solo la propia cuenta, quien podría
    // escribirle o quien tiene un intercambio con ella necesita sus dispositivos.
    if (params.userId !== user.id && !canExchangeKeys(user.id, params.userId)) {
      throw new ApiError(404, "Esa cuenta no existe.");
    }
    return json({
      devices: listDevices(params.userId).map((device) => ({
        deviceId: device.deviceId,
        identityKey: device.identityKey,
        signingKey: device.signingKey,
        bundleSignature: device.bundleSignature,
      })),
    });
  },
);
