import type { Metadata } from "next";
import Link from "next/link";

import { PageHeader, SiteShell } from "@/components/site-shell";
import { NewsletterAction } from "@/components/newsletter-action";
import { getSessionUser } from "@/lib/auth";
import { translate } from "@/lib/i18n";
import { getLocale } from "@/lib/i18n-server";
import { localePath } from "@/lib/locale";

export const instant = false;

type Props = { searchParams: Promise<{ token?: string }> };

export async function generateMetadata(): Promise<Metadata> {
  const locale = await getLocale();
  return {
    title: translate(locale, "Confirmar suscripción"),
    robots: { index: false, follow: false },
  };
}

export default async function Page({ searchParams }: Props) {
  const locale = await getLocale();
  const user = await getSessionUser();
  const t = (text: string) => translate(locale, text);
  const { token } = await searchParams;
  return (
    <SiteShell user={user} section="cuenta" title={t("Confirmar suscripción")}>
      <PageHeader
        title={t("Confirmar suscripción")}
        description={t(
          "Al confirmar, empezarás a recibir el boletín. Puedes darte de baja en cualquier momento.",
        )}
      />
      {token ? (
        <NewsletterAction mode="confirm" token={token} />
      ) : (
        <div className="form-card">
          <p className="form-error" role="alert">
            {t("El enlace no es válido o ha caducado.")}
          </p>
          <Link className="secondary-button small" href={localePath(locale, "/newsletter")}>
            {t("Volver al boletín")}
          </Link>
        </div>
      )}
    </SiteShell>
  );
}
