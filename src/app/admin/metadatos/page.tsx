import type { Metadata } from "next";
import { connection } from "next/server";
import { notFound } from "next/navigation";

import { AdminMetadataReports } from "@/components/admin-metadata-reports";
import { PageHeader, SiteShell } from "@/components/site-shell";
import { translate } from "@/lib/i18n";
import { getLocale } from "@/lib/i18n-server";
import { requirePageUser } from "@/lib/page-auth";
import { getPublicWork, getTotpState } from "@/lib/repo";
import { listMetadataReports } from "@/lib/repo/metadata-reports";

export const instant = false;

export async function generateMetadata(): Promise<Metadata> {
  const locale = await getLocale();
  return {
    title: translate(locale, "Informes de metadatos"),
    robots: { index: false, follow: false },
  };
}

export default async function Page() {
  await connection();
  const user = await requirePageUser("/admin/metadatos");
  if (!user.isAdmin) notFound();
  if (process.env.NODE_ENV === "production" && !getTotpState(user.id).enabled) notFound();

  const locale = await getLocale();
  const t = (text: string) => translate(locale, text);
  const reports = listMetadataReports("open").map((report) => ({
    id: report.id,
    bookId: report.bookId,
    bookTitle: getPublicWork(report.bookId)?.title ?? report.bookId,
    reason: report.reason,
    details: report.details,
    createdAt: report.createdAt,
  }));

  return (
    <SiteShell user={user} section="admin" title={t("Informes de metadatos")}>
      <PageHeader
        title={t("Informes de metadatos")}
        description={t("Corrige títulos, autorías, portadas o ISBN desde la cola de revisión.")}
      />
      <AdminMetadataReports reports={reports} />
    </SiteShell>
  );
}
