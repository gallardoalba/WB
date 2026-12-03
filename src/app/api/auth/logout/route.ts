import { cookies } from "next/headers";
import { json, readJson } from "@/lib/api";
import { destroySession, SESSION_COOKIE } from "@/lib/auth";
import { removePushSubscription } from "@/lib/push";
import { logoutSchema } from "@/lib/validation";
import { assertSameOrigin } from "@/lib/throttle";
import { route } from "@/lib/route";

export const POST = route(
  { auth: "optional" },
  async ({ request, user }) => {
    assertSameOrigin(request);
    const body = await readJson(request).catch(() => ({}));
    const { endpoint } = logoutSchema.parse(body);
    const cookieStore = await cookies();
    const token = cookieStore.get(SESSION_COOKIE)?.value;
    // Antes de destruir la sesión: el endpoint solo se borra para su dueño.
    if (user && endpoint) removePushSubscription(user.id, endpoint);
    if (token) destroySession(token);
    cookieStore.delete(SESSION_COOKIE);
    return json({ ok: true });
  },
);
