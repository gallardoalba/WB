import { json } from "@/lib/api";
import { suggestionsForMiss } from "@/lib/search-suggestions";
import { catalogParamsSchema } from "@/lib/validation";
import { route } from "@/lib/route";

export const GET = route<undefined, "optional">(
  { auth: "optional", limit: { bucket: "catalog:suggestions", by: "ip", limit: 120, windowMs: 60_000 } },
  ({ request, user }) => {
    const url = new URL(request.url);
    const params = catalogParamsSchema.parse(Object.fromEntries(url.searchParams));
    return json({ suggestions: suggestionsForMiss(params, user?.id ?? null) });
  },
);
