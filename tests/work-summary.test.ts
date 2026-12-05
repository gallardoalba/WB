import assert from "node:assert/strict";
import { test } from "node:test";

import {
  availabilitySummary,
  circulationTitle,
  workSummary,
  workTitle,
} from "../src/lib/work-summary.ts";

const work = {
  // Huecos de más: el texto que se enlaza y se pinta tiene que salir limpio.
  title: "  Der   Doppelgänger  ",
  author: " Fjodor   M. Dostojewski ",
  copies: 1,
  cities: [{ city: "Lahr/Schwarzwald", copies: 1 }],
};

test("el resumen completo nombra la obra y la disponibilidad", () => {
  assert.equal(
    workSummary(work, "de"),
    "„Der Doppelgänger“ von Fjodor M. Dostojewski: 1 Exemplar verfügbar in Lahr/Schwarzwald.",
  );
  assert.equal(
    workSummary(
      { ...work, copies: 2, cities: [{ city: "Lahr/Schwarzwald", copies: 2 }] },
      "en",
    ),
    "“Der Doppelgänger” by Fjodor M. Dostojewski: 2 copies available in Lahr/Schwarzwald.",
  );
  assert.equal(
    workSummary(work, "es"),
    "«Der Doppelgänger» de Fjodor M. Dostojewski: 1 ejemplar disponible en Lahr/Schwarzwald.",
  );
  assert.equal(
    workSummary(
      { ...work, copies: 2, cities: [{ city: "Lahr/Schwarzwald", copies: 2 }] },
      "es",
    ),
    "«Der Doppelgänger» de Fjodor M. Dostojewski: 2 ejemplares disponibles en Lahr/Schwarzwald.",
  );
  assert.equal(
    workSummary({ ...work, copies: 0, cities: [] }, "es"),
    "«Der Doppelgänger» de Fjodor M. Dostojewski: ahora mismo no hay ejemplares disponibles.",
  );
});

test("la descripción social no repite título ni autoría", () => {
  assert.equal(
    availabilitySummary(work, "de"),
    "1 Exemplar verfügbar in Lahr/Schwarzwald.",
  );
  assert.equal(
    availabilitySummary({ ...work, copies: 2, cities: [{ city: "Freiburg", copies: 2 }] }, "en"),
    "2 copies available in Freiburg.",
  );
  assert.equal(
    availabilitySummary(work, "es"),
    "1 ejemplar disponible en Lahr/Schwarzwald.",
  );
  assert.equal(
    availabilitySummary({ ...work, copies: 2, cities: [{ city: "Freiburg", copies: 2 }] }, "es"),
    "2 ejemplares disponibles en Freiburg.",
  );
  assert.equal(
    availabilitySummary({ ...work, copies: 0, cities: [] }, "es"),
    "Ahora mismo no hay ejemplares disponibles.",
  );
});

test("el título enlazado usa la preposición natural de cada idioma", () => {
  assert.equal(
    workTitle(work, "de"),
    "Der Doppelgänger, von Fjodor M. Dostojewski",
  );
  assert.equal(
    workTitle(work, "es"),
    "Der Doppelgänger, de Fjodor M. Dostojewski",
  );
  assert.equal(
    workTitle(work, "en"),
    "Der Doppelgänger, by Fjodor M. Dostojewski",
  );
});

test("el título social antepone el estado de circulación y conserva el título completo", () => {
  const complete = {
    ...work,
    title: "Der Doppelgänger: ein Petersburger Poem",
  };
  assert.equal(
    circulationTitle(complete, "de"),
    "Im Umlauf: Der Doppelgänger: ein Petersburger Poem",
  );
  assert.equal(
    circulationTitle(complete, "es"),
    "En circulación: Der Doppelgänger: ein Petersburger Poem",
  );
  assert.equal(
    circulationTitle(complete, "en"),
    "In circulation: Der Doppelgänger: ein Petersburger Poem",
  );
  assert.equal(
    circulationTitle({ ...complete, copies: 0 }, "de"),
    "Nicht im Umlauf: Der Doppelgänger: ein Petersburger Poem",
  );
});

test("las ciudades ocultas no dejan frases con un hueco vacío", () => {
  const hidden = { ...work, cities: [] };
  assert.equal(
    workSummary(hidden, "de"),
    "„Der Doppelgänger“ von Fjodor M. Dostojewski: 1 Exemplar verfügbar.",
  );
  assert.equal(availabilitySummary(hidden, "de"), "1 Exemplar verfügbar.");
  assert.equal(
    workSummary({ ...hidden, copies: 2 }, "es"),
    "«Der Doppelgänger» de Fjodor M. Dostojewski: 2 ejemplares disponibles.",
  );
  assert.equal(availabilitySummary({ ...hidden, copies: 2 }, "es"), "2 ejemplares disponibles.");
});
