import type { Metadata } from "next";
import { TechnicalDoc } from "@/components/technical-doc";
import { getLocale } from "@/lib/i18n-server";
import { alternatesFor } from "@/lib/seo";
import { whatsNewDocument } from "@/lib/service-docs";

export const instant = false;

export async function generateMetadata(): Promise<Metadata> {
  const locale = await getLocale();
  return {
    title: whatsNewDocument(locale).title,
    alternates: alternatesFor(locale, "/was-ist-neu"),
  };
}

export default async function Page() {
  const locale = await getLocale();
  return <TechnicalDoc locale={locale} document={whatsNewDocument(locale)} />;
}
