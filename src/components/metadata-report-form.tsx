"use client";

import { useState } from "react";
import Link from "next/link";

import { api } from "@/lib/client-api";
import { localePath } from "@/lib/locale";
import { useI18n } from "./i18n-provider";

type Reason = "title" | "author" | "cover" | "isbn" | "other";

export function MetadataReportForm({ bookId }: { bookId: string }) {
  const { t, locale } = useI18n();
  const [reason, setReason] = useState<Reason>("title");
  const [details, setDetails] = useState("");
  const [status, setStatus] = useState<"idle" | "sending" | "sent" | "error">("idle");

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setStatus("sending");
    try {
      await api("/api/metadata-reports", {
        method: "POST",
        body: { bookId, reason, details },
      });
      setStatus("sent");
    } catch {
      setStatus("error");
    }
  }

  if (status === "sent") {
    return (
      <div className="form-card">
        <p className="action-feedback" role="status">
          {t("Gracias. Revisaremos la ficha.")}
        </p>
        <Link
          className="secondary-button small"
          href={localePath(locale, `/werk/${bookId}`)}
        >
          {t("Volver a la ficha")}
        </Link>
      </div>
    );
  }

  return (
    <div className="form-card">
      <form onSubmit={submit} className="listing-form">
        <label>
          {t("Motivo")}
          <select value={reason} onChange={(event) => setReason(event.target.value as Reason)}>
            <option value="title">{t("Título incorrecto")}</option>
            <option value="author">{t("Autoría incorrecta")}</option>
            <option value="cover">{t("Portada incorrecta")}</option>
            <option value="isbn">{t("ISBN incorrecto")}</option>
            <option value="other">{t("Otro problema")}</option>
          </select>
        </label>
        <label>
          {t("Detalles (opcional)")}
          <textarea
            value={details}
            onChange={(event) => setDetails(event.target.value)}
            maxLength={1000}
            rows={5}
            aria-describedby="metadata-report-hint"
          />
        </label>
        <p className="form-hint" id="metadata-report-hint">
          {t("Indica la edición o el dato correcto si lo conoces.")}
        </p>
        {status === "error" && (
          <p className="form-error" role="alert">
            {t("No se pudo enviar el informe.")}
          </p>
        )}
        <button type="submit" className="primary-button" disabled={status === "sending"}>
          {status === "sending" ? t("Enviando…") : t("Enviar informe")}
        </button>
      </form>
    </div>
  );
}
