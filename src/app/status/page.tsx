import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { connection } from "next/server";

import { LocaleSwitcher } from "@/components/locale-switcher";
import { ThemeToggle } from "@/components/theme-toggle";
import { getSessionUser } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { translate } from "@/lib/i18n";
import { getLocale } from "@/lib/i18n-server";
import { jobStats, type JobStats } from "@/lib/jobs";
import { localePath } from "@/lib/locale";
import { mailHealth, serviceVerdict } from "@/lib/service-status";

export const instant = false;

export async function generateMetadata(): Promise<Metadata> {
  const locale = await getLocale();
  return {
    title: translate(locale, "Estado del servicio"),
    robots: { index: false, follow: false },
    alternates: { canonical: "/status" },
  };
}

const CLOCK = {
  es: new Intl.DateTimeFormat("es-ES", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/Berlin" }),
  de: new Intl.DateTimeFormat("de-DE", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/Berlin" }),
  en: new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/Berlin" }),
} as const;

const EMPTY: JobStats = { pending: 0, running: 0, failed: 0, failed24h: 0, overdueMinutes: 0, lastError: null };

/**
 * Estado de la instancia, sin el armazón de la aplicación.
 *
 * Es una página de consulta —«¿esto está funcionando?»—, así que usa el mismo
 * marco mínimo que la documentación (inicio, idioma y tema) en lugar del panel
 * lateral y el pie completos: aquí no se navega, se mira un dato.
 */
export default async function Page() {
  await connection();
  const locale = await getLocale();
  const user = await getSessionUser();
  const t = (text: string, vars?: Record<string, string | number>) =>
    translate(locale, text, vars);

  let database = false;
  let mail = EMPTY;
  try {
    getDb().prepare("SELECT 1").get();
    database = true;
    // La cola es la otra mitad del veredicto; si la base no responde, esta
    // consulta tampoco, y la página tiene que seguir contando lo que sabe en
    // lugar de devolver un 500.
    mail = jobStats("mail");
  } catch {
    database = false;
  }

  const queued = mail.pending + mail.running;
  const health = database
    ? mailHealth({ failedJobs: mail.failed24h, overdueMinutes: mail.overdueMinutes })
    : "failing";
  const verdict = serviceVerdict({ database, mail: health });
  const verdictLabel = t(
    verdict === "ok" ? "Correcto" : verdict === "warning" ? "Atención" : "Con error",
  );
  const mailLabel = t(
    health === "normal" ? "Normal" : health === "delayed" ? "Con retraso" : "Con fallos",
  );
  const checkedAt = CLOCK[locale].format(new Date());
  // Pasadas dos horas, «935 min» deja de decir nada: se pasa a horas.
  const wait =
    mail.overdueMinutes >= 120
      ? t("{hours} h", { hours: Math.floor(mail.overdueMinutes / 60) })
      : t("{minutes} min", { minutes: mail.overdueMinutes });

  return (
    <main className="page-shell doc-shell" id="main-content" tabIndex={-1}>
      <a className="skip-link" href="#main-content">
        {t("Saltar al contenido")}
      </a>
      <div className="page-topbar">
        <Link className="back-link" href={localePath(locale, "/")}>
          <ArrowLeft size={16} /> {t("Inicio")}
        </Link>
        <div className="page-topbar-actions">
          <LocaleSwitcher locale={locale} />
          <ThemeToggle />
        </div>
      </div>

      <article className="tech-doc status-doc">
        <h1>{t("Estado del servicio")}</h1>
        <p className="doc-lead">
          {t("Base de datos y envío de correo, comprobados en cada visita.")}
        </p>

        <dl className="detail-facts">
          <div>
            <dt>{t("Estado general")}</dt>
            <dd>
              <span className={`service-verdict is-${verdict}`}>
                <span className="service-verdict-dot" aria-hidden="true" />
                {verdictLabel}
              </span>
            </dd>
          </div>
          <div>
            <dt>{t("Base de datos")}</dt>
            <dd>{database ? t("Correcto") : t("Con error")}</dd>
          </div>
          <div>
            <dt>{t("Envío de correo")}</dt>
            <dd>{mailLabel}</dd>
          </div>
          <div>
            <dt>{t("Correos en cola")}</dt>
            <dd>
              {queued}
              {mail.overdueMinutes > 0 && (
                <span className="service-note">
                  {" · "}
                  {t("el más antiguo lleva {wait}", { wait })}
                </span>
              )}
            </dd>
          </div>
          <div>
            <dt>{t("Correos fallidos (24 h)")}</dt>
            <dd>{mail.failed24h}</dd>
          </div>
          <div>
            <dt>{t("Comprobado")}</dt>
            <dd>{checkedAt}</dd>
          </div>
        </dl>

        {user?.isAdmin ? (
          <p className="status-admin">
            <Link
              className="text-link"
              href={localePath(locale, "/admin/estadisticas")}
            >
              {t("Ver estadísticas completas")}
            </Link>
          </p>
        ) : null}
      </article>
    </main>
  );
}
