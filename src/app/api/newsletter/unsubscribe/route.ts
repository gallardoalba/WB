import { newsletterTokenSchema } from "@/lib/validation";
import { unsubscribeNewsletter } from "@/lib/repo/newsletter";
import { route } from "@/lib/route";

export const GET = route({ auth: "none" }, ({ request }) => {
  const token = new URL(request.url).searchParams.get("token") ?? "";
  const parsed = newsletterTokenSchema.safeParse({ token });
  const ok = parsed.success && unsubscribeNewsletter(parsed.data.token);
  return Response.redirect(
    new URL(`/newsletter?estado=${ok ? "baja" : "invalido"}`, request.url),
    303,
  );
});
