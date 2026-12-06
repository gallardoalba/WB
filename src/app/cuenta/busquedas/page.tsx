import type { Metadata } from "next";

import { PageHeader, SiteShell } from "@/components/site-shell";
import { SavedSearchesPanel } from "@/components/saved-searches-panel";
import { translate } from "@/lib/i18n";
import { getLocale } from "@/lib/i18n-server";
import { requirePageUser } from "@/lib/page-auth";
import { listSavedSearches } from "@/lib/repo/saved-searches";

export const instant = false;

export async function generateMetadata(): Promise<Metadata> {
  const locale = await getLocale();
  return {
    title: translate(locale, "Búsquedas guardadas"),
    robots: { index: false, follow: false },
    alternates: { canonical: "/cuenta/busquedas" },
  };
}

export default async function Page() {
  const user = await requirePageUser("/cuenta/busquedas");
  const locale = await getLocale();
  const t = (text: string) => translate(locale, text);
  const searches = listSavedSearches(user.id).map((search) => ({
    id: search.id,
    name: search.name,
    query: {
      q: search.query.q,
      category: search.query.category,
      language: search.query.language,
      tag: search.query.tag,
      radius: search.query.radius,
      city: search.query.city ?? "",
      condition: search.query.condition ?? "",
    },
    lastRunAt: search.lastRunAt,
  }));

  return (
    <SiteShell user={user} section="cuenta" title={t("Búsquedas guardadas")}>
      <PageHeader
        title={t("Búsquedas guardadas")}
        description={t("Guarda una búsqueda y recibe un aviso cuando aparezca un ejemplar.")}
      />
      <SavedSearchesPanel searches={searches} />
    </SiteShell>
  );
}
