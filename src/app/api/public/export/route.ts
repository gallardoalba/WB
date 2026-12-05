import { publicWorksCsv, publicWorksPage } from "@/lib/public-api";
import { route } from "@/lib/route";

export const GET = route<undefined, "none">(
  { auth: "none", limit: { bucket: "public:export", by: "ip", limit: 30, windowMs: 60_000 } },
  ({ request }) => {
    const format = new URL(request.url).searchParams.get("format") ?? "json";
    if (format === "csv") {
      return new Response(publicWorksCsv(), {
        headers: {
          "content-type": "text/csv; charset=utf-8",
          "content-disposition": 'attachment; filename="wanderbibliothek-katalog.csv"',
          "cache-control": "public, max-age=300",
          "access-control-allow-origin": "*",
        },
      });
    }
    return Response.json(publicWorksPage({ limit: 100, offset: 0 }), {
      headers: {
        "cache-control": "public, max-age=300",
        "access-control-allow-origin": "*",
      },
    });
  },
);
