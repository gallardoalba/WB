"use client";

import { useEffect, useRef, useState } from "react";
import { MapPin } from "lucide-react";

import { RADIUS_OPTIONS } from "@/lib/domain";
import { useI18n } from "./i18n-provider";

function indexOf(value: number) {
  const index = RADIUS_OPTIONS.indexOf(value as (typeof RADIUS_OPTIONS)[number]);
  return index >= 0 ? index : 0;
}

/**
 * Barra de distancia con cinco posiciones. El valor se previsualiza mientras
 * se arrastra y se aplica con un pequeño retardo para no lanzar una petición
 * por cada píxel.
 */
export function RadiusSlider({
  value,
  onChange,
}: {
  value: number;
  onChange: (radius: number) => void;
}) {
  const { t } = useI18n();
  const [draft, setDraft] = useState(() => indexOf(value));
  const [previousValue, setPreviousValue] = useState(value);
  const commit = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Ajusta el borrador cuando el valor llega de fuera (limpiar filtros, una
  // búsqueda guardada). No se remonta: el arrastre conserva el foco.
  if (value !== previousValue) {
    setPreviousValue(value);
    setDraft(indexOf(value));
  }

  useEffect(
    () => () => {
      if (commit.current) clearTimeout(commit.current);
    },
    [],
  );

  function label(index: number) {
    const radius = RADIUS_OPTIONS[index];
    return radius === 0 ? t("Sin límite") : t("Hasta {n} km", { n: radius });
  }

  function onInput(event: React.ChangeEvent<HTMLInputElement>) {
    const next = Number(event.target.value);
    setDraft(next);
    if (commit.current) clearTimeout(commit.current);
    commit.current = setTimeout(() => onChange(RADIUS_OPTIONS[next]), 220);
  }

  return (
    <div className="radius-slider" role="group" aria-label={t("Distancia desde tu ciudad")}>
      <div className="radius-slider-head">
        <label className="radius-slider-label" htmlFor="catalog-radius">
          <MapPin size={14} aria-hidden="true" />
          {t("Distancia")}
        </label>
        <span className="radius-slider-value" aria-hidden="true">
          {label(draft)}
        </span>
      </div>
      <input
        id="catalog-radius"
        type="range"
        min={0}
        max={RADIUS_OPTIONS.length - 1}
        step={1}
        value={draft}
        aria-valuetext={label(draft)}
        onChange={onInput}
      />
      <div className="radius-ticks" aria-hidden="true">
        {RADIUS_OPTIONS.map((radius, index) => (
          <span key={radius} className={index === draft ? "is-active" : undefined}>
            {radius === 0 ? t("Sin límite") : `${radius} km`}
          </span>
        ))}
      </div>
    </div>
  );
}
