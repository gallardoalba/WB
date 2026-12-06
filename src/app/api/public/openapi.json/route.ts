import { PUBLIC_OPENAPI } from "@/lib/public-api";
import { route } from "@/lib/route";

export const GET = route({ auth: "none" }, () =>
  Response.json(PUBLIC_OPENAPI, {
    headers: { "cache-control": "public, max-age=3600", "access-control-allow-origin": "*" },
  }),
);
