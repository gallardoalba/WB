import type { Metadata } from "next";
import { TechnicalDoc } from "@/components/technical-doc";
import { BRAND } from "@/lib/brand";
import { translate } from "@/lib/i18n";
import { getLocale, getSocialLocale } from "@/lib/i18n-server";
import { alternatesFor } from "@/lib/seo";
import { socialMetadata } from "@/lib/social";
import { legalConfig } from "@/lib/legal";
import { projectDocument } from "@/lib/project";

export const instant = false;

export async function generateMetadata(): Promise<Metadata> {
  const locale = await getLocale();
  const socialLocale = await getSocialLocale();
  return {
    title: translate(locale, "El proyecto"),
    description: translate(
      locale,
      "Qué es Wanderbibliothek, por qué existe y qué hay detrás: una biblioteca comunitaria y sin ánimo de lucro, con el código abierto, la privacidad y la descentralización como decisiones de diseño.",
    ),
    alternates: alternatesFor(locale, "/projekt"),
    ...socialMetadata({
      locale: socialLocale,
      path: "/projekt",
      title: `${translate(socialLocale, "El proyecto")} | ${BRAND}`,
      description: translate(
        socialLocale,
        "Qué es Wanderbibliothek, por qué existe y qué hay detrás: una biblioteca comunitaria y sin ánimo de lucro, con el código abierto, la privacidad y la descentralización como decisiones de diseño.",
      ),
      type: "website",
    }),
  };
}

/**
 * «Über das Projekt»: la página que explica el sitio a quien llega desde fuera.
 *
 * Comparte renderizador y estilos con la documentación técnica, pero habla del
 * proyecto, no del código: qué es, por qué existe, que no tiene ánimo de lucro
 * y qué demuestra.
 */
export default async function Page() {
  const locale = await getLocale();
  const { contact } = legalConfig();
  return <TechnicalDoc locale={locale} document={projectDocument(locale, contact)} />;
}
