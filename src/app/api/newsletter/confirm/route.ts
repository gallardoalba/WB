import { newsletterTokenSchema } from "@/lib/validation";
import { confirmNewsletter } from "@/lib/repo/newsletter";
import { route } from "@/lib/route";

export const GET = route({ auth: "none" }, ({ request }) => {
  const token = new URL(request.url).searchParams.get("token") ?? "";
  const parsed = newsletterTokenSchema.safeParse({ token });
  const ok = parsed.success && confirmNewsletter(parsed.data.token);
  return Response.redirect(
    new URL(`/newsletter?estado=${ok ? "confirmado" : "invalido"}`, request.url),
    303,
  );
});
