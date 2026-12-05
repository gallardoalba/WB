"use client";

import { useState } from "react";

import { api } from "@/lib/client-api";
import { useI18n } from "./i18n-provider";

export function NewsletterAction({
  mode,
  token,
}: {
  mode: "confirm" | "unsubscribe";
  token: string;
}) {
  const { t } = useI18n();
  const [state, setState] = useState<"idle" | "sending" | "ok" | "invalid">("idle");

  async function run() {
    setState("sending");
    try {
      const result = await api<{ ok: boolean }>(
        mode === "confirm" ? "/api/newsletter/confirm" : "/api/newsletter/unsubscribe",
        { method: "POST", body: { token } },
      );
      setState(result.ok ? "ok" : "invalid");
    } catch {
      setState("invalid");
    }
  }

  if (state === "ok") {
    return (
      <p role="status">
        {mode === "confirm" ? t("Suscripción confirmada.") : t("Baja completada.")}
      </p>
    );
  }
  if (state === "invalid") {
    return <p role="alert">{t("El enlace no es válido o ha caducado.")}</p>;
  }

  return (
    <button type="button" className="primary-button" onClick={() => void run()} disabled={state === "sending"}>
      {state === "sending"
        ? t("Enviando…")
        : mode === "confirm"
          ? t("Confirmar")
          : t("Darme de baja")}
    </button>
  );
}
