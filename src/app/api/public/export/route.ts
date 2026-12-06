import { ApiError } from "@/lib/errors";
import { publicWorksCsv, publicWorksExport } from "@/lib/public-api";
import { route } from "@/lib/route";
import { publicExportQuerySchema } from "@/lib/validation";

export const GET = route<undefined, "none">(
  { auth: "none", limit: { bucket: "public:export", by: "ip", limit: 30, windowMs: 60_000 } },
  ({ request }) => {
    const url = new URL(request.url);
    const format = url.searchParams.get("format") ?? "json";
    if (format !== "json" && format !== "csv") {
      throw new ApiError(400, "El formato debe ser json o csv.");
    }
    const query = publicExportQuerySchema.parse(Object.fromEntries(url.searchParams));
    const page = publicWorksExport({
      limit: query.limit,
      offset: query.offset,
    });
    const headers = {
      "cache-control": "no-store",
      "access-control-allow-origin": "*",
      "x-total-count": String(page.total),
      "x-limit": String(page.limit),
      "x-offset": String(page.offset),
      "access-control-expose-headers": "X-Total-Count, X-Limit, X-Offset",
    };
    if (format === "csv") {
      return new Response(publicWorksCsv(page.works), {
        headers: {
          ...headers,
          "content-type": "text/csv; charset=utf-8",
          "content-disposition": 'attachment; filename="wanderbibliothek-katalog.csv"',
        },
      });
    }
    return Response.json(page, { headers });
  },
);
