import { json } from "@/lib/api";
import { ApiError } from "@/lib/errors";
import { removeBookIdentifier } from "@/lib/repo/identifiers";
import { route } from "@/lib/route";

export const DELETE = route<undefined, "admin", { id: string }>(
  { auth: "admin", limit: { bucket: "admin:identifier", limit: 120, windowMs: 60 * 60 * 1000 } },
  ({ params }) => {
    if (!removeBookIdentifier(params.id)) throw new ApiError(404, "Ese identificador no existe.");
    return json({ ok: true });
  },
);
