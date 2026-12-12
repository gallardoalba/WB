import { json } from "@/lib/api";
import { listDevices, listOneTimeKeyIds, listUsedOneTimeKeyIds } from "@/lib/repo";
import { usedOneTimeKeyIdsQuerySchema } from "@/lib/validation";
import { route } from "@/lib/route";

/**
 * Los dispositivos de cifrado de esta cuenta.
 *
 * Es la lista que ve su dueño: identificador, fechas y cuántas claves de un solo
 * uso le quedan a cada uno (lo que dispara la reposición). No incluye material
 * privado ni claves pendientes.
 */
export const GET = route<undefined, "user">({}, ({ user, request }) => {
  const raw = new URL(request.url).searchParams.get("usedKeyIds");
  const usedKeyIds =
    raw === null ? undefined : usedOneTimeKeyIdsQuerySchema.parse(raw);
  return json({
    devices: listDevices(user.id).map((device) => ({
      deviceId: device.deviceId,
      identityKey: device.identityKey,
      signingKey: device.signingKey,
      bundleSignature: device.bundleSignature,
      createdAt: device.createdAt,
      updatedAt: device.updatedAt,
      oneTimeKeys: device.oneTimeKeys,
      stateGeneration: device.stateGeneration,
      oneTimeKeyIds: listOneTimeKeyIds(user.id, device.deviceId),
      usedOneTimeKeyIds: listUsedOneTimeKeyIds(user.id, device.deviceId, {
        keyIds: usedKeyIds,
      }),
    })),
  });
});
