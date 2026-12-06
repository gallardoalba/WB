import type { Metadata } from "next";
import { connection } from "next/server";
import { notFound } from "next/navigation";
import Link from "next/link";
import { ChevronLeft, ChevronRight } from "lucide-react";

import { AdminMetadataReports } from "@/components/admin-metadata-reports";
import { PageHeader, SiteShell } from "@/components/site-shell";
import { translate } from "@/lib/i18n";
import { getLocale } from "@/lib/i18n-server";
import { requirePageUser } from "@/lib/page-auth";
import { getPublicWork, getTotpState } from "@/lib/repo";
import { localePath } from "@/lib/locale";
import { countMetadataReports, listMetadataReports } from "@/lib/repo/metadata-reports";

export const instant = false;

export async function generateMetadata(): Promise<Metadata> {
  const locale = await getLocale();
  return {
    title: translate(locale, "Informes de metadatos"),
    robots: { index: false, follow: false },
  };
}

type PageProps = { searchParams: Promise<{ page?: string }> };

export default async function Page({ searchParams }: PageProps) {
  await connection();
  const user = await requirePageUser("/admin/metadatos");
  if (!user.isAdmin) notFound();
  if (process.env.NODE_ENV === "production" && !getTotpState(user.id).enabled) notFound();

  const locale = await getLocale();
  const t = (text: string, vars?: Record<string, string | number>) => translate(locale, text, vars);
  const raw = await searchParams;
  const requestedPage = Math.max(1, Number.parseInt(raw.page ?? "1", 10) || 1);
  const pageSize = 25;
  const total = countMetadataReports("open");
  const lastPage = Math.max(1, Math.ceil(total / pageSize));
  const page = Math.min(requestedPage, lastPage);
  const reports = listMetadataReports("open", pageSize, (page - 1) * pageSize).map((report) => ({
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
        description={t(
          "Abre la ficha para comprobar el dato y después resuelve o descarta el informe.",
        )}
        aside={<span className="shelf-count">{t("{n} pendientes", { n: total })}</span>}
      />
      <AdminMetadataReports reports={reports} />
      {lastPage > 1 && (
        <nav className="pager" aria-label={t("Paginación")}>
          {page > 1 ? (
            <Link
              className="secondary-button small"
              href={`${localePath(locale, "/admin/metadatos")}?page=${page - 1}`}
            >
              <ChevronLeft size={15} /> {t("Anterior")}
            </Link>
          ) : (
            <span className="secondary-button small is-disabled" aria-disabled="true">
              <ChevronLeft size={15} /> {t("Anterior")}
            </span>
          )}
          <span>{t("Página {page} de {total}", { page, total: lastPage })}</span>
          {page < lastPage ? (
            <Link
              className="secondary-button small"
              href={`${localePath(locale, "/admin/metadatos")}?page=${page + 1}`}
            >
              {t("Siguiente")} <ChevronRight size={15} />
            </Link>
          ) : (
            <span className="secondary-button small is-disabled" aria-disabled="true">
              {t("Siguiente")} <ChevronRight size={15} />
            </span>
          )}
        </nav>
      )}
    </SiteShell>
  );
}
