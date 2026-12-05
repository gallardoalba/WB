import { ogCardResponse } from "@/lib/og-card";
import { ogRateLimit } from "@/lib/og-limit";

/**
 * Tarjeta social de una obra.
 *
 * La imagen se pinta en `og-card.tsx` y se guarda en disco por versión de la
 * ficha: aquí solo se aplica la cuota y se delega. El mantenimiento usa el
 * mismo render para tenerlas listas antes de que alguien comparta el enlace.
 */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const limited = ogRateLimit(request);
  if (limited) return limited;

  const { id } = await params;
  return ogCardResponse(id, request);
}
