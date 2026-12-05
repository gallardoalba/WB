import { json } from "@/lib/api";
import { catalogFacets } from "@/lib/facets";
import { catalogParamsSchema } from "@/lib/validation";
import { route } from "@/lib/route";

export const GET = route<undefined, "none">(
  { auth: "none", limit: { bucket: "catalog:facets", by: "ip", limit: 120, windowMs: 60_000 } },
  ({ request }) => {
    const url = new URL(request.url);
    const params = catalogParamsSchema.parse(Object.fromEntries(url.searchParams));
    return json({ facets: catalogFacets(null, params) });
  },
);
