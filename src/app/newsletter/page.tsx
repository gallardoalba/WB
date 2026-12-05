import type { Metadata } from "next";

import { PageHeader, SiteShell } from "@/components/site-shell";
import { NewsletterForm } from "@/components/newsletter-form";
import { getSessionUser } from "@/lib/auth";
import { translate } from "@/lib/i18n";
import { getLocale } from "@/lib/i18n-server";

export const instant = false;

type Props = { searchParams: Promise<{ estado?: string }> };

export async function generateMetadata(): Promise<Metadata> {
  const locale = await getLocale();
  return {
    title: translate(locale, "Boletín"),
    robots: { index: false, follow: false },
    alternates: { canonical: "/newsletter" },
  };
}

export default async function Page({ searchParams }: Props) {
  const locale = await getLocale();
  const user = await getSessionUser();
  const t = (text: string) => translate(locale, text);
  const { estado } = await searchParams;
  const message =
    estado === "confirmado"
      ? t("Suscripción confirmada.")
      : estado === "baja"
        ? t("Baja completada.")
        : estado === "invalido"
          ? t("El enlace no es válido o ha caducado.")
          : null;

  return (
    <SiteShell user={user} section="cuenta" title={t("Boletín")}>
      <PageHeader
        title={t("Boletín")}
        description={t("Novedades del catálogo y de la comunidad, sin seguimiento ni publicidad.")}
      />
      {message && <p role="status">{message}</p>}
      <NewsletterForm />
    </SiteShell>
  );
}
