import { json, readJson } from "@/lib/api";
import { ApiError } from "@/lib/errors";
import {
  getTotpState,
  getUserWithPassword,
  listConversationPeers,
  listDevices,
  notify,
  publishDevice,
  revokeDevice,
  verifyPasswordWithLockout,
  verifySecondFactorWithLockout,
} from "@/lib/repo";
import type { PublishChange } from "@/lib/repo";
import { ensureKeySnapshotForDevice, signingKey } from "@/lib/transparency";
import {
  accountDeviceRevokeSchema,
  deviceIdSchema,
  publishDeviceSchema,
} from "@/lib/validation";
import { route } from "@/lib/route";

/**
 * Avisa al dueño —y, cuando cambia una identidad, a quienes hablan con él— de
 * lo que no debería pasar desapercibido.
 *
 * Reponer claves de un solo uso (`keys`) no avisa: ocurre cada pocos mensajes.
 */
function warn(userId: string, change: PublishChange): void {
  const textos: Record<Exclude<PublishChange, "keys">, { title: string; body: string }> = {
    initial: {
      title: "Se ha añadido una clave de cifrado a tu cuenta",
      body: "Un dispositivo nuevo ha publicado su clave. Revisa que sea tuyo.",
    },
    another: {
      title: "Se ha añadido un dispositivo de cifrado a tu cuenta",
      body: "Otro dispositivo ha publicado su clave. Revisa que sea tuyo.",
    },
    identity: {
      title: "Nueva clave de cifrado en un dispositivo de tu cuenta",
      body: "Un dispositivo ha cambiado su clave. Revisa que seas tú.",
    },
    reactivation: {
      title: "Se ha reactivado un dispositivo de cifrado",
      body: "Un dispositivo retirado ha vuelto a publicar su clave. Si lo retiraste por haberlo perdido, cambia la contraseña ahora.",
    },
  };
  if (change === "keys") return;
  const texto = textos[change];
  notify({
    userId,
    type: "security",
    title: texto.title,
    body: texto.body,
    link: "/u/" + userId,
    private: true,
  });

  // Una identidad nueva invalida la clave que los pares tenían fijada: hay que
  // decirles que confirmen la huella antes de seguir enviando.
  if (change === "identity" || change === "reactivation") {
    for (const peerId of listConversationPeers(userId)) {
      notify({
        userId: peerId,
        type: "security",
        title: "Cambio de clave de cifrado",
        body: "La persona con la que hablabas ha cambiado la clave de un dispositivo. Confirma la nueva huella antes de enviar mensajes.",
        link: "/u/" + userId,
        private: true,
      });
    }
  }
}

/**
 * Publica la identidad de un dispositivo y sus claves de un solo uso.
 *
 * Es su propia clave: la ruta exige sesión y el `deviceId` de la URL es el que
 * se publica, así que nadie puede dar de alta un dispositivo a nombre de otra
 * cuenta. Solo viaja material público —identidad Curve25519, firma Ed25519 y
 * claves de un solo uso— y **cada pieza va firmada por el dispositivo**, que el
 * servidor verifica antes de guardar nada: una sesión robada no basta para
 * publicar una clave ajena.
 *
 * Añadir un dispositivo más, cambiar la identidad de uno existente o reactivar
 * uno retirado exige además la contraseña; reponer claves no.
 */
export const PUT = route<typeof publishDeviceSchema, "user", { deviceId: string }>(
  {
    body: publishDeviceSchema,
    limit: { bucket: "device:publish", limit: 60, windowMs: 60 * 60 * 1000 },
  },
  async ({ user, body, params }) => {
    const deviceId = deviceIdSchema.parse(params.deviceId);
    // Sin clave de operador la instantánea no se firma y ningún cliente puede
    // verificar el dispositivo. Fallar aquí es mejor que publicar un aparato
    // que nunca va a poder abrir sesiones.
    if (!signingKey()) {
      throw new ApiError(
        503,
        "El directorio de claves no está firmado. Configura TRANSPARENCY_SIGNING_KEY antes de activar el cifrado v2.",
      );
    }
    const { password, code, ...bundle } = body;
    const { device, change } = await publishDevice(
      user.id,
      { deviceId, ...bundle },
      { password, code },
    );
    warn(user.id, change);
    // Se comprueba siempre: una reposición normal no cambia la hoja, pero si
    // la instantánea aún no incluía el estado actual (por ejemplo, un alta
    // anterior cuya firma falló), este es el momento de repararlo.
    try {
      ensureKeySnapshotForDevice(user.id, deviceId);
    } catch (error) {
      console.error("No se pudo firmar la instantánea del directorio:", error);
      throw new ApiError(
        503,
        "El dispositivo se publicó, pero no se pudo firmar su prueba del directorio. Reinténtalo.",
      );
    }
    return json({ device, change }, 200);
  },
);

/**
 * Baja lógica: deja de publicarse y pierde sus claves de un solo uso.
 *
 * Retirar el único dispositivo activo no pide contraseña: es la salida de quien
 * ha perdido el aparato y solo puede entrar desde otro sitio. Con más de uno
 * activo sí se reautentica, porque una sesión robada podría retirarlos todos y
 * dejar la mensajería cifrada sin claves. El aviso de seguridad se manda igual.
 */
export const DELETE = route<undefined, "user", { deviceId: string }>(
  { limit: { bucket: "device:revoke", limit: 30, windowMs: 24 * 60 * 60 * 1000 } },
  async ({ user, params, request }) => {
    const deviceId = deviceIdSchema.parse(params.deviceId);
    // Solo cuentan los activos: retirar el último no exige reautenticación.
    if (listDevices(user.id).length > 1) {
      const contentType = (request.headers.get("content-type") ?? "").toLowerCase();
      if (!contentType.includes("application/json")) {
        throw new ApiError(428, "Confirma tu contraseña para retirar un dispositivo.");
      }
      const { password, code } = accountDeviceRevokeSchema.parse(await readJson(request));
      const account = getUserWithPassword(user.email);
      if (
        !account ||
        !(await verifyPasswordWithLockout(user.id, account.passwordHash, password))
      ) {
        throw new ApiError(401, "La contraseña no es correcta.");
      }
      if (
        getTotpState(user.id).enabled &&
        !(await verifySecondFactorWithLockout(user.id, code ?? ""))
      ) {
        throw new ApiError(403, "El código de verificación no es válido o ha caducado.");
      }
    }
    const revoked = revokeDevice(user.id, deviceId);
    // La retirada es un cambio del directorio: sin una instantánea nueva, la
    // prueba que se sirve sigue diciendo `revoked:-`. Se comprueba incluso si
    // ya estaba retirada, para reparar un intento anterior que falló.
    let snapshotError: unknown = null;
    try {
      ensureKeySnapshotForDevice(user.id, deviceId);
    } catch (error) {
      snapshotError = error;
      console.error("No se pudo firmar la instantánea tras retirar el dispositivo:", error);
    }
    if (revoked) {
      notify({
        userId: user.id,
        type: "security",
        title: "Se ha retirado un dispositivo de cifrado",
        body: "Ese dispositivo ya no recibe claves nuevas. Si no has sido tú, cambia la contraseña.",
        link: "/u/" + user.id,
        private: true,
      });
    }
    if (snapshotError) {
      throw new ApiError(
        503,
        "El dispositivo se retiró, pero no se pudo firmar su prueba del directorio. Reinténtalo.",
      );
    }
    return json({ revoked }, 200);
  },
);
