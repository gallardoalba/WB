"use client";

import { useState } from "react";

import { api } from "@/lib/client-api";
import { useI18n } from "./i18n-provider";

type Reason = "title" | "author" | "cover" | "isbn" | "other";

export function MetadataReportForm({ bookId }: { bookId: string }) {
  const { t } = useI18n();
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
    return <p role="status">{t("Gracias. Revisaremos la ficha.")}</p>;
  }

  return (
    <form onSubmit={submit} className="form-stack">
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
        />
      </label>
      {status === "error" && <p role="alert">{t("No se pudo enviar el informe.")}</p>}
      <button type="submit" className="primary-button" disabled={status === "sending"}>
        {status === "sending" ? t("Enviando…") : t("Enviar informe")}
      </button>
    </form>
  );
}
