/**
 * Separador del pie de página.
 *
 * `aria-hidden` para que un lector de pantalla no lea un punto entre dos
 * enlaces, pero presente en el texto: al copiar el pie o registrarlo, las
 * secciones y los enlaces no quedan pegados («LectoresListas»).
 *
 * El espacio que va delante es duro y el separador vive **dentro** del enlace
 * al que sigue. Con el punto en un elemento aparte, el navegador rompía la
 * línea justo antes y el pie empezaba una fila con «·» suelto; dentro del
 * enlace, el punto se queda siempre pegado a su texto.
 */
export function FooterSeparator() {
  return (
    <span className="footer-sep" aria-hidden="true">
      {"\u00A0· "}
    </span>
  );
}
