import type { Locale } from "./locale";
import { translate } from "./i18n";
import type { PublicWork } from "./repo/public-works";
import { cleanWhitespace } from "./text";

type Summarizable = Pick<PublicWork, "title" | "author" | "copies" | "cities">;

/**
 * Título enlazado de la obra: título y autoría con la preposición natural del
 * idioma. En alemán, «von» va en minúscula; el título conserva sus mayúsculas.
 */
export function workTitle(work: Pick<PublicWork, "title" | "author">, locale: Locale): string {
  return translate(locale, "{title}, de {author}", {
    title: cleanWhitespace(work.title),
    author: cleanWhitespace(work.author),
  });
}

/**
 * Título social con el estado de circulación.
 *
 * No es el título de la página: allí manda el título y la autoría. En una vista
 * previa compartida interesa que lo primero que se lea sea que el libro está
 * circulando o que ahora no lo está.
 */
export function circulationTitle(
  work: Pick<PublicWork, "title" | "copies">,
  locale: Locale,
): string {
  const title = cleanWhitespace(work.title);
  if (work.copies === 0) {
    return translate(locale, "No está en circulación: {title}", { title });
  }
  return translate(locale, "En circulación: {title}", { title });
}

/**
 * Resumen completo de la obra para la descripción y los datos estructurados.
 *
 * En castellano y en alemán el singular no se forma cambiando la terminación
 * («1 ejemplares»), así que el único ejemplar tiene su propia frase.
 */
export function workSummary(work: Summarizable, locale: Locale): string {
  const cities = work.cities.map((city) => city.city).join(", ");
  const title = cleanWhitespace(work.title);
  const author = cleanWhitespace(work.author);
  if (work.copies === 0) {
    return translate(locale, "«{title}» de {author}: ahora mismo no hay ejemplares disponibles.", {
      title,
      author,
    });
  }
  if (cities.length === 0) {
    return work.copies === 1
      ? translate(locale, "«{title}» de {author}: 1 ejemplar disponible.", { title, author })
      : translate(locale, "«{title}» de {author}: {n} ejemplares disponibles.", {
          title,
          author,
          n: work.copies,
        });
  }
  if (work.copies === 1) {
    return translate(locale, "«{title}» de {author}: 1 ejemplar disponible en {cities}.", {
      title,
      author,
      cities,
    });
  }
  return translate(locale, "«{title}» de {author}: {n} ejemplares disponibles en {cities}.", {
    title,
    author,
    n: work.copies,
    cities,
  });
}

/**
 * Texto de la tarjeta social: solo la disponibilidad.
 *
 * El título de la tarjeta ya lleva «obra — autoría» y el aviso de Mastodon
 * repite esos datos. Volver a escribirlos aquí duplicaba media vista previa;
 * esta descripción añade lo que el título no dice: cuántos ejemplares hay y
 * dónde.
 */
export function availabilitySummary(work: Summarizable, locale: Locale): string {
  const cities = work.cities.map((city) => city.city).join(", ");
  if (work.copies === 0) {
    return translate(locale, "Ahora mismo no hay ejemplares disponibles.");
  }
  if (cities.length === 0) {
    return work.copies === 1
      ? translate(locale, "1 ejemplar disponible.")
      : translate(locale, "{n} ejemplares disponibles.", { n: work.copies });
  }
  if (work.copies === 1) {
    return translate(locale, "1 ejemplar disponible en {cities}.", { cities });
  }
  return translate(locale, "{n} ejemplares disponibles en {cities}.", {
    n: work.copies,
    cities,
  });
}
