import type { Metadata } from "next";
import { connection } from "next/server";

import { PageHeader, SiteShell } from "@/components/site-shell";
import { getSessionUser } from "@/lib/auth";
import { readBuildInfo, shortCommit } from "@/lib/build-info";
import { getDb } from "@/lib/db";
import { SCHEMA_VERSION } from "@/lib/db/schema";
import { translate } from "@/lib/i18n";
import { getLocale } from "@/lib/i18n-server";
import { jobStats } from "@/lib/jobs";

export const instant = false;

export async function generateMetadata(): Promise<Metadata> {
  const locale = await getLocale();
  return {
    title: translate(locale, "Estado del servicio"),
    robots: { index: false, follow: false },
    alternates: { canonical: "/status" },
  };
}

export default async function Page() {
  await connection();
  const locale = await getLocale();
  const user = await getSessionUser();
  const t = (text: string) => translate(locale, text);
  const build = readBuildInfo();
  let database = false;
  try {
    getDb().prepare("SELECT 1").get();
    database = true;
  } catch {
    database = false;
  }
  const mail = jobStats("mail");
  const jobs = { pending: mail.pending ?? 0, failed: mail.failed ?? 0 };

  return (
    <SiteShell user={user} section="cuenta" title={t("Estado del servicio")}>
      <PageHeader
        title={t("Estado del servicio")}
        description={t("Comprobaciones técnicas sin datos personales.")}
      />
      <dl className="detail-facts">
        <div>
          <dt>{t("Servicio")}</dt>
          <dd>ok</dd>
        </div>
        <div>
          <dt>{t("Base de datos")}</dt>
          <dd>{database ? "ok" : "error"}</dd>
        </div>
        <div>
          <dt>{t("Versión del esquema")}</dt>
          <dd>{SCHEMA_VERSION}</dd>
        </div>
        <div>
          <dt>Commit</dt>
          <dd>{build.commit ? shortCommit(build.commit) : "—"}</dd>
        </div>
        <div>
          <dt>{t("Correos pendientes")}</dt>
          <dd>{jobs.pending}</dd>
        </div>
        <div>
          <dt>{t("Correos fallidos")}</dt>
          <dd>{jobs.failed}</dd>
        </div>
      </dl>
    </SiteShell>
  );
}
