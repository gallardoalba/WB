import { invalidatePublicData } from "@/lib/revalidate";
import { cookies } from "next/headers";
import { json, readJson } from "@/lib/api";
import { SESSION_COOKIE, sessionCookieOptions } from "@/lib/auth";
import { ApiError } from "@/lib/errors";
import {
  deleteAccount,
  getTotpState,
  getUserWithPassword,
  verifyPasswordWithLockout,
  verifySecondFactorWithLockout,
} from "@/lib/repo";
import { createKeySnapshot } from "@/lib/transparency";
import { deleteAccountSchema } from "@/lib/validation";
import { route } from "@/lib/route";

export const POST = route(
  { limit: { bucket: "account:delete", limit: 3, windowMs: 60 * 60 * 1000 } },
  async ({ request, user }) => {
    const { password, code } = deleteAccountSchema.parse(await readJson(request));
    const account = getUserWithPassword(user.email);
    if (!account || !(await verifyPasswordWithLockout(user.id, account.passwordHash, password))) {
      throw new ApiError(401, "La contraseña no es correcta.");
    }
    // El borrado es irreversible: con 2FA activo no basta una sesión robada y
    // la contraseña, hace falta también el segundo factor.
    if (getTotpState(user.id).enabled && !(await verifySecondFactorWithLockout(user.id, code ?? ""))) {
      throw new ApiError(403, "El código de verificación no es válido o ha caducado.");
    }

    deleteAccount(user.id);
    // El borrado deja líneas de retirada en el directorio; una instantánea
    // nueva las incluye para que las pruebas no sigan viendo las claves de una
    // cuenta que ya no existe.
    try {
      createKeySnapshot();
    } catch (error) {
      console.error("No se pudo firmar la instantánea tras borrar la cuenta:", error);
    }
    (await cookies()).set(SESSION_COOKIE, "", { ...sessionCookieOptions(), maxAge: 0 });
    invalidatePublicData();
    return json({ ok: true });
  },
);
