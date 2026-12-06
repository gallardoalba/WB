import type { Metadata } from "next";
import { notFound } from "next/navigation";
import Link from "next/link";
import { BookOpen } from "lucide-react";

import { PageHeader, SiteShell } from "@/components/site-shell";
import { MetadataReportForm } from "@/components/metadata-report-form";
import { requirePageUser } from "@/lib/page-auth";
import { translate } from "@/lib/i18n";
import { getLocale } from "@/lib/i18n-server";
import { localePath } from "@/lib/locale";
import { getPublicWork } from "@/lib/repo";
import { alternatesFor } from "@/lib/seo";

export const instant = false;

type PageProps = { params: Promise<{ id: string }> };

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { id } = await params;
  const locale = await getLocale();
  const work = getPublicWork(id);
  return {
    title: work
      ? `${translate(locale, "Informar de un error en la ficha")}: ${work.title}`
      : translate(locale, "Este libro no está en el catálogo"),
    robots: { index: false, follow: false },
    alternates: work ? alternatesFor(locale, `/werk/${work.id}/melden`) : undefined,
  };
}

export default async function Page({ params }: PageProps) {
  const { id } = await params;
  const locale = await getLocale();
  const work = getPublicWork(id);
  if (!work) notFound();
  const user = await requirePageUser(`/werk/${work.id}/melden`);
  if (user.isAdmin) notFound();
  const t = (text: string) => translate(locale, text);

  return (
    <SiteShell user={user} section="obra" title={t("Informar de un error en la ficha")} rail={false}>
      <PageHeader
        title={t("Informar de un error en la ficha")}
        description={
          <>
            {t("Cuéntanos qué dato no es correcto y lo revisaremos.")}{" "}
            <Link className="text-link" href={localePath(locale, `/werk/${work.id}`)}>
              {t("Volver a la ficha")}
            </Link>
          </>
        }
      />
      <p className="metadata-report-work">
        <BookOpen size={16} aria-hidden="true" /> {work.title} — {work.author}
      </p>
      <MetadataReportForm bookId={work.id} />
    </SiteShell>
  );
}
