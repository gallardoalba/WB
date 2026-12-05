import { json } from "@/lib/api";
import { ApiError } from "@/lib/errors";
import { deleteSavedSearch } from "@/lib/repo/saved-searches";
import { route } from "@/lib/route";

export const DELETE = route<undefined, "user", { id: string }>(
  { limit: { bucket: "saved-search:delete", limit: 40, windowMs: 24 * 60 * 60 * 1000 } },
  ({ user, params }) => {
    if (!deleteSavedSearch(user.id, params.id)) {
      throw new ApiError(404, "Esa búsqueda no existe.");
    }
    return json({ ok: true });
  },
);
