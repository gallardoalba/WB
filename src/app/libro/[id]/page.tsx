import Link from "next/link";
import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { MapPin, MessageCircle, Route } from "lucide-react";
import { BookCover } from "@/components/book-cover";
import { ListingActions } from "@/components/listing-actions";
import { SiteShell } from "@/components/site-shell";
import { requirePageUser } from "@/lib/page-auth";
import { translate } from "@/lib/i18n";
import { getLocale } from "@/lib/i18n-server";
import { regionName } from "@/lib/cities";
import { localePath, pick } from "@/lib/locale";
import { getCopyJourney, getListing, countBookComments } from "@/lib/repo";
import { socialMetadata } from "@/lib/social";
import {
  formatDistance,
  formatMonth,
  formatNumber,
  formatWhen,
  initialsOf,
  toneForId,
} from "@/lib/text";

type PageProps = { params: Promise<{ id: string }> };

export const instant = false;

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { id } = await params;
  const locale = await getLocale();
  const listing = getListing(id, null);
  if (!listing) {
    // Igual que en los perfiles: la respuesta se emite antes de saber que el
    // ejemplar no existe, así que se resuelve con `noindex` en los metadatos.
    return {
      title: pick(locale, {
        es: "Libro no disponible",
        de: "Buch nicht verfügbar",
        en: "Book not available",
      }),
      robots: { index: false, follow: false },
    };
  }
  // Los metadatos no llevan el nombre de quien publica: se generan también sin
  // sesión (`getListing(id, null)`), y ahí la identidad va enmascarada. Se
  // describe el ejemplar por la ciudad, que es lo que ayuda a decidir.
  const availability = listing.status === "available"
    ? "available"
    : listing.status === "given"
      ? "given"
      : "reserved";
  const description = pick(locale, {
    es: availability === "available"
      ? `Ejemplar de «${listing.title}», de ${listing.author}, disponible para intercambio en ${listing.city}.`
      : availability === "given"
        ? `Ejemplar de «${listing.title}», de ${listing.author}, en ${listing.city}. Ya se entregó y no está disponible para intercambio.`
        : `Ejemplar de «${listing.title}», de ${listing.author}, en ${listing.city}. Está reservado y no se puede pedir ahora.`,
    de: availability === "available"
      ? `Exemplar von «${listing.title}» von ${listing.author}, zum Tauschen in ${listing.city} verfügbar.`
      : availability === "given"
        ? `Exemplar von «${listing.title}» von ${listing.author} in ${listing.city}. Bereits übergeben und nicht mehr zum Tausch verfügbar.`
        : `Exemplar von «${listing.title}» von ${listing.author} in ${listing.city}. Reserviert und derzeit nicht anfragbar.`,
    en: availability === "available"
      ? `A copy of «${listing.title}» by ${listing.author}, available to exchange in ${listing.city}.`
      : availability === "given"
        ? `A copy of «${listing.title}» by ${listing.author} in ${listing.city}. Already handed over and no longer available for exchange.`
        : `A copy of «${listing.title}» by ${listing.author} in ${listing.city}. Reserved and cannot be requested right now.`,
  });
  return {
    title: `${listing.title} — ${listing.author}`,
    description,
    alternates: { canonical: `/libro/${listing.id}` },
    robots: { index: false, follow: true },
    ...socialMetadata({
      locale,
      path: `/libro/${listing.id}`,
      title: `${listing.title} — ${listing.author}`,
      description,
      image: listing.coverUrl,
      type: "book",
    }),
  };
}

export default async function Page({ params }: PageProps) {
  const { id } = await params;
  const locale = await getLocale();
  const t = (text: string, vars?: Record<string, string | number>) => translate(locale, text, vars);
  const user = await requirePageUser(`/libro/${id}`);
  const listing = getListing(id, user?.id ?? null);
  if (!listing) notFound();

  // Mismo filtro que el hilo de la obra: sin bloqueos ni cuentas suspendidas.
  const comments = countBookComments(listing.bookId, user?.id ?? null);
  // El recorrido se calcula solo si esta copia ha cambiado de manos alguna vez:
  // sin `from_listing_id` no hay cadena que recorrer y la consulta sobra.
  const journey = listing.travelled
    ? getCopyJourney(listing.id, user?.id ?? null)
    : null;

  return (
    <SiteShell user={user} section="obra" title={listing.title}>
      <article className="book-detail">
        <div className={`book-detail-cover tone-${toneForId(listing.id)}`}>
          <BookCover
            id={listing.id}
            title={listing.title}
            coverUrl={listing.coverUrl}
            sizes="(max-width: 700px) 70vw, 280px"
          />
          <span className="condition-tag">{t(listing.condition)}</span>
        </div>

        <div className="book-detail-info">
          <h1>{listing.title}</h1>
          <p className="book-detail-author">{listing.author}</p>

          {listing.notes && <p className="detail-notes">{listing.notes}</p>}

          <dl className="detail-facts">
            <div>
              <dt>{t("Estado")}</dt>
              <dd>{t(listing.condition)}</dd>
            </div>
            <div>
              <dt>{t("Ciudad")}</dt>
              <dd>{listing.city}</dd>
            </div>
            <div>
              <dt>{t("Distancia")}</dt>
              <dd>{formatDistance(listing.distanceKm, locale)}</dd>
            </div>
            {listing.isbn && (
              <div>
                <dt>ISBN</dt>
                <dd>{listing.isbn}</dd>
              </div>
            )}
            <div>
              <dt>{t("Publicado")}</dt>
              <dd>{formatWhen(listing.createdAt, locale)}</dd>
            </div>
            {listing.travelled && (
              <div>
                <dt>{t("Procedencia")}</dt>
                <dd className="provenance-value">
                  <Route size={13} aria-hidden="true" />
                  {t("Viajó por Wanderbibliothek")}
                </dd>
              </div>
            )}
          </dl>

          <Link href={localePath(locale, `/obra/${listing.bookId}`)} className="work-link">
            <MessageCircle size={15} />
            {comments === 0
              ? t("Abrir la conversación sobre este libro")
              : comments === 1
                ? t("1 comentario sobre este libro")
                : t("{n} comentarios sobre este libro", { n: comments })}
          </Link>

          <Link href={localePath(locale, `/u/${listing.owner.id}`)} className="owner-badge">
            <span className={`avatar tone-${toneForId(listing.owner.id)}`}>
              {initialsOf(listing.owner.name)}
            </span>
            <span>
              <strong>
                {listing.isMine && listing.status === "given"
                  ? t("Entregado")
                  : listing.isMine
                    ? t("Tu publicación")
                    : listing.owner.name}
              </strong>
              <small>
                <MapPin size={11} /> {listing.city}
              </small>
            </span>
          </Link>

          {/* El género cierra el bloque de datos. Las acciones van fuera, en
              una barra a todo el ancho bajo la portada. */}
          <span className="book-category">{t(listing.category)}</span>
        </div>

        <ListingActions
          listingId={listing.id}
          bookId={listing.bookId}
          hasUploadedCover={listing.coverUrl?.startsWith("/api/cover/book/") ?? false}
          listingTitle={listing.title}
          ownerName={listing.owner.name}
          status={listing.status}
          isMine={listing.isMine}
          canEdit={listing.isMine || Boolean(user?.isAdmin)}
          isFavorite={listing.isFavorite}
          isAuthenticated={Boolean(user)}
          myRequestStatus={listing.myRequestStatus}
          condition={listing.condition}
          category={listing.category}
          city={listing.city}
          notes={listing.notes}
          tags={listing.tags}
          author={listing.author}
          language={listing.language}
          publisher={listing.publisher}
          year={listing.year}
          series={listing.series}
        />
      </article>

      {journey && (
        <section className="book-journey" aria-labelledby="book-journey-title">
          <div className="book-journey-head">
            <h2 id="book-journey-title">{t("El viaje de este ejemplar")}</h2>
            <p>
              {journey.km > 0
                ? t(
                    "Ha pasado por {n} lectores y ha recorrido {km} km entre ciudades.",
                    {
                      n: formatNumber(journey.readers, locale),
                      km: formatNumber(journey.km, locale),
                    },
                  )
                : t("Ha pasado por {n} lectores.", {
                    n: formatNumber(journey.readers, locale),
                  })}
            </p>
          </div>
          <ol className="journey-route">
            {journey.stops.map((stop, index) => (
              <li key={`${stop.since}-${index}`}>
                <span className="journey-dot" aria-hidden="true" />
                <span className="journey-where">{stop.city || t("Una ciudad")}</span>
                <span className="journey-when">{formatMonth(stop.since, locale)}</span>
              </li>
            ))}
          </ol>
          <p className="book-journey-note">
            {journey.hidden
              ? t("Este recorrido solo lo ves tú: lo has ocultado en tu cuenta.")
              : t("Se cuentan ciudades y meses, nunca las personas que lo tuvieron.")}
          </p>
        </section>
      )}

      <p className="detail-footer">
        {t("Wanderbibliothek no aloja archivos: los intercambios son de ejemplares físicos entre lectores.")}
      </p>

      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: JSON.stringify({
            "@context": "https://schema.org",
            "@type": "Book",
            name: listing.title,
            author: { "@type": "Person", name: listing.author },
            ...(listing.isbn ? { isbn: listing.isbn } : {}),
            offers: {
              "@type": "Offer",
              areaServed: {
                "@type": "City",
                name: listing.city,
                containedInPlace: {
                  "@type": "AdministrativeArea",
                  name: regionName(locale),
                },
              },
              price: 0,
              priceCurrency: "EUR",
              availability:
                listing.status === "available"
                  ? "https://schema.org/InStock"
                  : "https://schema.org/OutOfStock",
            },
          }).replace(/</g, "\\u003c"),
        }}
      />
    </SiteShell>
  );
}
