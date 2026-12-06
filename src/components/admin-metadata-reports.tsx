"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Check } from "lucide-react";

import { api } from "@/lib/client-api";
import { localePath } from "@/lib/locale";
import { formatWhen } from "@/lib/text";
import { EmptyState } from "./empty-state";
import { useI18n } from "./i18n-provider";

type Report = {
  id: string;
  bookId: string;
  bookTitle: string;
  reason: string;
  details: string;
  createdAt: string;
};

const REASON_LABELS: Record<string, string> = {
  title: "Título incorrecto",
  author: "Autoría incorrecta",
  cover: "Portada incorrecta",
  isbn: "ISBN incorrecto",
  other: "Otro problema",
};

export function AdminMetadataReports({ reports }: { reports: Report[] }) {
  const { t, locale } = useI18n();
  const router = useRouter();
  const [error, setError] = useState("");
  const [feedback, setFeedback] = useState("");
  const [pendingId, setPendingId] = useState<string | null>(null);

  async function resolve(id: string, status: "resolved" | "dismissed") {
    if (pendingId) return;
    setError("");
    setFeedback("");
    setPendingId(id);
    try {
      await api(`/api/admin/metadata-reports/${id}`, { method: "PATCH", body: { status } });
      setFeedback(status === "resolved" ? t("Informe resuelto.") : t("Informe descartado."));
      router.refresh();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : t("No se pudo actualizar el informe."));
    } finally {
      setPendingId(null);
    }
  }

  if (reports.length === 0) {
    return (
      <EmptyState
        icon={<Check size={22} />}
        title={t("Sin informes abiertos")}
        hint={t("Todo revisado por ahora.")}
      />
    );
  }

  return (
    <div className="admin-list">
      {feedback && (
        <p className="action-feedback" role="status">
          {feedback}
        </p>
      )}
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      {reports.map((report) => (
        <article key={report.id} className="admin-item">
          <div className="admin-copy">
            <span className="book-category">{t("Informe de metadatos")}</span>
            <strong>{report.bookTitle}</strong>
            <span>
              {t(REASON_LABELS[report.reason] ?? "Otro problema")} ·{" "}
              {formatWhen(report.createdAt, locale)}
            </span>
            {report.details && <p>{report.details}</p>}
          </div>
          <div className="admin-actions">
            <Link
              className="secondary-button small"
              href={localePath(locale, `/werk/${report.bookId}`)}
            >
              {t("Ver ficha")}
            </Link>
            <button
              type="button"
              className="secondary-button small"
              onClick={() => void resolve(report.id, "resolved")}
              disabled={pendingId !== null}
            >
              {pendingId === report.id ? t("Guardando…") : t("Resolver")}
            </button>
            <button
              type="button"
              className="secondary-button small"
              onClick={() => void resolve(report.id, "dismissed")}
              disabled={pendingId !== null}
            >
              {t("Descartar")}
            </button>
          </div>
        </article>
      ))}
    </div>
  );
}
