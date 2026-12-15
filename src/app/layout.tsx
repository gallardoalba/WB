import type { Metadata, Viewport } from "next";
import { headers } from "next/headers";
import "./globals.css";
import { I18nProvider, type Messages } from "@/components/i18n-provider";
import { PwaRegister } from "@/components/pwa-register";
import { DE, EN, translate } from "@/lib/i18n";
import { getLocale, getSocialLocale } from "@/lib/i18n-server";
import { LOCALES, pick, type Locale } from "@/lib/locale";
import { messagesById } from "@/lib/message-id";
import { BRAND, MASTODON, REPOSITORY } from "@/lib/brand";
import { OG_COPY, OG_SIZE, ogImagePath } from "@/lib/og";
import { SITE_DESCRIPTION, SITE_TITLE } from "@/lib/seo";
import { siteUrl } from "@/lib/site";

export const viewport: Viewport = {
  // La barra del navegador sigue al tema: verde bosque en claro y azul noche
  // en oscuro (el mismo `--paper` del tema oscuro, para no cortar el fondo).
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#2f5741" },
    { media: "(prefers-color-scheme: dark)", color: "#070b14" },
  ],
};

/**
 * Datos estructurados de la marca (`WebSite` + `Organization`).
 *
 * Es lo que permite a Google asociar «Wanderbibliothek» con este dominio y no
 * tratarlo como un sitio huérfano; `sameAs` enlaza la entidad con el repositorio
 * público del proyecto.
 */
function siteSchema(locale: Locale) {
  const base = siteUrl();
  const description = pick(locale, SITE_DESCRIPTION);
  return {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "WebSite",
        "@id": `${base}/#website`,
        url: `${base}/`,
        name: BRAND,
        description,
        // El sitio se publica en todos los idiomas de la interfaz.
        inLanguage: [...LOCALES],
        publisher: { "@id": `${base}/#organization` },
      },
      {
        "@type": "Organization",
        "@id": `${base}/#organization`,
        name: BRAND,
        url: `${base}/`,
        description,
        logo: { "@type": "ImageObject", url: `${base}/icons/icon-512.png` },
        sameAs: [REPOSITORY, MASTODON],
      },
    ],
  };
}

/**
 * Diccionario alemán indexado por identificador: se calcula una vez por proceso
 * y es lo que viaja al navegador. Ver `src/lib/message-id.ts`.
 */
const DE_MESSAGES = messagesById(DE);
/** Lo mismo con el diccionario inglés: solo viaja a quien lee en inglés. */
const EN_MESSAGES = messagesById(EN);

/** Textos de cliente por idioma; el español es el origen y llega vacío. */
const MESSAGES: Record<Locale, Messages> = {
  es: {},
  de: DE_MESSAGES,
  en: EN_MESSAGES,
};

export async function generateMetadata(): Promise<Metadata> {
  const locale = await getLocale();
  const socialLocale = await getSocialLocale();
  const title = pick(locale, SITE_TITLE);
  const description = pick(locale, SITE_DESCRIPTION);
  const socialTitle = pick(socialLocale, SITE_TITLE);
  const socialDescription = pick(socialLocale, SITE_DESCRIPTION);
  // La tarjeta social se genera por idioma y tiene que ser la misma que anuncia
  // el `og:title`: si no, un enlace alemán se comparte con la tarjeta en
  // castellano. El idioma de la tarjeta sale de la URL canónica, no del
  // `Accept-Language` del rastreador (Mastodon pide en inglés).
  const ogImage = {
    url: ogImagePath(socialLocale),
    width: OG_SIZE.width,
    height: OG_SIZE.height,
    alt: translate(socialLocale, OG_COPY.alt),
  };
  return {
    metadataBase: new URL(siteUrl()),
    title: {
      default: title,
      template: `%s | ${BRAND}`,
    },
    description,
    applicationName: BRAND,
    manifest: "/manifest.webmanifest",
    icons: {
      icon: [
        { url: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
        { url: "/icons/icon-512.png", sizes: "512x512", type: "image/png" },
      ],
      apple: [{ url: "/icons/apple-touch-icon.png", sizes: "180x180" }],
    },
    appleWebApp: {
      capable: true,
      title: BRAND,
      statusBarStyle: "default",
    },
    // Sin `alternates` aquí: el canonical de la portada lo pone `app/page.tsx`.
    // Puesto en el layout lo heredarían las páginas que no lo definen, y
    // anunciarían «esta página es un duplicado de /».
    openGraph: {
      type: "website",
      locale: pick(socialLocale, { es: "es_ES", de: "de_DE", en: "en_GB" }),
      siteName: BRAND,
      title: socialTitle,
      description: socialDescription,
      images: [ogImage],
    },
    twitter: {
      // La imagen de Open Graph es 1200×630; con `summary` se recortaba.
      card: "summary_large_image",
      title: socialTitle,
      description: socialDescription,
      images: [ogImage],
    },
  };
}

/**
 * Aplica el tema guardado antes del primer pintado. Sin esto, quien eligió
 * «claro» sobre un sistema en oscuro ve un parpadeo en cada navegación SSR.
 */
const THEME_SCRIPT = `(function(){try{var s=localStorage.getItem("b2p-theme");var d=s==="light"||s==="dark"?s:(window.matchMedia("(prefers-color-scheme: dark)").matches?"dark":"light");document.documentElement.dataset.theme=d}catch(e){}})()`;

export default async function RootLayout({ children }: LayoutProps<"/">) {
  const locale = await getLocale();
  // La CSP usa nonce por petición: el script en línea debe llevarlo.
  const nonce = (await headers()).get("x-nonce") ?? undefined;
  return (
    // El script de tema escribe `data-theme` antes de hidratar: el atributo lo
    // pone el cliente y React debe tolerar la diferencia.
    <html lang={locale} data-scroll-behavior="smooth" suppressHydrationWarning>
      <head>
        <script nonce={nonce} dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
        {/* Enlace verificado del fediverso: Mastodon marca la cuenta como propia
            cuando esta página apunta a ella con `rel="me"`. Va en el encabezado
            y sin más valores de `rel` para que la comprobación no dependa de cómo
            los lea cada servidor. */}
        <link rel="me" href={MASTODON} />
        {/* El catálogo, en un lector de feeds: la única forma de seguir las
            novedades sin dar el correo ni abrir una cuenta. Va aquí y no en
            `metadata.alternates` porque las páginas que declaran su propio
            `canonical` sustituyen el objeto entero y perderían el enlace. */}
        <link
          rel="alternate"
          type="application/rss+xml"
          title={BRAND}
          href="/feed.xml"
        />
      </head>
      <body>
        {/* Datos estructurados de la marca. Google los lee aunque abajo
            hidrate la aplicación. `</` escapado para no cerrar el <script>. */}
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{
            __html: JSON.stringify(siteSchema(locale)).replace(/</g, "\\u003c"),
          }}
        />
        <I18nProvider locale={locale} messages={MESSAGES[locale]}>
          <PwaRegister />
          {children}
        </I18nProvider>
      </body>
    </html>
  );
}
