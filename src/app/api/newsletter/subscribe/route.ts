import { json } from "@/lib/api";
import { subscribeNewsletter } from "@/lib/repo/newsletter";
import { newsletterSubscribeSchema } from "@/lib/validation";
import { route } from "@/lib/route";

export const POST = route(
  {
    auth: "optional",
    body: newsletterSubscribeSchema,
    limit: { bucket: "newsletter:subscribe", by: "ip", limit: 5, windowMs: 60 * 60 * 1000 },
  },
  ({ user, body }) => {
    const status = subscribeNewsletter(body.email, user?.id ?? null);
    return json({ status });
  },
);
