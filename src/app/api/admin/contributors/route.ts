import { json } from "@/lib/api";
import { ApiError } from "@/lib/errors";
import {
  addBookContributor,
  findOrCreateEntity,
  listBookContributors,
} from "@/lib/repo/identifiers";
import { adminContributorSchema } from "@/lib/validation";
import { route } from "@/lib/route";

export const GET = route({ auth: "admin" }, ({ request }) => {
  const bookId = new URL(request.url).searchParams.get("bookId");
  if (!bookId) throw new ApiError(422, "Falta el id de la obra.");
  return json({ contributors: listBookContributors(bookId) });
});

export const POST = route(
  {
    auth: "admin",
    body: adminContributorSchema,
    limit: { bucket: "admin:contributor", limit: 120, windowMs: 60 * 60 * 1000 },
  },
  ({ body }) => {
    const entityId = findOrCreateEntity({
      kind: body.kind,
      name: body.name,
      wikidataId: body.wikidataId,
      gndId: body.gndId,
      orcid: body.orcid,
      isni: body.isni,
    });
    addBookContributor(body.bookId, entityId, body.role, body.position);
    return json({ contributors: listBookContributors(body.bookId) }, 201);
  },
);
