import { json } from "@/lib/api";
import { publicWorksPage } from "@/lib/public-api";
import { route } from "@/lib/route";
import { publicWorksQuerySchema } from "@/lib/validation";

export const GET = route<undefined, "none">(
  { auth: "none", limit: { bucket: "public:works", by: "ip", limit: 120, windowMs: 60_000 } },
  ({ request }) => {
    const url = new URL(request.url);
    const query = publicWorksQuerySchema.parse(Object.fromEntries(url.searchParams));
    return json(
      publicWorksPage({
        limit: query.limit ?? 50,
        offset: query.offset ?? 0,
      }),
      200,
      { "cache-control": "no-store", "access-control-allow-origin": "*" },
    );
  },
);
