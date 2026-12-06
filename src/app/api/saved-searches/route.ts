import { json } from "@/lib/api";
import { createSavedSearch, listSavedSearches } from "@/lib/repo/saved-searches";
import { catalogParamsSchema, savedSearchSchema } from "@/lib/validation";
import { route } from "@/lib/route";

export const GET = route({ auth: "user" }, ({ user }) =>
  json({ searches: listSavedSearches(user.id) }),
);

export const POST = route(
  {
    body: savedSearchSchema,
    limit: { bucket: "saved-search:create", limit: 20, windowMs: 24 * 60 * 60 * 1000 },
  },
  ({ user, body }) =>
    json(
      {
        search: createSavedSearch(user.id, {
          name: body.name,
          query: catalogParamsSchema.parse(body.query),
        }),
      },
      201,
    ),
);
