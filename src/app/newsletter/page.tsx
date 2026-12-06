import type { Metadata } from "next";
import Link from "next/link";

import { PageHeader, SiteShell } from "@/components/site-shell";
import { NewsletterForm } from "@/components/newsletter-form";
import { getSessionUser } from "@/lib/auth";
import { translate } from "@/lib/i18n";
import { getLocale } from "@/lib/i18n-server";
import { localePath } from "@/lib/locale";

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

      {message && (
        <p className="newsletter-message" role="status">
          {message}
        </p>
      )}

      <div className="newsletter-layout">
        <section className="newsletter-notes" aria-labelledby="newsletter-notes-title">
          <p className="newsletter-kicker">{t("Novedades del proyecto")}</p>
          <h2 id="newsletter-notes-title">{t("Qué recibirás")}</h2>
          <ul className="newsletter-list">
            <li>{t("Un resumen de novedades del catálogo y de la comunidad.")}</li>
            <li>{t("Enlaces directos a las fichas y a las novedades del proyecto.")}</li>
            <li>{t("Sin seguimiento, sin publicidad y sin cesión para otros fines.")}</li>
          </ul>
          <p className="newsletter-note">
            {t("Solo enviamos a direcciones que hayan confirmado la suscripción.")}{" "}
            <Link className="text-link" href={localePath(locale, "/datenschutz")}>
              {t("Privacidad")}
            </Link>
          </p>
        </section>

        <section className="newsletter-card" aria-labelledby="newsletter-form-title">
          <h2 id="newsletter-form-title">{t("Suscríbete")}</h2>
          <p className="muted">
            {t("Te enviaremos un correo para confirmar la suscripción. Hasta que no lo confirmes, no recibirás el boletín.")}
          </p>
          <NewsletterForm />
        </section>
      </div>
    </SiteShell>
  );
}
