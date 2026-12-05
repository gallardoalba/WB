import type { Metadata } from "next";
import { TechnicalDoc } from "@/components/technical-doc";
import { getLocale } from "@/lib/i18n-server";
import { alternatesFor } from "@/lib/seo";
import { accessibilityDocument } from "@/lib/service-docs";

export const instant = false;

export async function generateMetadata(): Promise<Metadata> {
  const locale = await getLocale();
  return {
    title: accessibilityDocument(locale).title,
    alternates: alternatesFor(locale, "/barrierefreiheit"),
  };
}

export default async function Page() {
  const locale = await getLocale();
  return <TechnicalDoc locale={locale} document={accessibilityDocument(locale)} />;
}
