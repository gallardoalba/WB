import type { Metadata } from "next";
import { TechnicalDoc } from "@/components/technical-doc";
import { BRAND } from "@/lib/brand";
import { getLocale, getSocialLocale } from "@/lib/i18n-server";
import { alternatesFor } from "@/lib/seo";
import { socialMetadata } from "@/lib/social";
import { translate } from "@/lib/i18n";
import { technicalDocument } from "@/lib/technical";

export const instant = false;

export async function generateMetadata(): Promise<Metadata> {
  const locale = await getLocale();
  const socialLocale = await getSocialLocale();
  return {
    title: translate(locale, "Documentación técnica"),
    description: translate(
      locale,
      "Arquitectura, rutas, datos, seguridad y operación de Wanderbibliothek.",
    ),
    alternates: alternatesFor(locale, "/techdoc"),
    ...socialMetadata({
      locale: socialLocale,
      path: "/techdoc",
      title: `${translate(socialLocale, "Documentación técnica")} | ${BRAND}`,
      description: translate(
        socialLocale,
        "Arquitectura, rutas, datos, seguridad y operación de Wanderbibliothek.",
      ),
      type: "website",
    }),
  };
}

export default async function Page() {
  const locale = await getLocale();
  return <TechnicalDoc locale={locale} document={technicalDocument(locale)} />;
}
