import { after, connection } from "next/server";
import { redirect } from "next/navigation";
import WanderbibliothekApp from "@/components/wanderbibliothek-app";
import { getSessionUser } from "@/lib/auth";
import { readBuildInfo } from "@/lib/build-info";
import { VIEWS, homeCatalogLanguage, type View } from "@/lib/domain";
import { getLocale } from "@/lib/i18n-server";
import { publicActivity, publicStats } from "@/lib/public-data";
import { expireStaleRequestsThrottled, getSnapshot, listActivity } from "@/lib/repo";
import { logSearchMiss } from "@/lib/search-misses";
import { catalogParamsSchema } from "@/lib/validation";

/**
 * Renderiza el shell de la aplicación para una vista concreta.
 *
 * Cada vista tiene su propia ruta (`/`, `/descubrir`, `/estanteria`,
 * `/intercambios`, `/comunidad`), pero comparte este renderizador: así los
 * enlaces son compartibles y cada ruta puede cachearse por separado más
 * adelante. `/?view=x` sigue funcionando para no romper enlaces antiguos.
 */

/** Vistas que se pueden ver sin sesión. */
// La portada y el catálogo (Bücher entdecken) son públicos: enseñan obras y
// ejemplares, y quien no tiene cuenta puede ojear qué hay antes de registrarse.
// El resto (estantería, intercambios, comunidad) sigue pidiendo sesión.
const PUBLIC_VIEWS: readonly View[] = ["home", "discover"];

type RawParams = Record<string, string | string[] | undefined>;

const isView = (value: unknown): value is View =>
  typeof value === "string" && (VIEWS as readonly string[]).includes(value);

/** Un parámetro de la URL que puede venir repetido (`?language=a&language=b`). */
const primerValor = (value: string | string[] | undefined): string | null =>
  typeof value === "string" ? value : (value?.[0] ?? null);

export async function renderAppView(routeView: View, raw: RawParams, path: string) {
  // La vista depende de la sesión, los filtros y datos que cambian en cada
  // petición. `connection()` la marca como request-time: sin él, Next intenta
  // prerenderizar el cuerpo y avisa de valores inestables como `Date.now()`.
  await connection();

  // La ruta manda; en la portada se acepta `?view=x` por compatibilidad.
  const view: View = routeView === "home" && isView(raw.view) ? raw.view : routeView;
  const locale = await getLocale();

  const parsed = catalogParamsSchema.safeParse(raw);
  const params = parsed.success ? parsed.data : catalogParamsSchema.parse({});
  // El parámetro de la URL no puede cambiar la vista de la ruta.
  params.view = view;

  const user = await getSessionUser();
  if (!user && !PUBLIC_VIEWS.includes(view)) {
    const target = new URLSearchParams();
    for (const [key, value] of Object.entries(raw)) {
      if (typeof value === "string" && !["auth", "offer", "profile", "notifications", "next", "view"].includes(key)) {
        target.set(key, value);
      }
    }
    const query = target.toString();
    redirect(`/?auth=1&next=${encodeURIComponent(`${path}${query ? `?${query}` : ""}`)}`);
  }

  // `?profile=1` era la forma antigua de abrir los ajustes en un diálogo:
  // ahora la cuenta tiene página propia, así que los enlaces viejos se mueven.
  if (raw.profile === "1") redirect("/cuenta");
  // Igual con «ofrecer un libro»: era una ventana sobre la portada y ahora es
  // una página, así que los enlaces con `?offer=1` se redirigen a ella.
  if (raw.offer === "1") redirect("/ofrecer");

  // La actividad anónima se cachea; con sesión se filtra por bloqueos, así que
  // no puede salir de una copia compartida entre todas las personas.
  const [stats, activity] = await Promise.all([
    publicStats(),
    user ? Promise.resolve(listActivity(8, null, user.id)) : publicActivity(),
  ]);
  // La portada no ordena por cercanía ni por fecha: enseña una muestra del
  // catálogo (ver `shuffleOrder`). `shuffle` viaja aparte de la URL para que el
  // scroll infinito del catálogo siga trayendo páginas coherentes.
  //
  // La portada pide **doce** tarjetas: el estante enseña entre tres y cinco a
  // la vez y las flechas avanzan una pantalla, así que hacen falta varias
  // "páginas" de libros. Antes se pedían quince y once se ocultaban.
  const base = {
    ...params,
    shuffle: view === "home",
    pageSize: view === "home" ? 12 : params.pageSize,
  };
  // La portada arranca en el idioma de la interfaz (ver `homeCatalogLanguage`):
  // el alemán ve libros en alemán aunque no toque el filtro. El catálogo
  // (`/descubrir`) sigue completo, que es donde el filtro de idioma se ve y se
  // cambia.
  const idiomaDeLaPortada = view === "home" ? homeCatalogLanguage(locale, primerValor(raw.language)) : null;
  let snapshot = getSnapshot(
    user,
    idiomaDeLaPortada ? { ...base, language: idiomaDeLaPortada } : base,
    { stats, activity },
  );
  // Un catálogo joven puede no tener nada en ese idioma todavía: una portada
  // vacía diría que no hay libros, así que en ese caso se enseña la mezcla.
  if (idiomaDeLaPortada && snapshot.total === 0) {
    snapshot = getSnapshot(user, base, { stats, activity });
  }

  // La portada del primer ejemplar es el LCP del catálogo, pero la precarga la
  // pone `next/image` desde la tarjeta (`priority`): así apunta a la versión
  // reducida que el navegador va a pedir. Declararla aquí con la URL original
  // descargaba el JPG entero —hasta 4 MB— para una imagen que luego no se
  // usaba, porque el `<img>` pide `/_next/image`.

  // En desarrollo `after()` dispara un diagnóstico de Next; la caducidad queda
  // cubierta por el cron y las pruebas.
  if (user && process.env.NODE_ENV === "production") {
    after(async () => {
      try {
        expireStaleRequestsThrottled();
      } catch (error) {
        console.error("[repo] no se pudieron expirar solicitudes", error);
      }
    });
  }

  // Un cero en una búsqueda es una pista de catálogo, no un aviso para quien
  // busca: se guarda después de responder, sin usuario ni IP.
  if (view === "discover" && params.page === 1 && params.q.trim() && snapshot.total === 0) {
    after(async () => {
      try {
        logSearchMiss(params.q);
      } catch (error) {
        console.error("[search] no se pudo registrar la búsqueda sin resultados", error);
      }
    });
  }

  const rawNext = Array.isArray(raw.next) ? raw.next[0] : raw.next;
  const nextPath =
    typeof rawNext === "string" &&
    rawNext.startsWith("/") &&
    !rawNext.startsWith("//") &&
    !rawNext.startsWith("/\\")
      ? rawNext
      : null;
  // Un aviso puede enlazar al intercambio concreto (`/intercambios?t=req_…`).
  // La vista sigue siendo la lista, que es la que contiene los datos.
  const openExchangeId = view === "exchanges" ? primerValor(raw.t) : null;

  // El commit desplegado viaja al pie del armazón de cliente. Se lee aquí, en
  // el servidor, para que una instalación sin esa información diga `null` en
  // vez de enseñar un valor inventado.
  const build = readBuildInfo();

  return (
    <WanderbibliothekApp
      snapshot={snapshot}
      openAuth={raw.auth === "1"}
      openNotifications={raw.notifications === "1"}
      openExchangeId={openExchangeId}
      nextPath={nextPath}
      buildCommit={build.commit}
      buildCommitUrl={build.commitUrl}
      turnstileSiteKey={process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY?.trim() || null}
    />
  );
}

export type AppViewPageProps = {
  searchParams: Promise<RawParams>;
};
