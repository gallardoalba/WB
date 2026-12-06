"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

import {
  CATALOG_LANGUAGES,
  CATEGORIES,
  CONDITIONS,
  RADIUS_OPTIONS,
} from "@/lib/domain";
import { api } from "@/lib/client-api";
import { useI18n } from "./i18n-provider";

type Search = {
  id: string;
  name: string;
  query: {
    q: string;
    category: string;
    language: string;
    tag: string;
    radius: number;
    city: string;
    condition: string;
  };
  lastRunAt: string | null;
};

export function SavedSearchesPanel({ searches }: { searches: Search[] }) {
  const { t } = useI18n();
  const router = useRouter();
  const [name, setName] = useState("");
  const [q, setQ] = useState("");
  const [category, setCategory] = useState("Todos");
  const [language, setLanguage] = useState("Todos");
  const [tag, setTag] = useState("");
  const [city, setCity] = useState("");
  const [condition, setCondition] = useState("");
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
        body: { name, query: { q, category, language, tag, city, condition, radius } },
      });
      setName("");
      setQ("");
      setCategory("Todos");
      setLanguage("Todos");
      setTag("");
      setCity("");
      setCondition("");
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
    <div className="saved-searches-layout">
      <section className="saved-search-card" aria-labelledby="saved-search-new-title">
        <div className="saved-search-card-head">
          <div>
            <h2 id="saved-search-new-title">{t("Nueva búsqueda")}</h2>
            <p>{t("Crea una búsqueda y te avisaremos cuando aparezca un ejemplar.")}</p>
          </div>
        </div>

        <form onSubmit={save} className="saved-search-form">
          <label className="saved-search-field saved-search-field-wide">
            <span>{t("Nombre de la búsqueda")}</span>
            <input value={name} onChange={(event) => setName(event.target.value)} required maxLength={80} />
          </label>
          <label className="saved-search-field saved-search-field-wide">
            <span>{t("Buscar")}</span>
            <input value={q} onChange={(event) => setQ(event.target.value)} maxLength={120} />
          </label>
          <label className="saved-search-field">
            <span>{t("Género")}</span>
            <select value={category} onChange={(event) => setCategory(event.target.value)}>
              <option value="Todos">{t("Todos")}</option>
              {CATEGORIES.map((value) => (
                <option key={value} value={value}>
                  {t(value)}
                </option>
              ))}
            </select>
          </label>
          <label className="saved-search-field">
            <span>{t("Idioma")}</span>
            <select value={language} onChange={(event) => setLanguage(event.target.value)}>
              {CATALOG_LANGUAGES.map((value) => (
                <option key={value} value={value}>
                  {value === "Todos" ? t("Todos") : t(value)}
                </option>
              ))}
            </select>
          </label>
          <label className="saved-search-field">
            <span>{t("Etiqueta")}</span>
            <input value={tag} onChange={(event) => setTag(event.target.value)} maxLength={40} />
          </label>
          <label className="saved-search-field">
            <span>{t("Ciudad")}</span>
            <input value={city} onChange={(event) => setCity(event.target.value)} maxLength={80} />
          </label>
          <label className="saved-search-field">
            <span>{t("Estado")}</span>
            <select value={condition} onChange={(event) => setCondition(event.target.value)}>
              <option value="">{t("Todos")}</option>
              {CONDITIONS.map((value) => (
                <option key={value} value={value}>
                  {t(value)}
                </option>
              ))}
            </select>
          </label>
          <label className="saved-search-field">
            <span>{t("Distancia (km)")}</span>
            <select value={radius} onChange={(event) => setRadius(Number(event.target.value))}>
              {RADIUS_OPTIONS.map((value) => (
                <option key={value} value={value}>
                  {value === 0 ? t("Sin límite") : `${value} km`}
                </option>
              ))}
            </select>
          </label>
          {error && (
            <p className="form-error saved-search-error" role="alert">
              {error}
            </p>
          )}
          <button
            type="submit"
            className="primary-button saved-search-submit"
            disabled={pending}
          >
            {pending ? t("Guardando…") : t("Guardar búsqueda")}
          </button>
        </form>
      </section>

      <section className="saved-search-card" aria-labelledby="saved-search-list-title">
        <div className="saved-search-card-head">
          <div>
            <h2 id="saved-search-list-title">{t("Tus búsquedas")}</h2>
          </div>
          <span className="saved-search-count">{searches.length}</span>
        </div>
        {searches.length === 0 ? (
          <p className="saved-search-empty">{t("No tienes búsquedas guardadas.")}</p>
        ) : (
          <ul className="saved-search-list">
            {searches.map((search) => (
              <li key={search.id} className="saved-search-item">
                <div>
                  <strong>{search.name}</strong>
                  <p>
                    {[
                      search.query.q,
                      search.query.category !== "Todos" ? t(search.query.category) : "",
                      search.query.language !== "Todos" ? t(search.query.language) : "",
                      search.query.tag,
                      search.query.city,
                      search.query.condition ? t(search.query.condition) : "",
                      search.query.radius ? `${search.query.radius} km` : "",
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </p>
                </div>
                <button
                  type="button"
                  className="inline-link saved-search-delete"
                  aria-label={t("Eliminar la búsqueda {name}", { name: search.name })}
                  onClick={() => void remove(search.id)}
                >
                  {t("Eliminar búsqueda")}
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
