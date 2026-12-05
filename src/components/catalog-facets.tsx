"use client";

import { useEffect, useState } from "react";

import { useI18n } from "./i18n-provider";

type FacetValue = { value: string; count: number };
type Facets = {
  category: FacetValue[];
  language: FacetValue[];
  tag: FacetValue[];
  city: FacetValue[];
  condition: FacetValue[];
};
type Filters = {
  q: string;
  category: string;
  language: string;
  tag: string;
  radius: number;
  city: string;
  condition: string;
};
type Patch = Partial<Pick<Filters, "category" | "language" | "tag" | "city" | "condition">>;

function FacetGroup({
  title,
  values,
  selected,
  onPick,
  t,
}: {
  title: string;
  values: FacetValue[];
  selected: string;
  onPick: (value: string) => void;
  t: (text: string) => string;
}) {
  if (values.length === 0) return null;
  return (
    <div className="facet-group">
      <span className="facet-title">{title}</span>
      <div className="facet-values">
        {values.map((item) => {
          const active = selected === item.value;
          return (
            <button
              key={item.value}
              type="button"
              className={active ? "filter-chip selected" : "filter-chip"}
              aria-pressed={active}
              onClick={() => onPick(active ? "" : item.value)}
            >
              {t(item.value)} <span className="facet-count">{item.count}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

export function CatalogFacets({
  filters,
  onSelect,
}: {
  filters: Filters;
  onSelect: (patch: Patch) => void;
}) {
  const { t } = useI18n();
  const [facets, setFacets] = useState<Facets | null>(null);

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

    fetch(`/api/catalog/facets?${params.toString()}`, { signal: controller.signal })
      .then((response) => (response.ok ? response.json() : null))
      .then((body: { facets?: Facets } | null) => setFacets(body?.facets ?? null))
      .catch(() => {
        if (!controller.signal.aborted) setFacets(null);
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

  if (!facets) return null;
  const hasValues = Object.values(facets).some((values) => values.length > 0);
  if (!hasValues) return null;

  return (
    <section className="catalog-facets" aria-label={t("Filtros")}>
      <FacetGroup
        title={t("Género")}
        values={facets.category}
        selected={filters.category}
        onPick={(value) => onSelect({ category: value || "Todos" })}
        t={t}
      />
      <FacetGroup
        title={t("Idioma del libro")}
        values={facets.language}
        selected={filters.language}
        onPick={(value) => onSelect({ language: value || "Todos" })}
        t={t}
      />
      <FacetGroup
        title={t("Etiqueta")}
        values={facets.tag}
        selected={filters.tag}
        onPick={(value) => onSelect({ tag: value || "" })}
        t={t}
      />
      <FacetGroup
        title={t("Ciudad")}
        values={facets.city}
        selected={filters.city}
        onPick={(value) => onSelect({ city: value || "" })}
        t={t}
      />
      <FacetGroup
        title={t("Estado")}
        values={facets.condition}
        selected={filters.condition}
        onPick={(value) => onSelect({ condition: value || "" })}
        t={t}
      />
    </section>
  );
}
