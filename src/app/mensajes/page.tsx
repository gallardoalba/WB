import type { Metadata } from "next";
import Link from "next/link";

import { PageHeader, SiteShell } from "@/components/site-shell";
import { translate } from "@/lib/i18n";
import { getLocale } from "@/lib/i18n-server";
import { localePath } from "@/lib/locale";
import { requirePageUser } from "@/lib/page-auth";
import { allowPageView } from "@/lib/page-throttle";
import { listDirectThreads } from "@/lib/repo";
import { formatWhen } from "@/lib/text";

export const instant = false;

export async function generateMetadata(): Promise<Metadata> {
  const locale = await getLocale();
  return {
    title: translate(locale, "Mensajes directos"),
    description: translate(locale, "Conversaciones privadas con otras personas."),
    alternates: { canonical: "/mensajes" },
    robots: { index: false, follow: false },
  };
}

/**
 * Bandeja de mensajes directos.
 *
 * Existe para que el aviso de un mensaje nuevo no tenga que guardar el id de
 * quien escribe: el aviso enlaza aquí y esta página resuelve el nombre del otro
 * lado a partir de la sesión, no de la fila de `notifications`.
 */
export default async function Page() {
  const user = await requirePageUser("/mensajes");
  const locale = await getLocale();
  const t = (text: string) => translate(locale, text);

  if (!(await allowPageView(120, 60_000, user.id))) {
    return (
      <SiteShell user={user} section="cuenta" title={t("Mensajes directos")}>
        <div className="page-shell">
          <h1>{t("Demasiadas peticiones")}</h1>
          <p className="empty-note">{t("Espera un minuto antes de volver a cargar la cuenta.")}</p>
          <a href="/mensajes" className="secondary-button small">
            {t("Reintentar")}
          </a>
        </div>
      </SiteShell>
    );
  }

  const threads = listDirectThreads(user.id);

  return (
    <SiteShell user={user} section="cuenta" title={t("Mensajes directos")}>
      <PageHeader title={t("Mensajes directos")} />
      <div className="page-shell">
        {threads.length === 0 ? (
          <p className="empty-note">
            {t("Todavía no hay conversaciones. Abre la primera desde la ficha de cualquier libro.")}
          </p>
        ) : (
          <ul className="exchange-list">
            {threads.map((thread) => (
              <li key={thread.id} className="exchange-row">
                <div>
                  <p>
                    <strong>{thread.peer.name}</strong>
                    {thread.unread > 0 && (
                      <span className="dm-badge">{thread.unread}</span>
                    )}
                  </p>
                  <p className="form-hint">
                    {formatWhen(thread.lastMessageAt ?? thread.createdAt, locale)}
                  </p>
                </div>
                <Link
                  href={localePath(locale, `/u/${thread.peer.id}?dm=1`)}
                  className="secondary-button small"
                >
                  {t("Abrir")}
                </Link>
              </li>
            ))}
          </ul>
        )}
      </div>
    </SiteShell>
  );
}
