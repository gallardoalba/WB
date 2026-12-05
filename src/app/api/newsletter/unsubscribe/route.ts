import { json } from "@/lib/api";
import { unsubscribeNewsletter } from "@/lib/repo/newsletter";
import { newsletterTokenSchema } from "@/lib/validation";
import { route } from "@/lib/route";

export const POST = route(
  {
    auth: "none",
    body: newsletterTokenSchema,
    limit: { bucket: "newsletter:unsubscribe", by: "ip", limit: 20, windowMs: 60 * 60 * 1000 },
  },
  ({ body }) => json({ ok: unsubscribeNewsletter(body.token) }),
);
