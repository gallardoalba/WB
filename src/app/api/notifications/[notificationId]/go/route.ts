import { NextResponse } from "next/server";

import { notificationTarget } from "@/lib/repo";
import { route } from "@/lib/route";
import { siteUrl } from "@/lib/site";

type Params = { notificationId: string };

/**
 * Enlace opaco de los avisos que salen por correo o push.
 *
 * El proveedor de correo y el servicio de push solo ven `ntf_…`: el destino
 * real (un perfil, un intercambio, una conversación) no sale de aquí. El
 * testigo es aleatorio y no se registra en claro (las rutas van por plantilla);
 * el destino sigue siendo una página interna que pide sesión para cualquier
 * acción sensible.
 */
export const GET = route<undefined, "none", Params>(
  { auth: "none" },
  ({ params, request }) => {
    const stored = notificationTarget(params.notificationId);
    const base = new URL(siteUrl());
    // Solo destinos internos: el valor viene de la base, pero `//otro.sitio` o
    // `/\otro.sitio` (que el parser de URL convierte en externo) serían un
    // redireccionamiento abierto. La comprobación que vale es el origen final,
    // no solo el primer carácter.
    const candidatePath =
      stored && stored.startsWith("/") && !stored.startsWith("//") ? stored : "/cuenta";
    let destination: URL;
    try {
      const candidate = new URL(candidatePath, base);
      destination = candidate.origin === base.origin ? candidate : new URL("/cuenta", base);
    } catch {
      destination = new URL("/cuenta", base);
    }
    const lang = new URL(request.url).searchParams.get("lang");
    if (lang) destination.searchParams.set("lang", lang);

    const response = NextResponse.redirect(destination, 302);
    response.headers.set("cache-control", "no-store");
    // El `ntf_…` no debe viajar como Referer a la página de destino.
    response.headers.set("referrer-policy", "no-referrer");
    return response;
  },
);
