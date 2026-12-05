import { json } from "@/lib/api";
import { ApiError } from "@/lib/errors";
import { publicWorkDetail } from "@/lib/public-api";
import { route } from "@/lib/route";

export const GET = route<undefined, "none", { id: string }>(
  { auth: "none", limit: { bucket: "public:work", by: "ip", limit: 240, windowMs: 60_000 } },
  ({ params }) => {
    const work = publicWorkDetail(params.id);
    if (!work) throw new ApiError(404, "Esa obra no existe.");
    return json(work, 200, {
      "cache-control": "public, max-age=60",
      "access-control-allow-origin": "*",
    });
  },
);
