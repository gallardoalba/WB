import { json } from "@/lib/api";
import { publicWorksPage } from "@/lib/public-api";
import { route } from "@/lib/route";

export const GET = route<undefined, "none">(
  { auth: "none", limit: { bucket: "public:works", by: "ip", limit: 120, windowMs: 60_000 } },
  ({ request }) => {
    const url = new URL(request.url);
    return json(
      publicWorksPage({
        limit: Number(url.searchParams.get("limit") ?? 50),
        offset: Number(url.searchParams.get("offset") ?? 0),
      }),
      200,
      { "cache-control": "public, max-age=60", "access-control-allow-origin": "*" },
    );
  },
);
