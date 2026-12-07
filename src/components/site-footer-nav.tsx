"use client";

import Link from "next/link";

import { localePath, type Locale } from "@/lib/locale";
import { FooterSeparator } from "./footer-sep";
import { useI18n } from "./i18n-provider";
import { MastodonLink } from "./mastodon-link";

/**
 * Enlaces del pie de página, iguales en el armazón de la aplicación —portada,
 * catálogo, estantería, tratos—, en el de las páginas internas y al final de la
 * documentación.
 *
 * Estaban duplicados en los dos armazones y por eso se separaron: el pie del
 * catálogo no tenía Ayuda, Barrierefreiheit, Novedades ni Estado del servicio.
 * Con una sola lista, añadir una página es un cambio, no dos.
 *
 * El boletín no va aquí: quien lo gestiona ya tiene sesión y lo encuentra en el
 * menú de cuenta, junto al resto de ajustes personales.
 *
 * «Descubrir todos los libros» no aparece: llevaba al catálogo, que es donde ya
 * se está, y la navegación principal ya tiene su entrada.
 */
const INFORMATION = [
  ["/datenschutz", "Privacidad"],
  ["/aviso-legal", "Aviso legal"],
  ["/projekt", "El proyecto"],
  ["/normas", "Normas"],
  ["/techdoc", "Documentación"],
  ["/hilfe", "Ayuda"],
  ["/barrierefreiheit", "Barrierefreiheit"],
  ["/was-ist-neu", "Novedades"],
  ["/status", "Estado del servicio"],
] as const;

const COMMUNITY = [
  ["/lectores", "Lectores"],
  ["/listas", "Listas"],
] as const;

export function SiteFooterNav({
  locale,
  signedIn,
}: {
  locale: Locale;
  signedIn: boolean;
}) {
  const { t } = useI18n();
  const href = (path: string) => localePath(locale, path);
  // El punto va dentro del enlace al que sigue: así no puede quedarse solo al
  // principio de una línea cuando el pie envuelve en pantallas estrechas.
  // `trailing` deja el punto también tras el último enlace, para el grupo que
  // continúa (información → Mastodon); el de la comunidad cierra sin punto.
  const render = (
    items: ReadonlyArray<readonly [string, string]>,
    trailing: boolean,
  ) =>
    items.map(([path, label], index) => (
      <Link key={path} href={href(path)}>
        {t(label)}
        {(trailing || index < items.length - 1) && <FooterSeparator />}
      </Link>
    ));

  return (
    <>
      {signedIn && (
        <nav className="footer-links" aria-label={t("Secciones de la comunidad")}>
          {render(COMMUNITY, false)}
        </nav>
      )}
      {/* Sin sesión también: la privacidad hay que poder leerla antes de crear
          la cuenta y la documentación técnica antes de desplegar la instancia. */}
      <nav
        className="footer-links legal-links"
        aria-label={t("Información y documentación")}
      >
        {render(INFORMATION, true)}
        <MastodonLink />
      </nav>
    </>
  );
}
