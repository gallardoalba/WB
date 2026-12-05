"use client";

import { useEffect, useState } from "react";
import Link from "next/link";

import { localePath } from "@/lib/locale";
import { useI18n } from "./i18n-provider";

type Filters = {
  q: string;
  category: string;
  language: string;
  tag: string;
  radius: number;
  city: string;
  condition: string;
};
type Suggestions = {
  tags: string[];
  works: { id: string; title: string; author: string }[];
  broaden: Array<"city" | "condition" | "tag" | "language" | "radius">;
};
type Patch = Partial<Pick<Filters, "q" | "tag" | "city" | "condition" | "language" | "radius">>;

export function ZeroResultsSuggestions({
  filters,
  onSelect,
  onClear,
}: {
  filters: Filters;
  onSelect: (patch: Patch) => void;
  onClear: () => void;
}) {
  const { t, locale } = useI18n();
  const [suggestions, setSuggestions] = useState<Suggestions | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    const params = new URLSearchParams();
    if (filters.q) params.set("q", filters.q);
    if (filters.category && filters.category !== "Todos") params.set("category", filters.category);
    if (filters.language && filters.language !== "Todos") params.set("language", filters.language);
    if (filters.tag) params.set("tag", filters.tag);
    if (filters.city) params.set("city", filters.city);
    if (filters.condition) params.set("condition", filters.condition);
    if (filters.radius > 0) params.set("radius", String(filters.radius));

    fetch(`/api/catalog/suggestions?${params.toString()}`, { signal: controller.signal })
      .then((response) => (response.ok ? response.json() : null))
      .then((body: { suggestions?: Suggestions } | null) => setSuggestions(body?.suggestions ?? null))
      .catch(() => {
        if (!controller.signal.aborted) setSuggestions(null);
      });
    return () => controller.abort();
  }, [
    filters.category,
    filters.city,
    filters.condition,
    filters.language,
    filters.q,
    filters.radius,
    filters.tag,
  ]);

  if (!suggestions) return null;
  const hasContent =
    suggestions.tags.length > 0 ||
    suggestions.works.length > 0 ||
    suggestions.broaden.length > 0;
  if (!hasContent) return null;

  return (
    <section className="zero-results" aria-label={t("Amplía la búsqueda")}>
      {suggestions.tags.length > 0 && (
        <div className="zero-results-group">
          <h3>{t("Quizá te interese")}</h3>
          <div className="facet-values">
            {suggestions.tags.map((tag) => (
              <button
                key={tag}
                type="button"
                className="filter-chip"
                onClick={() => onSelect({ tag, q: "" })}
              >
                {t(tag)}
              </button>
            ))}
          </div>
        </div>
      )}

      {suggestions.works.length > 0 && (
        <div className="zero-results-group">
          <h3>{t("Obras parecidas")}</h3>
          <ul className="zero-results-works">
            {suggestions.works.map((work) => (
              <li key={work.id}>
                <Link href={localePath(locale, `/werk/${work.id}`)}>
                  {work.title} — {work.author}
                </Link>
              </li>
            ))}
          </ul>
        </div>
      )}

      {suggestions.broaden.length > 0 && (
        <div className="zero-results-group">
          <h3>{t("Amplía la búsqueda")}</h3>
          <div className="facet-values">
            {suggestions.broaden.includes("city") && (
              <button type="button" className="filter-chip" onClick={() => onSelect({ city: "" })}>
                {t("Quitar ciudad")}
              </button>
            )}
            {suggestions.broaden.includes("condition") && (
              <button type="button" className="filter-chip" onClick={() => onSelect({ condition: "" })}>
                {t("Quitar estado")}
              </button>
            )}
            {suggestions.broaden.includes("tag") && (
              <button type="button" className="filter-chip" onClick={() => onSelect({ tag: "" })}>
                {t("Quitar etiqueta")}
              </button>
            )}
            {suggestions.broaden.includes("language") && (
              <button type="button" className="filter-chip" onClick={() => onSelect({ language: "Todos" })}>
                {t("Ver todos los idiomas")}
              </button>
            )}
            {suggestions.broaden.includes("radius") && (
              <button type="button" className="filter-chip" onClick={() => onSelect({ radius: 0 })}>
                {t("Sin límite")}
              </button>
            )}
            <button type="button" className="inline-link" onClick={onClear}>
              {t("Limpiar filtros")}
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
