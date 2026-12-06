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
    title: translate(locale, "Darte de baja del boletín"),
    robots: { index: false, follow: false },
  };
}

export default async function Page({ searchParams }: Props) {
  const locale = await getLocale();
  const user = await getSessionUser();
  const t = (text: string) => translate(locale, text);
  const { token } = await searchParams;
  return (
    <SiteShell user={user} section="cuenta" title={t("Darte de baja del boletín")}>
      <PageHeader
        title={t("Darte de baja del boletín")}
        description={t("Dejaremos de enviarte el boletín. No hace falta ningún otro paso.")}
      />
      {token ? (
        <NewsletterAction mode="unsubscribe" token={token} />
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
