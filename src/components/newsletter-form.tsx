"use client";

import { useState } from "react";

import { api } from "@/lib/client-api";
import { useI18n } from "./i18n-provider";

export function NewsletterForm() {
  const { t } = useI18n();
  const [email, setEmail] = useState("");
  const [consent, setConsent] = useState(false);
  const [status, setStatus] = useState<"idle" | "sending" | "pending" | "confirmed" | "error">("idle");

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setStatus("sending");
    try {
      const result = await api<{ status: "pending" | "confirmed" }>("/api/newsletter/subscribe", {
        method: "POST",
        body: { email, consent },
      });
      setStatus(result.status === "confirmed" ? "confirmed" : "pending");
    } catch {
      setStatus("error");
    }
  }

  if (status === "pending") return <p role="status">{t("Revisa tu correo para confirmar la suscripción.")}</p>;
  if (status === "confirmed") return <p role="status">{t("Ya estabas suscrito.")}</p>;

  return (
    <form onSubmit={submit} className="form-stack">
      <label>
        {t("Correo electrónico")}
        <input
          type="email"
          value={email}
          onChange={(event) => setEmail(event.target.value)}
          required
          autoComplete="email"
          maxLength={200}
        />
      </label>
      <label className="checkbox-row">
        <input
          type="checkbox"
          checked={consent}
          onChange={(event) => setConsent(event.target.checked)}
          required
        />
        <span>{t("Acepto recibir el boletín de Wanderbibliothek. Puedo darme de baja cuando quiera.")}</span>
      </label>
      {status === "error" && <p role="alert">{t("No se pudo completar la suscripción.")}</p>}
      <button type="submit" className="primary-button" disabled={status === "sending" || !consent}>
        {status === "sending" ? t("Enviando…") : t("Suscribirme")}
      </button>
    </form>
  );
}
