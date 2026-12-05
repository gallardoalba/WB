import { json } from "@/lib/api";
import { ApiError } from "@/lib/errors";
import {
  addBookIdentifier,
  listBookIdentifiers,
} from "@/lib/repo/identifiers";
import { adminIdentifierSchema } from "@/lib/validation";
import { route } from "@/lib/route";

export const GET = route({ auth: "admin" }, ({ request }) => {
  const bookId = new URL(request.url).searchParams.get("bookId");
  if (!bookId) throw new ApiError(422, "Falta el id de la obra.");
  return json({ identifiers: listBookIdentifiers(bookId) });
});

export const POST = route(
  {
    auth: "admin",
    body: adminIdentifierSchema,
    limit: { bucket: "admin:identifier", limit: 120, windowMs: 60 * 60 * 1000 },
  },
  ({ body }) =>
    json(
      {
        identifier: addBookIdentifier(body.bookId, {
          scheme: body.scheme,
          value: body.value,
          url: body.url,
          source: body.source,
        }),
      },
      201,
    ),
);
