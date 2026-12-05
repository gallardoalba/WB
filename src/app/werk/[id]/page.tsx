import Link from "next/link";
import type { Metadata } from "next";
import { notFound, permanentRedirect } from "next/navigation";
import { BookOpen, MapPin } from "lucide-react";
import { BookCover } from "@/components/book-cover";
import { SiteShell } from "@/components/site-shell";
import { getSessionUser } from "@/lib/auth";
import { translate } from "@/lib/i18n";
import { getForcedLocale, getLocale } from "@/lib/i18n-server";
import { identifierLabel } from "@/lib/identifiers";
import { DEFAULT_LOCALE, authPath, localePath } from "@/lib/locale";
import { ogCardUrl } from "@/lib/og-cache";
import { alternatesFor } from "@/lib/seo";
import { socialMetadata } from "@/lib/social";
import { getPublicWork, listBookContributors, listBookIdentifiers } from "@/lib/repo";
import { siteUrl } from "@/lib/site";
import { toneForId } from "@/lib/text";
import {
  availabilitySummary,
  circulationTitle,
  workSummary,
  workTitle,
} from "@/lib/work-summary";

export const instant = false;

type PageProps = { params: Promise<{ id: string }> };

/** Idioma del ejemplar → código ISO, solo para los datos estructurados. */
const LANGUAGE_ISO: Record<string, string> = {
  Español: "es",
  Alemán: "de",
  Inglés: "en",
};

/**
 * Ficha pública de una obra.
 *
 * Es una página pública para compartir una obra: título, autoría, cifras y
 * ciudades, nunca quién tiene el ejemplar. Lleva `noindex` porque las obras no
 * deben aparecer en buscadores. Todas las ediciones comparten esta URL.
 */
export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { id } = await params;
  const locale = await getLocale();
  // El enlace canónico no lleva prefijo: su tarjeta social se queda en alemán
  // aunque el rastreador de Mastodon mande `Accept-Language: en`. Las rutas
  // `/es/…` y `/en/…` conservan su idioma.
  const socialLocale = (await getForcedLocale()) ?? DEFAULT_LOCALE;
  const work = getPublicWork(id);
  if (!work) {
    return {
      title: translate(locale, "Este libro no está en el catálogo"),
      robots: { index: false, follow: false },
    };
  }
  const description = workSummary(work, locale);
  const title = workTitle(work, locale);
  return {
    title,
    description,
    alternates: alternatesFor(locale, `/werk/${work.id}`),
    robots: { index: false, follow: true },
    ...socialMetadata({
      locale: socialLocale,
      path: `/werk/${work.id}`,
      title: circulationTitle(work, socialLocale),
      // La vista previa no repite título ni autoría: el título social ya dice
      // que el libro está en circulación y aquí solo va la disponibilidad.
      description: availabilitySummary(work, socialLocale),
      // La tarjeta de la obra y no la portada suelta: la portada es vertical
      // (231×400 la de este ejemplar) y la vista previa se dibuja apaisada, así
      // que se recortaba y perdía la marca al compartir el enlace en cualquier
      // sitio. La versión de la huella cambia la URL cuando cambia la ficha, de
      // modo que las cachés externas no sigan mostrando la tarjeta anterior.
      image: ogCardUrl(work),
      type: "book",
    }),
  };
}

export default async function Page({ params }: PageProps) {
  const { id } = await params;
  // El idioma va primero: la redirección de ediciones tiene que conservar el
  // prefijo (`/en/werk/…`), o quien lee en inglés acaba en la versión alemana.
  const locale = await getLocale();
  const work = getPublicWork(id);
  if (!work) notFound();
  // Cada obra tiene una sola URL pública: las demás ediciones redirigen.
  if (work.id !== id) permanentRedirect(localePath(locale, `/werk/${work.id}`));

  const viewer = await getSessionUser();
  const t = (text: string, vars?: Record<string, string | number>) => translate(locale, text, vars);
  const base = siteUrl();
  const language = LANGUAGE_ISO[work.language];
  // La ficha pública enlaza a la ficha completa (`/obra`), que es donde están
  // los ejemplares y el botón de pedir. Sin sesión, `/obra` redirige al acceso
  // y vuelve a esa misma página.
  const workPath = localePath(locale, `/werk/${work.id}`);
  const requestPath = localePath(locale, `/obra/${work.id}`);
  const summary = workSummary(work, locale);
  const identifiers = listBookIdentifiers(work.id);
  const contributors = listBookContributors(work.id);
  const authors = contributors.filter((contributor) => contributor.role === "author");
  const isbn = identifiers.find((identifier) => identifier.scheme === "isbn")?.value ?? work.isbn;
  const sameAs = identifiers
    .map((identifier) => identifier.url)
    .filter((url): url is string => Boolean(url));

  return (
    <SiteShell user={viewer} section="obra" title={work.title} rail={Boolean(viewer)}>
      <nav className="public-breadcrumb" aria-label={t("Ruta de navegación")}>
        <Link href={localePath(locale, "/descubrir")}>{t("Descubrir todos los libros")}</Link>
        <span className="public-breadcrumb-sep" aria-hidden="true">
          /
        </span>
        <span aria-current="page">{work.title}</span>
      </nav>

      <article className="book-detail public-work">
        {/* El orden del HTML es el de lectura en móvil: título, disponibilidad y
            acción primero; la portada después. En escritorio, las áreas de la
            rejilla devuelven la portada a la columna izquierda. */}
        <div className="book-detail-info public-work-head">
          <h1>{work.title}</h1>
          <p className="book-detail-author">{work.author}</p>

          {work.copies > 0 ? (
            <p className="public-work-availability">
              <MapPin size={14} aria-hidden="true" />
              <strong>
                {work.copies === 1 ? t("1 ejemplar") : t("{n} ejemplares", { n: work.copies })}
              </strong>
              {work.cities.length > 0 && (
                <>
                  <span aria-hidden="true">·</span>
                  {/* Con más de un ejemplar interesa saber cuántos hay en cada
                      ciudad; con uno solo, el número sería ruido. Si todas las
                      ciudades están ocultas no se pinta un separador vacío. */}
                  <span>
                    {work.cities
                      .map((city) => (work.copies > 1 ? `${city.city} (${city.copies})` : city.city))
                      .join(" · ")}
                  </span>
                </>
              )}
            </p>
          ) : (
            <p className="public-work-availability is-empty">
              {t(
                "Este libro todavía no tiene ejemplares disponibles. Si tienes uno, puedes ofrecerlo.",
              )}
            </p>
          )}

          <div className="public-work-actions">
            {work.copies > 0 ? (
              viewer ? (
                <Link href={requestPath} className="primary-button public-work-primary">
                  <BookOpen size={16} aria-hidden="true" /> {t("Pedir este libro")}
                </Link>
              ) : (
                <Link
                  href={authPath(requestPath)}
                  className="primary-button public-work-primary"
                >
                  <BookOpen size={16} aria-hidden="true" /> {t("Entrar para pedirlo")}
                </Link>
              )
            ) : (
              <Link
                href={localePath(locale, "/ofrecer")}
                className="primary-button public-work-primary"
              >
                <BookOpen size={16} aria-hidden="true" /> {t("Ofrecer un libro")}
              </Link>
            )}

            <Link
              href={localePath(locale, "/descubrir")}
              className="secondary-button public-work-secondary"
            >
              {t("Ver en el catálogo")}
            </Link>

            <div className="public-work-citation">
              <span>{t("Cómo citar")}:</span>
              <a className="secondary-button" href={`/api/werk/${work.id}/citation?format=ris`}>
                RIS
              </a>
              <a className="secondary-button" href={`/api/werk/${work.id}/citation?format=bibtex`}>
                BibTeX
              </a>
              <a className="secondary-button" href={`/api/werk/${work.id}/citation?format=csl-json`}>
                CSL-JSON
              </a>
              <Link
                className="secondary-button"
                href={localePath(locale, `/werk/${work.id}/melden`)}
              >
                {t("Informar de un error en la ficha")}
              </Link>
            </div>
          </div>
        </div>

        <div className={`book-detail-cover tone-${toneForId(work.id)}`}>
          <BookCover
            id={work.id}
            title={work.title}
            coverUrl={work.coverUrl}
            sizes="(max-width: 768px) 80vw, 260px"
            priority
          />
        </div>

        <div className="public-work-body">
          <dl className="detail-facts">
            <div>
              <dt>{t("Género")}</dt>
              <dd>{t(work.category)}</dd>
            </div>
            <div>
              <dt>{t("Idioma del libro")}</dt>
              <dd>{t(work.language)}</dd>
            </div>
            {work.isbn && (
              <div>
                <dt>ISBN</dt>
                <dd>{work.isbn}</dd>
              </div>
            )}
            {work.publisher && (
              <div>
                <dt>{t("Editorial")}</dt>
                <dd>{work.publisher}</dd>
              </div>
            )}
            {work.year && (
              <div>
                <dt>{t("Año de edición")}</dt>
                <dd>{work.year}</dd>
              </div>
            )}
            {work.series && (
              <div>
                <dt>{t("Colección")}</dt>
                <dd>{work.series}</dd>
              </div>
            )}
            {work.pages && (
              <div>
                <dt>{t("Páginas")}</dt>
                <dd>{work.pages}</dd>
              </div>
            )}
            {identifiers.length > 0 && (
              <div>
                <dt>{t("Identificadores")}</dt>
                <dd>
                  {identifiers.map((identifier) => (
                    <span key={identifier.id}>
                      {identifier.url ? (
                        <a href={identifier.url} target="_blank" rel="noreferrer">
                          {identifierLabel(identifier.scheme)}
                        </a>
                      ) : (
                        identifierLabel(identifier.scheme)
                      )}{" "}
                    </span>
                  ))}
                </dd>
              </div>
            )}
          </dl>
          {/* La sinopsis del catálogo (Open Library y DNB) ya no se publica:
              llega en el idioma de la edición, así que en una ficha alemana
              salía un párrafo en inglés bajo un rótulo que no lo describía.
              El texto sigue en `books.description`; lo que se retiró es su
              presentación en la ficha pública. */}
        </div>
      </article>

      {work.copies > 0 && (
        <section className="public-work-context">
          <p>
            {t(
              "Los ejemplares están en manos de quienes los ofrecen: se quedan ahí hasta que alguien los pide, y la entrega se acuerda entre las dos personas. La plataforma solo mantiene el índice.",
            )}
          </p>
        </section>
      )}

      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: JSON.stringify({
            "@context": "https://schema.org",
            "@type": "Book",
            name: work.title,
            description: summary,
            url: `${base}${workPath}`,
            ...(isbn ? { isbn } : {}),
            author:
              authors.length > 0
                ? authors.map((author) => ({
                    "@type": author.kind === "organisation" ? "Organization" : "Person",
                    name: author.name,
                    ...(author.wikidataId
                      ? { sameAs: `https://www.wikidata.org/wiki/${author.wikidataId}` }
                      : author.gndId
                        ? { sameAs: `https://d-nb.info/gnd/${author.gndId}` }
                        : {}),
                  }))
                : { "@type": "Person", name: work.author },
            ...(sameAs.length > 0 ? { sameAs } : {}),
            ...(work.pages ? { numberOfPages: work.pages } : {}),
            ...(language ? { inLanguage: language } : {}),
            ...(work.publisher
              ? { publisher: { "@type": "Organization", name: work.publisher } }
              : {}),
            ...(work.year && /^\d{4}$/.test(work.year) ? { datePublished: work.year } : {}),
            offers: {
              "@type": "Offer",
              url: `${base}${workPath}`,
              // Los ejemplares son de segunda mano: Google no debe anunciarlo
              // como un libro nuevo, y el vendedor es la propia comunidad.
              price: "0",
              priceCurrency: "EUR",
              itemCondition: "https://schema.org/UsedCondition",
              availability:
                work.copies > 0
                  ? "https://schema.org/InStock"
                  : "https://schema.org/OutOfStock",
              seller: { "@type": "Organization", name: "Wanderbibliothek", url: base },
              areaServed: work.cities.map((city) => ({ "@type": "City", name: city.city })),
            },
          }).replace(/</g, "\\u003c"),
        }}
      />
      {/* La miga visible («Descubrir» → obra) también en datos estructurados:
          es el rich result más barato que quedaba en las páginas indexables. */}
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: JSON.stringify({
            "@context": "https://schema.org",
            "@type": "BreadcrumbList",
            itemListElement: [
              {
                "@type": "ListItem",
                position: 1,
                name: t("Descubrir todos los libros"),
                item: `${base}${localePath(locale, "/descubrir")}`,
              },
              { "@type": "ListItem", position: 2, name: work.title, item: `${base}${workPath}` },
            ],
          }).replace(/</g, "\\u003c"),
        }}
      />
    </SiteShell>
  );
}
