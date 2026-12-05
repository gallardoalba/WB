"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

import { api } from "@/lib/client-api";
import { useI18n } from "./i18n-provider";

type Search = {
  id: string;
  name: string;
  query: { q: string; language: string; tag: string; radius: number };
  lastRunAt: string | null;
};

export function SavedSearchesPanel({ searches }: { searches: Search[] }) {
  const { t } = useI18n();
  const router = useRouter();
  const [name, setName] = useState("");
  const [q, setQ] = useState("");
  const [language, setLanguage] = useState("Todos");
  const [tag, setTag] = useState("");
  const [radius, setRadius] = useState(0);
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);

  async function save(event: React.FormEvent) {
    event.preventDefault();
    setPending(true);
    setError("");
    try {
      await api("/api/saved-searches", {
        method: "POST",
        body: { name, query: { q, language, tag, radius } },
      });
      setName("");
      setQ("");
      setTag("");
      setRadius(0);
      router.refresh();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : t("No se pudo guardar la búsqueda."));
    } finally {
      setPending(false);
    }
  }

  async function remove(id: string) {
    setError("");
    try {
      await api(`/api/saved-searches/${id}`, { method: "DELETE" });
      router.refresh();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : t("No se pudo eliminar la búsqueda."));
    }
  }

  return (
    <div className="stack">
      <form onSubmit={save} className="form-stack">
        <label>
          {t("Nombre de la búsqueda")}
          <input value={name} onChange={(event) => setName(event.target.value)} required maxLength={80} />
        </label>
        <label>
          {t("Buscar")}
          <input value={q} onChange={(event) => setQ(event.target.value)} maxLength={120} />
        </label>
        <label>
          {t("Idioma")}
          <select value={language} onChange={(event) => setLanguage(event.target.value)}>
            <option value="Todos">{t("Todos")}</option>
            <option value="Alemán">{t("Alemán")}</option>
            <option value="Español">{t("Español")}</option>
            <option value="Inglés">{t("Inglés")}</option>
          </select>
        </label>
        <label>
          {t("Etiqueta")}
          <input value={tag} onChange={(event) => setTag(event.target.value)} maxLength={40} />
        </label>
        <label>
          {t("Distancia")} (km)
          <select value={radius} onChange={(event) => setRadius(Number(event.target.value))}>
            {[0, 5, 10, 25, 50, 100].map((value) => (
              <option key={value} value={value}>
                {value === 0 ? t("Sin límite") : `${value} km`}
              </option>
            ))}
          </select>
        </label>
        {error && <p role="alert">{error}</p>}
        <button type="submit" className="primary-button" disabled={pending}>
          {pending ? t("Guardando…") : t("Guardar búsqueda")}
        </button>
      </form>

      <h2>{t("Búsquedas guardadas")}</h2>
      {searches.length === 0 ? (
        <p className="empty-note">{t("No tienes búsquedas guardadas.")}</p>
      ) : (
        <ul className="stack">
          {searches.map((search) => (
            <li key={search.id} className="panel-row">
              <div>
                <strong>{search.name}</strong>
                <p className="muted">
                  {[search.query.q, search.query.language, search.query.tag, search.query.radius ? `${search.query.radius} km` : ""]
                    .filter(Boolean)
                    .join(" · ")}
                </p>
              </div>
              <button type="button" className="secondary-button" onClick={() => void remove(search.id)}>
                {t("Eliminar búsqueda")}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
