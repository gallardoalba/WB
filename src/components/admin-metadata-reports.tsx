"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

import { api } from "@/lib/client-api";
import { formatWhen } from "@/lib/text";
import { useI18n } from "./i18n-provider";

type Report = {
  id: string;
  bookId: string;
  bookTitle: string;
  reason: string;
  details: string;
  createdAt: string;
};

export function AdminMetadataReports({ reports }: { reports: Report[] }) {
  const { t, locale } = useI18n();
  const router = useRouter();
  const [error, setError] = useState("");
  const [pendingId, setPendingId] = useState<string | null>(null);

  async function resolve(id: string, status: "resolved" | "dismissed") {
    if (pendingId) return;
    setError("");
    setPendingId(id);
    try {
      await api(`/api/admin/metadata-reports/${id}`, { method: "PATCH", body: { status } });
      router.refresh();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : t("No se pudo actualizar el informe."));
    } finally {
      setPendingId(null);
    }
  }

  if (reports.length === 0) return <p className="empty-note">{t("No hay informes abiertos.")}</p>;

  return (
    <div className="stack">
      {error && <p role="alert">{error}</p>}
      {reports.map((report) => (
        <article key={report.id} className="panel-row">
          <div>
            <strong>{report.bookTitle}</strong>
            <p className="muted">
              {report.reason} · {formatWhen(report.createdAt, locale)}
            </p>
            {report.details && <p>{report.details}</p>}
          </div>
          <div className="inline-actions">
            <button
              type="button"
              className="secondary-button"
              onClick={() => void resolve(report.id, "resolved")}
              disabled={pendingId !== null}
            >
              {pendingId === report.id ? t("Guardando…") : t("Resolver")}
            </button>
            <button
              type="button"
              className="secondary-button"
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
