"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";

import { useI18n } from "./i18n-provider";
import { SelectControl } from "./select-control";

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
type FacetKey = keyof Facets;
// El idioma ya tiene su selector y el estado se muestra en cada ficha: no
// repetimos ninguno de los dos como faceta principal.
type VisibleFacetKey = Exclude<FacetKey, "language" | "condition">;

const GROUP_TITLES: Record<VisibleFacetKey, string> = {
  category: "Género",
  tag: "Etiqueta",
  city: "Ciudad",
};

const ALL_LABELS: Record<VisibleFacetKey, string> = {
  category: "Todos los géneros",
  tag: "Todas las etiquetas",
  city: "Todas las ciudades",
};

const CLEAR_VALUE: Record<FacetKey, string> = {
  category: "Todos",
  language: "Todos",
  tag: "",
  city: "",
  condition: "",
};

export function CatalogFacets({
  filters,
  onSelect,
  leadingControls,
}: {
  filters: Filters;
  onSelect: (patch: Patch) => void;
  /** Orden e idioma: comparten fila y estilo con las facetas. */
  leadingControls?: ReactNode;
}) {
  const { t } = useI18n();
  const [facets, setFacets] = useState<Facets | null>(null);
  const requestRef = useRef(0);

  useEffect(() => {
    // No se aborta: si una navegación cancela la petición anterior, la última
    // debe seguir viva para que las facetas no se queden vacías.
    const request = ++requestRef.current;
    const params = new URLSearchParams();
    if (filters.q) params.set("q", filters.q);
    if (filters.category && filters.category !== "Todos") params.set("category", filters.category);
    if (filters.language && filters.language !== "Todos") params.set("language", filters.language);
    if (filters.tag) params.set("tag", filters.tag);
    if (filters.city) params.set("city", filters.city);
    if (filters.condition) params.set("condition", filters.condition);
    if (filters.radius > 0) params.set("radius", String(filters.radius));

    fetch(`/api/catalog/facets?${params.toString()}`)
      .then((response) => (response.ok ? response.json() : null))
      .then((body: { facets?: Facets } | null) => {
        if (request === requestRef.current) setFacets(body?.facets ?? null);
      })
      .catch(() => {
        if (request === requestRef.current) setFacets(null);
      });
    return () => {
      if (request === requestRef.current) requestRef.current += 1;
    };
  }, [
    filters.category,
    filters.city,
    filters.condition,
    filters.language,
    filters.q,
    filters.radius,
    filters.tag,
  ]);

  const groups = facets
    ? (Object.keys(GROUP_TITLES) as VisibleFacetKey[])
        .map((key) => ({ key, title: t(GROUP_TITLES[key]), values: facets[key] }))
        .filter((group) => group.values.length > 0)
    : [];
  if (!leadingControls && groups.length === 0) return null;

  return (
    <section className="catalog-facets" aria-label={t("Filtros y orden")}>
      <div className="facet-bar">
        {leadingControls}
        {groups.map((group) => {
          const selected = filters[group.key];
          // Si el valor activo ya no aparece en la respuesta (por ejemplo, una
          // ciudad sin resultados con los filtros actuales), se conserva como
          // opción para que el select no se quede en blanco.
          const values =
            group.values.some((item) => item.value === selected) ||
            !selected ||
            selected === CLEAR_VALUE[group.key]
              ? group.values
              : [{ value: selected, count: 0 }, ...group.values];
          return (
            <SelectControl
              key={group.key}
              id={`facet-${group.key}`}
              label={group.title}
              value={selected}
              options={[
                { value: CLEAR_VALUE[group.key], label: t(ALL_LABELS[group.key]) },
                ...values.map((item) => ({ value: item.value, label: t(item.value) })),
              ]}
              onChange={(value) => onSelect({ [group.key]: value } as Patch)}
            />
          );
        })}
      </div>
    </section>
  );
}
