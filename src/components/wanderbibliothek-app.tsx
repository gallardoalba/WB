"use client";

import {
  useCallback,
  useEffect,
  useEffectEvent,
  useOptimistic,
  useRef,
  useState,
  useTransition,
  ViewTransition,
} from "react";
import type { KeyboardEvent, ReactNode } from "react";
import { usePathname, useRouter } from "next/navigation";
import Link from "next/link";
import dynamic from "next/dynamic";
import {
  Activity,
  ArrowDownUp,
  ArrowRight,
  Bell,
  BookOpen,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Compass,
  Heart,
  MapPin,
  MessageCircle,
  Plus,
  Search,
  SlidersHorizontal,
  TriangleAlert,
  Users,
  X,
} from "lucide-react";
import { CatalogFacets } from "./catalog-facets";
import { ZeroResultsSuggestions } from "./zero-results";
import { ListingCard } from "./listing-card";
import { OnboardingChecklist } from "./onboarding-checklist";
import { OnboardingTour } from "./onboarding-tour";
import { EmptyState } from "./empty-state";
import { AppSidebar } from "./app-sidebar";
import { AccountMenu } from "./account-menu";
import { ThemeToggle } from "./theme-toggle";
import { ReaderCard } from "./reader-card";
import { LocaleSwitcher } from "./locale-switcher";
import { RepositoryLink } from "./repository-link";
import { VerifyEmailBanner } from "./verify-email-banner";
import { MastodonLink } from "./mastodon-link";
import { FooterSeparator } from "./footer-sep";
import { BRAND, BRAND_FIRST, BRAND_SECOND } from "@/lib/brand";
import { SiteSearch } from "./site-search";
import { LinkHint } from "./link-hint";

// Los diálogos pesados (cripto E2E y QR, TOTP, escáner ISBN) solo se descargan
// cuando se abren: el catálogo no paga su bundle.
const ExchangeDialog = dynamic(() =>
  import("./dialogs/exchange-dialog").then((module) => module.ExchangeDialog),
);
function OfferFormLoading() {
  const { t } = useI18n();
  return <p className="empty-note">{t("Cargando…")}</p>;
}

const OfferForm = dynamic(() => import("./offer-form").then((module) => module.OfferForm), {
  loading: () => <OfferFormLoading />,
});
const NotificationsDialog = dynamic(() =>
  import("./dialogs/notifications-dialog").then((module) => module.NotificationsDialog),
);
/**
 * Estas piezas solo las pinta una vista concreta (comunidad o intercambios),
 * así que se descargan cuando de verdad se usan: antes viajaban en el paquete
 * inicial de la portada sin pintarse nunca. La previsualización del ejemplar se
 * queda estática a propósito: está montada siempre, así que su trozo llegaría a
 * la hidratación inicial y solo añadiría una espera.
 */
const ExchangesList = dynamic(() =>
  import("./exchanges-list").then((module) => module.ExchangesList),
);
/**
 * El diálogo de acceso no viaja en el paquete inicial: `LazyDialog` no lo monta
 * hasta que alguien pulsa «Entrar», y entonces se descarga. Es el trozo más
 * grande de los que se pintan en la primera pantalla y solo lo necesita quien
 * va a usarlo.
 */
const AuthDialog = dynamic(() =>
  import("./dialogs/auth-dialog").then((module) => module.AuthDialog),
);
import {
  CATALOG_LANGUAGES,
  CATEGORIES,
  SORTS,
  VIEW_PATHS,
  type ActivityView,
  type AppSnapshot,
  type CommunityTab,
  type ListingView,
  type SessionUser,
  type SortMode,
  type View,
} from "@/lib/domain";
import { api } from "@/lib/client-api";
import { formatNumber } from "@/lib/text";
import type { MessageKey } from "@/lib/i18n";
import { regionName } from "@/lib/cities";
import { localePath } from "@/lib/locale";
import { formatWhen, initialsOf, toneForId } from "@/lib/text";
import { useI18n } from "./i18n-provider";

/**
 * La criptografía del navegador, cargada a la primera.
 *
 * Se importa como valor en la primera sesión que abre una conversación, no al
 * arrancar: son unos kilobytes que el catálogo no necesita. Si la descarga
 * falla, se olvida la promesa para reintentarlo en la visita siguiente.
 */
let e2eModule: Promise<typeof import("@/lib/e2e")> | null = null;
function loadE2e() {
  e2eModule ??= import("@/lib/e2e").catch((error: unknown) => {
    e2eModule = null;
    throw error;
  });
  return e2eModule;
}

const ACTIVITY_COPY: Record<ActivityView["type"], MessageKey> = {
  published: "ha compartido",
  requested: "ha solicitado",
  accepted: "ha aceptado un intercambio de",
  completed: "ha completado un intercambio de",
};

const SORT_LABELS: Record<SortMode, MessageKey> = {
  near: "Más cercanos",
  recent: "Más recientes",
  title: "Título A–Z",
};

const RADIUS_OPTIONS = [0, 10, 25, 50, 100] as const;

const VIEW_LABELS = {
  home: "Inicio",
  discover: "Descubrir",
  shelf: "Mi estantería",
  community: "Comunidad",
  exchanges: "Intercambios",
  offer: "Ofrecer un libro",
} satisfies Record<View, MessageKey>;

const VIEW_TITLES = {
  discover: "La estantería comunitaria",
  shelf: "Tu estantería guardada",
  community: "La lectura se comparte",
  exchanges: "Tus intercambios",
  offer: "Cuéntanos qué libro ofreces",
} satisfies Record<Exclude<View, "home">, MessageKey>;

const COMMUNITY_TAB_LABELS: Record<CommunityTab, MessageKey> = {
  conversations: "Comentarios",
  activity: "Actividad",
  readers: "Lectores",
  lists: "Listas",
};

const COMMUNITY_TABS_ORDER = Object.keys(COMMUNITY_TAB_LABELS) as CommunityTab[];

/**
 * Monta el diálogo la primera vez que se abre y lo deja montado a partir de
 * ahí. Así su código no se carga al arrancar (era lo que retrasaba la
 * hidratación) y el cierre sigue teniendo su fundido.
 */
function LazyDialog({ open, children }: { open: boolean; children: ReactNode }) {
  // Ajuste de estado durante el render (patrón documentado por React): converge
  // en una pasada y evita un efecto que solo sirve para marcar «ya se abrió».
  const [visto, setVisto] = useState(open);
  if (open && !visto) setVisto(true);
  return visto ? <>{children}</> : null;
}

export default function WanderbibliothekApp({
  snapshot,
  openAuth = false,
  openNotifications = false,
  openExchangeId = null,
  nextPath = null,
  buildCommit = null,
  buildCommitUrl = null,
  turnstileSiteKey = null,
}: {
  snapshot: AppSnapshot;
  openAuth?: boolean;
  openNotifications?: boolean;
  /** Intercambio al que lleva un aviso (`/intercambios?t=req_…`). */
  openExchangeId?: string | null;
  nextPath?: string | null;
  /** Commit desplegado, tal y como lo publica `/api/version`. */
  buildCommit?: string | null;
  buildCommitUrl?: string | null;
  /**
   * Clave pública de Turnstile, leída en el servidor **en cada petición**.
   *
   * `NEXT_PUBLIC_*` se incrusta al compilar, y la imagen se compila en la CI,
   * donde esa variable no está: la release salió sin captcha mientras el
   * servidor seguía teniendo `TURNSTILE_SECRET`, así que el registro rechazaba
   * todas las altas. Como la clave es pública, viaja como prop y depende del
   * entorno del contenedor, no del build.
   */
  turnstileSiteKey?: string | null;
}) {
  const { user: sessionUser, view, filters, listings, total, page, pageSize, hasMore, requests, requestsTotal, archivedRequests, archivedRequestsTotal, activeRequests, activity, conversations, readers, readersTotal, publicLists, stats, unreadNotifications, unreadMessages, notifications, onboarding } = snapshot;
  /**
   * Entrada optimista: al iniciar sesión la cabecera pasa a «dentro» con la
   * respuesta del propio `POST /api/auth/login`, sin esperar a que termine el
   * `router.refresh()`. Cuando el refresco llega, el valor del servidor vuelve
   * a mandar (y si falla, la sesión optimista se descarta sola).
   */
  const [user, addOptimisticUser] = useOptimistic<SessionUser | null, SessionUser>(
    sessionUser,
    (_actual, next) => next,
  );
  const { t, locale } = useI18n();
  const REGION = regionName(locale);
  // Los enlaces conservan el prefijo del idioma de la página (`/es/…`): en una
  // versión en castellano el pie no puede llevar a la alemana.
  const href = (path: string) => localePath(locale, path);
  const router = useRouter();
  const pathname = usePathname();
  const [isPending, startTransition] = useTransition();

  // El campo de búsqueda es un borrador atado al `q` de la URL: si la URL
  // cambia (atrás/adelante, un enlace o un chip) el texto se resincroniza sin
  // un efecto que devuelva la consulta vieja al servidor.
  const [searchDraft, setSearchDraft] = useState({ query: filters.q, value: filters.q });
  // Los filtros secundarios (la distancia) se pliegan en móvil para que la
  // primera tarjeta no quede a 600 px del borde superior. El idioma ya no vive
  // ahí: va en la barra, a la derecha del orden.
  const [filtersOpen, setFiltersOpen] = useState(false);
  const activeFilters = filters.radius !== 0 ? 1 : 0;
  const search = searchDraft.query === filters.q ? searchDraft.value : filters.q;
  const setSearch = useCallback(
    (value: string) => setSearchDraft({ query: filters.q, value }),
    [filters.q],
  );
  const [authOpen, setAuthOpen] = useState(openAuth);
  const [authNext, setAuthNext] = useState<string | null>(null);
  // Marca que el diálogo se cierra porque el acceso salió bien: en ese caso la
  // navegación al destino se lleva los parámetros de la URL y limpiarlos aquí
  // competía con ella.
  const justLoggedIn = useRef(false);
  // Si la página llega con `?auth=1` en una navegación de cliente (el servidor
  // redirigiendo una vista privada), el estado inicial ya no se recalcula. Se
  // ajusta durante el render —el patrón que recomienda React para «estado que
  // depende de una prop»— en vez de con un efecto, que encadena renders.
  const [authProp, setAuthProp] = useState(openAuth);
  if (openAuth !== authProp) {
    setAuthProp(openAuth);
    if (openAuth) setAuthOpen(true);
  }
  const [notificationsOpen, setNotificationsOpen] = useState(openNotifications);
  const [exchangeId, setExchangeId] = useState<string | null>(openExchangeId);
  // Como en la vista previa: el diálogo se cierra con su propio estado para que
  // el ejemplar siga disponible mientras dura el fundido de salida.
  const [exchangeOpen, setExchangeOpen] = useState(Boolean(openExchangeId));
  // Si un aviso enlaza con `?t=` mientras la lista ya está abierta, la prop
  // cambia sin remontar la página: se ajusta durante el render, como `openAuth`.
  const [exchangeProp, setExchangeProp] = useState(openExchangeId);
  if (openExchangeId !== exchangeProp) {
    setExchangeProp(openExchangeId);
    if (openExchangeId) {
      setExchangeId(openExchangeId);
      setExchangeOpen(true);
    }
  }
  const [favoriteOverrides, setFavoriteOverrides] = useState<Record<string, boolean>>({});
  const [busyFavorite, setBusyFavorite] = useState<string | null>(null);
  const [toast, setToast] = useState<{ message: string; tone: "ok" | "error" } | null>(null);
  // El aviso no se desmonta de golpe: se marca `is-closing`, dura el fundido de
  // salida y entonces se retira. Es el mismo patrón que el diálogo, y sin él la
  // interfaz entraba suave y cerraba a saco.
  const [toastClosing, setToastClosing] = useState(false);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const toastCloseTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingFavorite = useRef<{ id: string; favorite: boolean } | null>(null);

  // Si una petición responde 401, la sesión ya no vale. Se reabre el acceso
  // con esta página como destino, en lugar de dejar al usuario ante un error
  // que no puede resolver por sí mismo.
  useEffect(() => {
    function onAuthRequired() {
      setAuthNext(`${window.location.pathname}${window.location.search}`);
      setAuthOpen(true);
    }
    window.addEventListener("wb:auth-required", onAuthRequired);
    return () => window.removeEventListener("wb:auth-required", onAuthRequired);
  }, []);

  const dismissToast = useCallback(() => {
    setToastClosing(true);
    if (toastCloseTimer.current) clearTimeout(toastCloseTimer.current);
    toastCloseTimer.current = setTimeout(() => {
      setToast(null);
      setToastClosing(false);
    }, 150);
  }, []);

  const notify = useCallback(
    (message: string, tone: "ok" | "error" = "ok") => {
      // Un aviso nuevo cancela la salida del anterior.
      if (toastCloseTimer.current) clearTimeout(toastCloseTimer.current);
      setToastClosing(false);
      setToast({ message, tone });
      if (toastTimer.current) clearTimeout(toastTimer.current);
      // Un error necesita más tiempo de lectura que una confirmación.
      toastTimer.current = setTimeout(dismissToast, tone === "error" ? 6000 : 3500);
    },
    [dismissToast],
  );

  const clearQueryParams = useCallback((...keys: string[]) => {
    const url = new URL(window.location.href);
    let changed = false;
    for (const key of keys) {
      if (url.searchParams.has(key)) {
        url.searchParams.delete(key);
        changed = true;
      }
    }
    if (changed) {
      window.history.replaceState(null, "", `${url.pathname}${url.search}${url.hash}`);
    }
  }, []);

  // Con sesión, `/?auth=1&next=X` no tiene nada que preguntar: se va al destino.
  // Pasa cuando el servidor redirige una vista privada justo después de entrar
  // (la sesión todavía no era visible para el servidor) o al abrir un enlace
  // viejo. Sin esto, la persona se quedaba en la portada con un `?next=` que
  // ya no llevaba a ninguna parte.
  useEffect(() => {
    if (!user || !authOpen) return;
    const destino = authNext ?? nextPath;
    if (destino) router.replace(destino);
    else clearQueryParams("auth", "offer");
  }, [user, authOpen, authNext, nextPath, router, clearQueryParams]);

  // Al iniciar sesión se crea (o recupera) el par de claves del navegador y se
  // publica solo la mitad pública. La privada no sale de IndexedDB.
  //
  // Se ejecuta una vez por cuenta, no en cada render: `router.refresh()`
  // devuelve un objeto `user` nuevo y, con la limpieza anterior, el efecto se
  // repetía en cada refresco (por ejemplo al aceptar un intercambio) y un corte
  // pasajero de esa petición hacía saltar el aviso de «no se pudo activar el
  // cifrado» aunque la clave ya estuviera publicada.
  const keysPublished = useRef<string | null>(null);
  useEffect(() => {
    if (!user || keysPublished.current === user.id) return;
    keysPublished.current = user.id;
    void (async () => {
      try {
        // La criptografía del navegador (y la identidad que publica la clave)
        // se descarga aquí y no viaja en el paquete inicial: quien solo viene a
        // mirar el catálogo no la necesita.
        const { ensureIdentity } = await loadE2e();
        const stored = await api<{
          keys: { platform: string; keyId: string }[];
        }>("/api/account/keys");
        // La identidad se busca por cuenta (`user.id`) y, si la cuenta es de
        // antes de la v55, solo se hereda el par del navegador cuando la clave
        // publicada coincide: así dos cuentas en el mismo navegador no acaban
        // compartiendo identidad.
        const web = stored.keys?.find((key) => key.platform === "web") ?? null;
        const identity = await ensureIdentity(user.id, { publishedKeyId: web?.keyId ?? null });
        // Solo se publica la **primera** clave de la ranura web. Sustituir una
        // existente exige la contraseña y se hace desde el perfil, nunca en
        // silencio al entrar. La app móvil publica su propia ranura.
        if (!web) {
          await api("/api/account/keys", {
            method: "PUT",
            body: { ...identity.publicJwk, platform: "web" },
          });
        }
      } catch {
        // Se deja reintentar en la próxima visita. No se avisa con un toast:
        // casi siempre es un corte pasajero, y la propia conversación ya dice
        // si de verdad falta la clave. Solo se avisa cuando el navegador no
        // puede cifrar, que sí se puede arreglar cambiando de navegador.
        keysPublished.current = null;
        // Si ni siquiera se pudo descargar el módulo, el aviso no explica nada.
        const { isEncryptionSupported } = await loadE2e().catch(() => ({
          isEncryptionSupported: () => false,
        }));
        if (!isEncryptionSupported()) {
          notify(t("No se pudo activar el cifrado de mensajes en este navegador."), "error");
        }
      }
    })();
  }, [notify, user, t]);

  // Mantiene viva la cookie de sesión mientras la persona sigue usando la app:
  // el servidor renueva la fila, pero la cookie del navegador también debe
  // actualizarse (máximo absoluto de 30 días).
  useEffect(() => {
    if (!user) return;
    const ping = () => {
      if (document.visibilityState === "visible") {
        void fetch("/api/auth/me", { cache: "no-store" }).catch(() => undefined);
      }
    };
    ping();
    document.addEventListener("visibilitychange", ping);
    const timer = setInterval(ping, 6 * 60 * 60 * 1000);
    return () => {
      document.removeEventListener("visibilitychange", ping);
      clearInterval(timer);
    };
  }, [user]);

  useEffect(() => {
    return () => {
      if (toastTimer.current) clearTimeout(toastTimer.current);
    };
  }, []);

  const navigate = useCallback(
    (patch: Record<string, string | number | undefined>) => {
      const next: Record<string, string | number | undefined> = {
        view,
        q: filters.q,
        category: filters.category,
        language: filters.language,
        sort: filters.sort,
        radius: filters.radius,
        shelf: filters.shelf,
        feed: filters.feed,
        tag: filters.tag,
        city: filters.city,
        condition: filters.condition,
        tab: filters.tab,
        scope: filters.scope,
        page,
        ...patch,
      };
      const params = new URLSearchParams();
      // Cambiar de vista empieza arriba; cambiar un filtro no mueve la página.
      // El desplazamiento lo hace el router **después** de pintar la vista
      // nueva: hacerlo a mano en el efecto dejaba la página a media altura
      // cuando el contenido nuevo todavía no tenía su altura definitiva.
      const cambiaVista = next.view !== view;
      // El idioma no cruza de una vista a otra: la portada lo elige por su
      // cuenta (el de la interfaz) y el catálogo arranca entero, que su barra ya
      // deja filtrarlo a mano. Dentro de una misma vista el filtro se conserva.
      if (!cambiaVista && next.language && next.language !== "Todos") {
        params.set("language", String(next.language));
      }
      if (next.q) params.set("q", String(next.q));
      if (next.category && next.category !== "Todos") params.set("category", String(next.category));
      if (next.sort && next.sort !== "near") params.set("sort", String(next.sort));
      if (Number(next.radius) > 0) params.set("radius", String(next.radius));
      if (next.shelf && next.shelf !== "all") params.set("shelf", String(next.shelf));
      if (next.feed && next.feed !== "all") params.set("feed", String(next.feed));
      if (next.tag) params.set("tag", String(next.tag));
      if (next.city) params.set("city", String(next.city));
      if (next.condition) params.set("condition", String(next.condition));
      if (next.tab && next.tab !== "conversations") params.set("tab", String(next.tab));
      if (next.scope && next.scope !== "region") params.set("scope", String(next.scope));
      if (Number(next.page) > 1) params.set("page", String(next.page));
      const query = params.toString();
      // Cada vista tiene su ruta: la URL queda compartible (`/estanteria?page=2`)
      // y conserva el prefijo del idioma (`/es/estanteria`).
      const targetPath = VIEW_PATHS[next.view as View];
      const target = targetPath ? localePath(locale, targetPath) : pathname;
      // Cambiar de vista empieza arriba; cambiar un filtro no mueve la página.
      // El desplazamiento lo hace el router **después** de pintar la vista
      // nueva: hacerlo a mano en el efecto dejaba la página a media altura
      // cuando el contenido nuevo todavía no tenía su altura definitiva.
      startTransition(() => {
        router.replace(query ? `${target}?${query}` : target, { scroll: cambiaVista });
      });
    },
    [filters.category, filters.city, filters.condition, filters.feed, filters.language, filters.q, filters.radius, filters.shelf, filters.sort, filters.tag, filters.tab, filters.scope, locale, page, pathname, router, view],
  );

  /**
   * Adelanta una vista cuando el puntero o el foco llegan al botón. La
   * navegación va por `router.replace` dentro de una transición, así que Next
   * no precarga nada por su cuenta (no hay `<Link>`): sin esto, el primer
   * cambio de vista siempre esperaba al servidor aunque el gesto se viera
   * venir. Con `partialPrefetching` la respuesta adelantada ya trae el armazón.
   */
  const prefetchView = useCallback(
    (target: View) => {
      router.prefetch(VIEW_PATHS[target]);
    },
    [router],
  );

  /**
   * Estante de la portada: una sola fila que se desliza. Las flechas mueven una
   * pantalla y se apagan en los extremos; en el móvil el arrastre funciona sin
   * más JS porque el contenedor lleva `scroll-snap`.
   */
  const shelfRef = useRef<HTMLDivElement | null>(null);
  const [shelfEdges, setShelfEdges] = useState({ start: true, end: false });

  const moverEstante = useCallback((direction: 1 | -1) => {
    const el = shelfRef.current;
    if (!el) return;
    const suave = !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    // Un poco menos que el ancho visible: así siempre asoma el canto de la
    // tarjeta siguiente, que es lo que invita a seguir mirando.
    el.scrollBy({
      left: direction * (el.clientWidth - 48),
      behavior: suave ? "smooth" : "auto",
    });
  }, []);

  // Las flechas solo se ofrecen cuando hay algo a ese lado. Se mide al montar,
  // al cambiar de vista, al redimensionar y al desplazar el estante.
  useEffect(() => {
    const el = shelfRef.current;
    if (view !== "home" || !el) return;
    const medir = () => {
      setShelfEdges((prev) => {
        const start = el.scrollLeft <= 2;
        const end = el.scrollLeft + el.clientWidth >= el.scrollWidth - 2;
        return prev.start === start && prev.end === end ? prev : { start, end };
      });
    };
    // En `requestAnimationFrame`: escribir estado en el cuerpo del efecto choca
    // con la regla `react-hooks/set-state-in-effect`.
    const raf = requestAnimationFrame(medir);
    el.addEventListener("scroll", medir, { passive: true });
    const observer = new ResizeObserver(medir);
    observer.observe(el);
    return () => {
      cancelAnimationFrame(raf);
      el.removeEventListener("scroll", medir);
      observer.disconnect();
    };
  }, [view, listings.length]);

  // Al cambiar de vista el foco sigue donde estaba y el lector de pantalla no
  // anuncia nada nuevo. Se mueve al título de la vista (que recibirá
  // `tabIndex={-1}`); en la primera pintura no se toca.
  //
  // El desplazamiento a la parte de arriba lo hace el router (`scroll: true`
  // solo cuando cambia la vista): aquí se repite por si la vista se cambia sin
  // pasar por `navigate`, y se aprovecha para dejar el foco en el título.
  const viewRef = useRef(view);
  useEffect(() => {
    if (viewRef.current === view) return;
    viewRef.current = view;
    window.scrollTo({ top: 0, left: 0 });
    const heading = document.querySelector<HTMLElement>("#main-content h1");
    // `preventScroll`: si no, enfocar el título vuelve a desplazar la página.
    heading?.focus({ preventScroll: true });
  }, [view]);

  // Un enlace con ancla desde otra página —el «Cómo funciona» de la ficha
  // pública, que apunta a `/#how-it-works-title`— dejaba a la persona en la
  // portada, arriba del todo: el router sube al principio y el navegador no
  // salta al ancla, porque el destino venía en el HTML y no es una navegación
  // nueva. Aquí se hace el salto a mano.
  //
  // Se sondea durante dos segundos en vez de leer el ancla una sola vez: al
  // montar la vista, el router todavía no ha escrito el `#…` (y la sección
  // tampoco está), así que una lectura única no encontraba nunca el destino.
  useEffect(() => {
    const limite = performance.now() + 2000;
    let vivo = true;
    let timer = 0;
    const saltar = () => {
      if (!vivo) return;
      const anchor = window.location.hash.slice(1);
      const target = anchor ? document.getElementById(anchor) : null;
      if (target) {
        // `instant`: el `scroll-behavior: smooth` del documento hacía que el
        // salto se quedara a medias (o no llegara a empezar) cuando coincidía
        // con el desplazamiento a cero de la vista nueva.
        target.scrollIntoView({ block: "start", behavior: "instant" });
        return;
      }
      if (performance.now() < limite) timer = window.setTimeout(saltar, 60);
    };
    saltar();
    return () => {
      vivo = false;
      window.clearTimeout(timer);
    };
  }, [pathname]);

  // Conserva los enlaces paginados antiguos: al cambiar de página, el foco entra
  // en el listado para que el teclado llegue al contenido nuevo.
  const pageRef = useRef(page);
  useEffect(() => {
    if (pageRef.current === page) return;
    pageRef.current = page;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    requestAnimationFrame(() => {
      const grid = document.getElementById("book-grid");
      if (!grid) return;
      grid.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "start" });
      const first = grid.querySelector<HTMLElement>(".book-card a");
      (first ?? grid).focus({ preventScroll: true });
    });
  }, [page]);

  // La primera tanda llega del servidor; las siguientes se añaden al asomar el
  // final de la cuadrícula. La estantería usa su ruta privada y el catálogo la
  // pública.
  type MoreState = {
    key: string;
    items: ListingView[];
    hasMore: boolean;
    nextPage: number;
  };
  const [more, setMore] = useState<MoreState | null>(null);
  // El estado de carga lleva la clave de los filtros: al cambiar de filtro se
  // ignora el anterior sin un efecto que escriba estado.
  const [load, setLoad] = useState<{ key: string; state: "loading" | "error" } | null>(null);
  // Clave de la tirada en curso. Se compara por clave y no con un simple
  // booleano: la petición de una estantería que se acaba de abandonar no debe
  // bloquear la de la estantería que ahora se está mirando.
  const loadingMore = useRef<string | null>(null);
  const sentinelRef = useRef<HTMLDivElement | null>(null);
  // Cambiar cualquier filtro (o la página de la URL) invalida lo ya cargado.
  const filterKey = [
    view,
    filters.q,
    filters.category,
    filters.language,
    filters.sort,
    filters.radius,
    filters.shelf,
    filters.feed,
    filters.tag,
    filters.city,
    filters.condition,
    page,
  ].join("|");
  // Una tirada puede volver cuando la persona ya cambió de filtro o de
  // estantería: entonces se descarta en vez de mezclar dos listas.
  const activeKey = useRef(filterKey);
  useEffect(() => {
    activeKey.current = filterKey;
  }, [filterKey]);

  const loadState = load && load.key === filterKey ? load.state : "idle";

  const currentMore = more && more.key === filterKey ? more : null;
  const visibleListings = currentMore ? [...listings, ...currentMore.items] : listings;
  const canLoadMore =
    (view === "discover" || view === "shelf") &&
    (currentMore ? currentMore.hasMore : hasMore);

  const loadMore = useCallback(async () => {
    if (
      loadingMore.current === filterKey ||
      !canLoadMore ||
      (view !== "discover" && view !== "shelf")
    ) {
      return;
    }
    loadingMore.current = filterKey;
    setLoad({ key: filterKey, state: "loading" });
    try {
      let data: { items: ListingView[]; page: number; hasMore: boolean };
      if (view === "shelf") {
        const query = new URLSearchParams({
          shelf: filters.shelf,
          page: String(currentMore?.nextPage ?? page + 1),
        });
        data = await api(`/api/shelf?${query.toString()}`);
      } else {
        // Una fila de la rejilla en este ancho (5 en pantalla ancha, 3 en
        // portátil). En una o dos columnas se piden cuatro para no encadenar
        // una petición por cada libro.
        const grid = document.getElementById("book-grid");
        const columns = grid
          ? getComputedStyle(grid).gridTemplateColumns.split(" ").filter(Boolean).length
          : 5;
        const pageSize = columns >= 3 ? Math.min(columns, 12) : 4;
        const query = new URLSearchParams({
          view: "discover",
          // El tamaño de cada tanda cambia con el ancho, así que el catálogo
          // continúa por desplazamiento en vez de por número de página.
          offset: String(visibleListings.length),
          pageSize: String(pageSize),
          sort: filters.sort,
        });
        if (filters.q) query.set("q", filters.q);
        if (filters.category !== "Todos") query.set("category", filters.category);
        if (filters.language !== "Todos") query.set("language", filters.language);
        if (filters.radius > 0) query.set("radius", String(filters.radius));
        if (filters.tag) query.set("tag", filters.tag);

        data = await api(`/api/listings?${query.toString()}`);
      }
      if (activeKey.current !== filterKey) return;
      setMore((previous) => {
        const base =
          previous?.key === filterKey
            ? previous
            : { key: filterKey, items: [], hasMore: true, nextPage: page + 1 };
        const seen = new Set([...listings, ...base.items].map((item) => item.id));
        const fresh = data.items.filter((item) => !seen.has(item.id));
        return {
          key: filterKey,
          items: [...base.items, ...fresh],
          hasMore: data.hasMore,
          nextPage: data.page + 1,
        };
      });
      setLoad(null);
    } catch {
      setLoad({ key: filterKey, state: "error" });
    } finally {
      if (loadingMore.current === filterKey) loadingMore.current = null;
    }
  }, [
    canLoadMore,
    currentMore?.nextPage,
    filterKey,
    filters.category,
    filters.language,
    filters.q,
    filters.radius,
    filters.shelf,
    filters.sort,
    filters.tag,
    listings,
    page,
    view,
    visibleListings.length,
  ]);

  // `useEffectEvent` para que el observer no se vuelva a montar cada vez que
  // cambia la identidad de `loadMore` (que depende de la lista y de todos los
  // filtros, o sea de casi todo): se suscribe por vista y aun así llama siempre
  // a la versión actual.
  const pedirMas = useEffectEvent(() => {
    void loadMore();
  });

  // Se vuelve a suscribir cuando cambia el filtro o llega una tanda nueva: si el
  // centinela sigue en pantalla no habría un aviso nuevo de intersección y la
  // lista se quedaría parada. Al observarlo otra vez, el navegador informa de su
  // estado actual y se sigue pidiendo mientras quede contenido.
  useEffect(() => {
    if ((view !== "discover" && view !== "shelf") || !canLoadMore) return;
    const node = sentinelRef.current;
    if (!node) return;
    // Sin margen extra: se pide justo cuando el final asoma, no antes.
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) pedirMas();
      },
      { rootMargin: "0px" },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [canLoadMore, view, filterKey, currentMore?.items.length]);

  const visibleSorts = user ? SORTS : SORTS.filter((sort) => sort !== "near");
  const sortValue = !user && filters.sort === "near" ? "recent" : filters.sort;
  // Un catálogo vacío no es lo mismo que una búsqueda sin resultados: en una
  // instancia recién instalada no hay filtros que limpiar.
  const emptyCatalog =
    view !== "shelf" &&
    total === 0 &&
    !filters.q &&
    !filters.tag &&
    filters.category === "Todos" &&
    filters.language === "Todos" &&
    filters.radius === 0 &&
    !filters.city &&
    !filters.condition;

  function clearFilters() {
    setSearch("");
    navigate({
      q: "",
      tag: "",
      city: "",
      condition: "",
      category: "Todos",
      language: "Todos",
      radius: 0,
      page: 1,
    });
  }

  // Teclado de las pestañas: flechas, Inicio y Fin (patrón tablist).
  const onCommunityTabKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const keys = ["ArrowRight", "ArrowLeft", "Home", "End"];
    if (!keys.includes(event.key)) return;
    event.preventDefault();
    const index = COMMUNITY_TABS_ORDER.indexOf(filters.tab);
    const nextIndex =
      event.key === "Home"
        ? 0
        : event.key === "End"
          ? COMMUNITY_TABS_ORDER.length - 1
          : (index + (event.key === "ArrowRight" ? 1 : -1) + COMMUNITY_TABS_ORDER.length) %
            COMMUNITY_TABS_ORDER.length;
    const next = COMMUNITY_TABS_ORDER[nextIndex];
    navigate({ tab: next, page: 1 });
    requestAnimationFrame(() => document.getElementById(`community-tab-${next}`)?.focus());
  };

  // Búsqueda con retardo: el filtrado se resuelve en el servidor. La navegación
  // va dentro de un `useEffectEvent` para que el temporizador solo se reinicie
  // cuando cambia lo que se escribe (antes lo reiniciaba cualquier re-render,
  // porque `navigate` cambia de identidad con la página y los filtros).
  const buscar = useEffectEvent(() => navigate({ q: search, page: 1 }));

  useEffect(() => {
    if (search === filters.q) return;
    const timer = setTimeout(() => buscar(), 350);
    return () => clearTimeout(timer);
  }, [search, filters.q]);

  // Entra la cuenta `nextUser` en la transición para que la cabecera cambie en
  // el mismo fotograma en que se pide la instantánea nueva al servidor.
  const refresh = useCallback(
    (nextUser?: SessionUser) => {
      startTransition(() => {
        if (nextUser) addOptimisticUser(nextUser);
        router.refresh();
      });
    },
    [addOptimisticUser, router],
  );

  const requireAuth = useCallback(() => {
    if (user) return true;
    setAuthOpen(true);
    return false;
  }, [user, setAuthOpen]);

  // Un aviso puede apuntar a un intercambio ya archivado: también se abre.
  const exchangeRequest = exchangeId
    ? requests.find((item) => item.id === exchangeId) ??
      archivedRequests.find((item) => item.id === exchangeId) ??
      null
    : null;

  const isFavorite = (id: string, fallback: boolean) => favoriteOverrides[id] ?? fallback;

  async function toggleFavorite(listingId: string, current: boolean) {
    if (!user) {
      pendingFavorite.current = { id: listingId, favorite: !current };
      setAuthOpen(true);
      return;
    }
    const next = !current;
    setFavoriteOverrides((overrides) => ({ ...overrides, [listingId]: next }));
    setBusyFavorite(listingId);
    try {
      await api(`/api/listings/${listingId}/favorite`, { method: "POST", body: { favorite: next } });
      refresh();
    } catch (error) {
      setFavoriteOverrides((overrides) => ({ ...overrides, [listingId]: !next }));
      notify(
        error instanceof Error ? error.message : t("No se pudo actualizar tu estantería."),
        "error",
      );
    } finally {
      setBusyFavorite(null);
    }
  }

  function openOffer() {
    if (!requireAuth()) return;
    navigate({ view: "offer", page: 1 });
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  async function markNotificationsRead() {
    try {
      await api("/api/notifications/read", { method: "POST" });
      refresh();
    } catch {
      notify(t("No se pudieron marcar los avisos como leídos."), "error");
    }
  }

  return (
    <main className="app-shell" aria-busy={isPending}>
      {isPending && <div className="nav-progress" role="progressbar" aria-label={t("Cargando")} />}
      <a className="skip-link" href="#main-content">
        {t("Saltar al contenido")}
      </a>

      {/* El panel lateral es de quien ha entrado: sin sesión no hay menú que
          enseñar (todo lo que hay dentro pide sesión). */}
      {user && (
      <AppSidebar
        user={user}
        view={view}
        unreadMessages={unreadMessages}
        unreadNotifications={unreadNotifications}
        activeRequests={activeRequests}
        onNavigate={(next) => navigate({ view: next, page: 1 })}
        onOpenAuth={() => setAuthOpen(true)}
        onOpenNotifications={() => setNotificationsOpen(true)}
        onLoggedOut={() => {
          refresh();
          notify(t("Has cerrado sesión."));
        }}
        onOffer={openOffer}
        onPrefetch={prefetchView}
      />
      )}

      <section className="main-panel">
        <header className="topbar">
          <Link href={href("/")} className="mobile-brand" aria-label="Wanderbibliothek">
            <span className="brand-mark">
              <BookOpen size={17} strokeWidth={2.2} />
            </span>
            <span>
              {BRAND_FIRST}
              <b>{BRAND_SECOND}</b>
            </span>
          </Link>
          <div className="breadcrumb">
            <Link href={href("/")} className="crumb-home">
              {t("Inicio")}
            </Link>
            {view !== "home" && (
              <>
                <span className="crumb-slash" aria-hidden="true">/</span>
                <strong>{t(VIEW_LABELS[view])}</strong>
              </>
            )}
          </div>
          {/* Mismo buscador global que el resto de páginas: obras, lectores y
              listas desde cualquier vista. En el catálogo y en la
              estantería no se pinta: ahí manda el filtro de la barra de
              herramientas, y dos campos con la misma lupa confundían. */}
          {view !== "discover" && view !== "shelf" && (
            <SiteSearch locale={locale} guest={!user} />
          )}
          <div className="topbar-actions">
            <RepositoryLink label={t("Código en GitHub")} />
            <LocaleSwitcher locale={locale} />
            <ThemeToggle />
            {user && (
              <button
                type="button"
                className="icon-button notification-button"
                /* La cifra del distintivo va también en el nombre accesible y
                   con el mismo texto que se ve («9+» cuando pasa de nueve):
                   quien usa dictado dice lo que lee, y el lector de pantalla
                   oye la misma cuenta. */
                aria-label={
                  unreadNotifications > 0
                    ? t("Notificaciones: {n} avisos sin leer", {
                        n: unreadNotifications > 9 ? "9+" : String(unreadNotifications),
                      })
                    : t("Notificaciones")
                }
                onClick={() => {
                  if (!requireAuth()) return;
                  setNotificationsOpen(true);
                }}
              >
                <Bell size={19} />
                {unreadNotifications > 0 && (
                  <i className="notification-count" aria-hidden="true">
                    {unreadNotifications > 9 ? "9+" : unreadNotifications}
                  </i>
                )}
              </button>
            )}
            <AccountMenu
              user={user}
              variant="topbar"
              unreadNotifications={unreadNotifications}
              onOpenAuth={() => setAuthOpen(true)}
              onOpenNotifications={() => setNotificationsOpen(true)}
              onLoggedOut={() => {
                refresh();
                notify(t("Has cerrado sesión."));
              }}
            />
          </div>
        </header>

        <div className="content-wrap home-content" id="main-content">
          {user && !user.emailVerified && <VerifyEmailBanner email={user.email} />}
          {view === "home" && (
            <section className="hero-banner">
              <div className="hero-copy">
                {/* La portada abre con la marca y su lema; el titular largo
                    («Los libros siguen viajando») repetía la idea del lema y
                    se ha retirado: una sola frase de marca y el párrafo. */}
                <h1 tabIndex={-1}>
                  <span className="hero-brand">{BRAND}</span>
                </h1>
                <p className="hero-tagline">
                  {t("Los libros viajan, las ideas conectan a las personas.")}
                </p>
                <p>
                  {t(
                    "Una biblioteca descentralizada impulsada por la comunidad que cree que el conocimiento crece cuando se comparten libros, ideas y experiencias. Gratis, sin publicidad, sin venta de datos, por la propiedad colectiva.",
                  )}
                </p>
                <button
                  type="button"
                  className="primary-button hero-cta"
                  onPointerEnter={() => prefetchView("discover")}
                  onFocus={() => prefetchView("discover")}
                  onClick={() => {
                    // El catálogo es público: se puede ojear sin cuenta. Pedir
                    // un libro concreto sí abrirá el acceso más adelante.
                    navigate({ view: "discover", page: 1 });
                    window.scrollTo({ top: 0, behavior: "smooth" });
                  }}
                >
                  {t("Explorar libros")} <ArrowRight size={16} />
                </button>
              </div>
              <div className="hero-stats">
                <div className="hero-stat">
                  <strong>{formatNumber(stats.available, locale)}</strong>
                  <span className="hero-stat-label">
                    {stats.available === 1 ? t("libro disponible") : t("libros disponibles")}
                  </span>
                </div>
                <div className="hero-stat">
                  <strong>{formatNumber(stats.completed, locale)}</strong>
                  <span className="hero-stat-label">
                    {stats.completed === 1 ? t("intercambio hecho") : t("intercambios hechos")}
                  </span>
                </div>
                <div className="hero-stat">
                  <strong>{formatNumber(stats.members, locale)}</strong>
                  <span className="hero-stat-label">
                    {stats.members === 1 ? t("lector registrado") : t("lectores registrados")}
                  </span>
                </div>
              </div>
            </section>
          )}

          {/* Los primeros pasos van justo bajo el héroe: es la única vista que
              abre quien acaba de registrarse y la tarjeta desaparece sola al
              completar las cuatro tareas. */}
          {view === "home" && user && <OnboardingChecklist progress={onboarding} />}

          {/* La portada no lleva titular: el héroe ya presenta la página y el
              h2 solo empujaba el estante hacia abajo. El nombre de la
              estantería vive ahora en «Descubrir». */}
          {view !== "home" && (
            <div className="section-heading">
              <div>
                <h1 tabIndex={-1}>{t(VIEW_TITLES[view])}</h1>
              </div>
            </div>
          )}

          {view === "community" ? (
            <div className="community-hub">
              {/* Las secciones primero: son la navegación del hub y estaban
                  escondidas dentro de la tarjeta del muro, después de un
                  encabezado que repetía el nombre de la pestaña activa. */}
              <div
                className="community-tabs"
                role="tablist"
                aria-label={t("Contenido de la comunidad")}
                onKeyDown={onCommunityTabKeyDown}
              >
                {COMMUNITY_TABS_ORDER.map((tab) => (
                  <button
                    key={tab}
                    type="button"
                    role="tab"
                    id={`community-tab-${tab}`}
                    aria-controls="feed-panel"
                    aria-selected={filters.tab === tab}
                    tabIndex={filters.tab === tab ? 0 : -1}
                    className={filters.tab === tab ? "feed-tab active" : "feed-tab"}
                    onClick={() => navigate({ tab, page: 1 })}
                  >
                    {tab === "conversations" ? (
                      <MessageCircle size={14} />
                    ) : tab === "activity" ? (
                      <Activity size={14} />
                    ) : tab === "readers" ? (
                      <Users size={14} />
                    ) : (
                      <Heart size={14} />
                    )}
                    {t(COMMUNITY_TAB_LABELS[tab])}
                  </button>
                ))}
              </div>
              <div className="community-toolbar">
                <p className="community-toolbar-note">
                  {filters.scope === "city" && user
                    ? t("Solo {city}", { city: user.city })
                    : filters.tab === "conversations"
                      ? filters.feed === "following"
                        ? t("Solo lo que publican las cuentas que sigues")
                        : t("Lo que la comunidad está leyendo y comentando")
                      : filters.tab === "activity"
                        ? t("Movimientos de la comunidad")
                        : filters.tab === "readers"
                          ? t("Personas activas con las que compartir lecturas")
                          : t("Listas de lectura que la comunidad comparte")}
                </p>
                <div className="feed-header-controls">
                  {user && (
                    <div className="feed-switch-group">
                      <span className="feed-switch-label">{t("Ámbito")}</span>
                    <div className="feed-switch" role="group" aria-label={t("Ámbito de la comunidad")}>
                      <button
                        type="button"
                        className={
                          filters.scope === "region"
                            ? "feed-switch-option active"
                            : "feed-switch-option"
                        }
                        aria-pressed={filters.scope === "region"}
                        onClick={() => navigate({ scope: "region", page: 1 })}
                      >
                        {t("Alemania y Austria")}
                      </button>
                      <button
                        type="button"
                        className={
                          filters.scope === "city" ? "feed-switch-option active" : "feed-switch-option"
                        }
                        aria-pressed={filters.scope === "city"}
                        onClick={() => navigate({ scope: "city", page: 1 })}
                      >
                        {user.city}
                      </button>
                    </div>
                    </div>
                  )}
                  {user && (filters.tab === "conversations" || filters.tab === "activity") && (
                    <div className="feed-switch-group">
                      <span className="feed-switch-label">{t("Mostrar")}</span>
                    <div className="feed-switch" role="group" aria-label={t("Filtrar el muro")}>
                      <button
                        type="button"
                        className={
                          filters.feed === "all" ? "feed-switch-option active" : "feed-switch-option"
                        }
                        aria-pressed={filters.feed === "all"}
                        onClick={() => navigate({ feed: "all", page: 1 })}
                      >
                        {t("Toda la comunidad")}
                      </button>
                      <button
                        type="button"
                        className={
                          filters.feed === "following" ? "feed-switch-option active" : "feed-switch-option"
                        }
                        aria-pressed={filters.feed === "following"}
                        onClick={() => navigate({ feed: "following", page: 1 })}
                      >
                        {t("Siguiendo")}
                      </button>
                    </div>
                    </div>
                  )}
                </div>
              </div>
              <section className="activity-feed">
                <div
                  role="tabpanel"
                  id="feed-panel"
                  aria-labelledby={`community-tab-${filters.tab}`}
                  tabIndex={0}
                >
                {filters.tab === "conversations" && conversations.length === 0 && (
                  <p className="empty-note">
                    {filters.feed === "following" ? (
                      <>
                        {t("Aquí aparecerá lo que publiquen las cuentas que sigues.")}{" "}
                        <Link href={href("/lectores")} className="inline-link">
                          {t("Encuentra lectores de tu región")}
                        </Link>
                        .
                      </>
                    ) : (
                      t("Todavía no hay conversaciones. Abre la primera desde la ficha de cualquier libro.")
                    )}
                  </p>
                )}
                {filters.tab === "conversations" &&
                  conversations.map((item) => (
                  <article className="conversation-item" key={item.id}>
                    <span className={`avatar activity-avatar tone-${toneForId(item.author.id)}`}>
                      {initialsOf(item.author.name)}
                    </span>
                    <div className="conversation-copy">
                      <p>
                        <strong>{item.author.name}</strong> {t("sobre")} <b>{item.bookTitle}</b>
                      </p>
                      <p className="conversation-excerpt">{item.excerpt}</p>
                      <span>
                        {formatWhen(item.createdAt, locale)} <i>·</i> {item.author.city} <i>·</i>{" "}
                        {item.replies === 1 ? t("1 respuesta") : t("{n} respuestas", { n: item.replies })}
                        {item.likes > 0 && ` · ${t("{n} me gusta", { n: item.likes })}`}
                      </span>
                    </div>
                    <Link
                      className="conversation-open"
                      href={href(`/obra/${item.bookId}#c-${item.id}`)}
                      aria-label={t("Abrir la conversación sobre {title}", { title: item.bookTitle })}
                    >
                      <ArrowRight size={16} />
                    </Link>
                  </article>
                ))}

                {filters.tab === "activity" && activity.length === 0 && (
                  <p className="empty-note">{t("Todavía no hay actividad. Comparte el primer libro.")}</p>
                )}
                {filters.tab === "activity" &&
                  activity.map((item) => (
                  <article className="activity-item" key={item.id}>
                    <span className={`avatar activity-avatar tone-${toneForId(item.id)}`}>
                      {item.actor ? initialsOf(item.actor) : "·"}
                    </span>
                    <div className="activity-copy">
                      <p>
                        <strong>{item.actor || t("Comunidad")}</strong> {t(ACTIVITY_COPY[item.type] ?? item.type)}{" "}
                        <b>{item.title}</b>
                      </p>
                      <span>
                        {formatWhen(item.createdAt, locale)} <i>·</i>{" "}
                        <Link href={href(`/libro/${item.listingId}`)} className="inline-link">
                          {t("ver el ejemplar")}
                        </Link>
                      </span>
                    </div>
                  </article>
                ))}

                {filters.tab === "readers" && (
                  <div className="community-section">
                    {readers.length === 0 ? (
                      <div className="community-empty">
                        <h3>{t("Todavía no hay lectores que mostrar")}</h3>
                        <p>{t("Publica un libro o abre una conversación para aparecer aquí.")}</p>
                      </div>
                    ) : (
                      <div className="reader-list community-readers">
                        {readers.map((reader) => (
                          <ReaderCard
                            key={reader.user.id}
                            reader={reader}
                            isAuthenticated={Boolean(user) && user?.id !== reader.user.id}
                          />
                        ))}
                      </div>
                    )}
                    <Link href={href("/lectores")} className="community-more link-pending">
                      {t("Ver {n} lectores", { n: readersTotal })}{" "}
                      <ArrowRight size={15} />
                      <LinkHint />
                    </Link>
                  </div>
                )}

                {filters.tab === "lists" && (
                  <div className="community-section">
                    {publicLists.length === 0 ? (
                      <div className="community-empty">
                        <h3>{t("Sin listas públicas todavía")}</h3>
                        <p>
                          {t(
                            "Crea una lista desde la ficha de cualquier libro y compártela con la comunidad.",
                          )}
                        </p>
                      </div>
                    ) : (
                      <ul className="community-lists">
                        {publicLists.map((list) => (
                          <li key={list.id}>
                            <Link href={href(`/listas/${list.id}`)} className="community-list-card">
                              <strong>{list.title}</strong>
                              <span>
                                {list.owner.name} ·{" "}
                                {list.items === 1 ? t("1 obra") : t("{n} obras", { n: list.items })}
                              </span>
                              {list.description && <p>{list.description}</p>}
                            </Link>
                          </li>
                        ))}
                      </ul>
                    )}
                    <Link href={href("/listas")} className="community-more">
                      {t("Todas las listas")} <ArrowRight size={15} />
                    </Link>
                  </div>
                )}
                </div>
              </section>
            </div>
          ) : view === "offer" ? (
            /* Publicar un libro, en su página: mismo shell y misma cabecera
               que el resto de vistas, pero con URL propia. */
            <section className="offer-page">
              <p className="offer-intro">
                {t("Escribe el ISBN y el resto de la ficha se rellena sola.")}
              </p>
              <OfferForm
                defaultCity={user?.city ?? ""}
                onCreated={(demand) => {
                  refresh();
                  notify(
                    demand === 1
                      ? t("Tu libro ya está en la comunidad y hay 1 persona esperándolo en tu ciudad.")
                      : demand > 1
                        ? t("Tu libro ya está en la comunidad y hay {n} personas esperándolo en tu ciudad.", {
                            n: demand,
                          })
                        : t("Tu libro ya está en la estantería de la comunidad."),
                  );
                  navigate({ view: "shelf", page: 1 });
                }}
              />
            </section>
          ) : view === "exchanges" ? (
            !user ? (
              <div className="empty-state">
                <span className="empty-icon">
                  <ArrowDownUp size={24} />
                </span>
                <h3>{t("Entra para ver tus intercambios")}</h3>
                <p>{t("Las solicitudes quedan ligadas a tu cuenta y se sincronizan en tus dispositivos.")}</p>
                <button type="button" className="primary-button" onClick={() => setAuthOpen(true)}>
                  {t("Entrar")} <ArrowRight size={16} />
                </button>
              </div>
            ) : (
              <ExchangesList
                requests={requests}
                total={requestsTotal}
                archivedRequests={archivedRequests}
                archivedTotal={archivedRequestsTotal}
                onOpen={(id) => {
                setExchangeId(id);
                setExchangeOpen(true);
              }}
                onExplore={() => navigate({ view: "discover" })}
                onChanged={refresh}
              />
            )
          ) : (
            <>
              {view === "shelf" && user && (
                <div className="shelf-tabs" role="group" aria-label={t("Filtrar estantería")}>
                  {([
                    ["all", "Todo"],
                    ["saved", "Guardados"],
                    ["mine", "Mis publicaciones"],
                  ] as const).map(([value, label]) => (
                    <button
                      key={value}
                      type="button"
                      aria-pressed={filters.shelf === value}
                      className={filters.shelf === value ? "category-tab selected" : "category-tab"}
                      onClick={() => navigate({ shelf: value, page: 1 })}
                    >
                      {t(label)}
                    </button>
                  ))}
                </div>
              )}
              <div className="discovery-tools" hidden={view === "home"}>
                <div className="category-tabs" role="group" aria-label={t("Filtrar por género")}>
                  {["Todos", ...CATEGORIES].map((category) => (
                    <button
                      key={category}
                      type="button"
                      aria-pressed={filters.category === category}
                      className={
                        filters.category === category ? "category-tab selected" : "category-tab"
                      }
                      onClick={() => navigate({ category, page: 1 })}
                    >
                      {t(category)}
                    </button>
                  ))}
                </div>
                <div className="filter-toolbar">
                  <div className="search-field">
                    <Search size={15} aria-hidden="true" />
                    <label className="sr-only" htmlFor="catalog-search">
                      {t("Buscar libros por título, autor o ciudad")}
                    </label>
                    <input
                      id="catalog-search"
                      placeholder={t("Título, autor o ciudad")}
                      value={search}
                      onChange={(event) => setSearch(event.target.value)}
                    />
                    {search && (
                      <button
                        type="button"
                        className="search-clear"
                        aria-label={t("Limpiar búsqueda")}
                        onClick={() => {
                          setSearch("");
                          navigate({ q: "", page: 1 });
                        }}
                      >
                        <X size={13} />
                      </button>
                    )}
                  </div>
                  <span className="result-count" role="status" aria-live="polite">
                    {total} {total === 1 ? t("libro") : t("libros")}
                  </span>
                  <div className="sort-select">
                    <label className="sr-only" htmlFor="catalog-sort">
                      {t("Ordenar libros")}
                    </label>
                    <select
                      id="catalog-sort"
                      value={sortValue}
                      onChange={(event) => navigate({ sort: event.target.value, page: 1 })}
                    >
                      {visibleSorts.map((sort) => (
                        <option key={sort} value={sort}>
                          {t(SORT_LABELS[sort])}
                        </option>
                      ))}
                    </select>
                    <ChevronDown size={14} aria-hidden="true" />
                  </div>
                  {/* El idioma va aquí, a la derecha del orden: se usa tanto
                      como el orden y antes estaba escondido tras «Filtros». */}
                  <div className="language-filter">
                    <label className="sr-only" htmlFor="catalog-language">
                      {t("Idioma del libro")}
                    </label>
                    <select
                      id="catalog-language"
                      value={filters.language}
                      onChange={(event) => navigate({ language: event.target.value, page: 1 })}
                    >
                      {CATALOG_LANGUAGES.map((language) => (
                        <option key={language} value={language}>
                          {language === "Todos" ? t("Todos los idiomas") : t(language)}
                        </option>
                      ))}
                    </select>
                    <ChevronDown size={14} aria-hidden="true" />
                  </div>
                </div>
                {/* El panel plegable solo existe si hay algo dentro (la
                    distancia pide ciudad): si no, «Filtros» abría un hueco
                    vacío en el móvil. */}
                {user?.city && (
                  <>
                <button
                  type="button"
                  className="filters-toggle"
                  aria-expanded={filtersOpen}
                  aria-controls="catalog-secondary-filters"
                  onClick={() => setFiltersOpen((open) => !open)}
                >
                  <SlidersHorizontal size={15} aria-hidden="true" />
                  {t("Filtros")}
                  {activeFilters > 0 && <span className="filters-count">{activeFilters}</span>}
                  <ChevronDown size={14} aria-hidden="true" className="filters-chevron" />
                </button>
                <div
                  className={filtersOpen ? "filter-secondary is-open" : "filter-secondary"}
                  id="catalog-secondary-filters"
                >
                  {user && user.city && (
                    <div className="radius-filter" role="group" aria-label={t("Distancia desde tu ciudad")}>
                      <MapPin size={14} aria-hidden="true" />
                      <span>{t("Distancia")}</span>
                      {RADIUS_OPTIONS.map((radius) => (
                        <button
                          key={radius}
                          type="button"
                          aria-pressed={filters.radius === radius}
                          className={
                            filters.radius === radius ? "filter-chip selected" : "filter-chip"
                          }
                          onClick={() => navigate({ radius, page: 1 })}
                        >
                          {radius === 0
                            ? t("Sin límite")
                            : t("Hasta {n} km", { n: radius })}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
                  </>
                )}
                {view === "discover" && (
                  <CatalogFacets
                    filters={{
                      q: filters.q,
                      category: filters.category,
                      language: filters.language,
                      tag: filters.tag,
                      radius: filters.radius,
                      city: filters.city,
                      condition: filters.condition,
                    }}
                    onSelect={(patch) => navigate({ ...patch, page: 1 })}
                  />
                )}
                {(filters.q || filters.tag || filters.city || filters.condition) && (
                  <div className="active-filters">
                    {filters.q && (
                      <button
                        type="button"
                        className="filter-chip"
                        onClick={() => {
                          setSearch("");
                          navigate({ q: "", page: 1 });
                        }}
                      >
                        {t("Búsqueda: {value}", { value: filters.q })} <X size={12} />
                      </button>
                    )}
                    {filters.tag && (
                      <button
                        type="button"
                        className="filter-chip"
                        onClick={() => navigate({ tag: "", page: 1 })}
                      >
                        {t(filters.tag)} <X size={12} />
                      </button>
                    )}
                    {filters.city && (
                      <button
                        type="button"
                        className="filter-chip"
                        onClick={() => navigate({ city: "", page: 1 })}
                      >
                        {filters.city} <X size={12} />
                      </button>
                    )}
                    {filters.condition && (
                      <button
                        type="button"
                        className="filter-chip"
                        onClick={() => navigate({ condition: "", page: 1 })}
                      >
                        {t(filters.condition)} <X size={12} />
                      </button>
                    )}
                    <button type="button" className="inline-link" onClick={clearFilters}>
                      {t("Limpiar filtros")}
                    </button>
                  </div>
                )}
              </div>

              {/* Las tarjetas se cruzan en fundido al cambiar de filtro o de
                  pestaña: mismo sitio, otro contenido. La `key` con los filtros
                  es la que provoca el cruce. */}
              <ViewTransition
                key={filterKey}
                name="catalog"
                share="auto"
                enter="auto"
                default="none"
              >
              {/* Sin titular visible, pero el estante sigue siendo una sección
                  con nombre: si no, los títulos de las tarjetas (h3) colgarían
                  de la marca y se saltarían un nivel. */}
              {view === "home" && (
                <h2 className="sr-only">{t("La estantería comunitaria")}</h2>
              )}
              <div className={view === "home" ? "home-shelf" : undefined}>
                {view === "home" && (
                  <button
                    type="button"
                    className="shelf-arrow prev"
                    aria-label={t("Ir a la página anterior")}
                    disabled={shelfEdges.start}
                    onClick={() => moverEstante(-1)}
                  >
                    <ChevronLeft size={20} aria-hidden="true" />
                  </button>
                )}
              <div
                ref={shelfRef}
                className={
                  view === "home"
                    ? "book-grid home-grid is-carousel"
                    : `book-grid view-${view}`
                }
                id="book-grid"
                tabIndex={-1}
                aria-busy={isPending || loadState === "loading" || undefined}
              >
                {isPending &&
                  listings.length === 0 &&
                  Array.from({ length: pageSize }, (_, index) => (
                    <div className="skeleton-card" key={index} aria-hidden="true">
                      <div className="skeleton-cover" />
                      <div className="skeleton-body">
                        <span className="skeleton-line short" />
                        <span className="skeleton-line" />
                        <span className="skeleton-line medium" />
                      </div>
                    </div>
                  ))}
                <div className={isPending ? "book-grid-content is-pending" : "book-grid-content"}>
                {visibleListings.map((listing, index) => {
                  const favorite = isFavorite(listing.id, listing.isFavorite);
                  return (
                    <ListingCard
                      key={listing.id}
                      listing={listing}
                      priority={(view === "discover" || view === "shelf") && index === 0}
                      headingLevel={view === "home" ? 3 : 2}
                      // Sin sesión, la tarjeta lleva a la ficha pública de la
                      // obra: se puede ojear sin cuenta y trae el botón para
                      // entrar y pedirla. Antes abría una vista previa en un
                      // diálogo que se quedaba a medias y no se podía compartir.
                      href={user ? undefined : `/werk/${listing.bookId}`}
                      // El corazón solo vive en «Descubrir»: en la portada
                      // tapaba la portada en móvil y el estante es para ojear.
                      actions={
                        view === "discover" ? (
                        <button
                          type="button"
                          className={favorite ? "favorite-button is-favorite" : "favorite-button"}
                          aria-pressed={favorite}
                          aria-label={
                            favorite
                              ? t("Quitar {title} de mi estantería", { title: listing.title })
                              : t("Guardar {title} en mi estantería", { title: listing.title })
                          }
                          // `disabled` quitaría el foco al botón mientras se
                          // guarda; se marca como ocupado y se ignora el clic.
                          aria-disabled={busyFavorite === listing.id || undefined}
                          onClick={() => {
                            if (busyFavorite === listing.id) return;
                            toggleFavorite(listing.id, favorite);
                          }}
                        >
                          <Heart size={17} fill={favorite ? "currentColor" : "none"} />
                        </button>
                        ) : undefined
                      }
                    />
                  );
                })}

                {visibleListings.length === 0 && (
                  <EmptyState
                    icon={<BookOpen size={24} />}
                    title={
                      view === "shelf" && !user
                        ? t("Entra para guardar tu estantería")
                        : emptyCatalog
                          ? t("Todavía no hay ejemplares en el catálogo.")
                          : t("No encontramos libros por aquí.")
                    }
                    hint={
                      view === "shelf" && !user
                        ? t("Inicia sesión para conservar tus favoritos y publicaciones.")
                        : emptyCatalog
                          ? t("Si tienes un libro para compartir, publícalo y empezará a circular.")
                          : t("Prueba con otro título, autor o género.")
                    }
                    action={
                      view === "shelf" && !user ? (
                      <button type="button" className="primary-button small" onClick={() => setAuthOpen(true)}>
                        {t("Entrar")}
                      </button>
                      ) : emptyCatalog ? (
                        user ? (
                          <button type="button" className="primary-button small" onClick={openOffer}>
                            {t("Ofrecer un libro")}
                          </button>
                        ) : (
                          <button type="button" className="primary-button small" onClick={() => setAuthOpen(true)}>
                            {t("Entrar")}
                          </button>
                        )
                      ) : (
                        <button
                          type="button"
                          className="primary-button small"
                          onClick={clearFilters}
                        >
                          {t("Limpiar filtros")}
                        </button>
                      )
                    }
                  />
                )}
                {visibleListings.length === 0 && !emptyCatalog && view !== "shelf" && (
                  <ZeroResultsSuggestions
                    filters={{
                      q: filters.q,
                      category: filters.category,
                      language: filters.language,
                      tag: filters.tag,
                      radius: filters.radius,
                      city: filters.city,
                      condition: filters.condition,
                    }}
                    onSelect={(patch) => navigate({ ...patch, page: 1 })}
                    onClear={clearFilters}
                  />
                )}
                </div>
              </div>
                {view === "home" && (
                  <button
                    type="button"
                    className="shelf-arrow next"
                    aria-label={t("Ir a la página siguiente")}
                    disabled={shelfEdges.end}
                    onClick={() => moverEstante(1)}
                  >
                    <ChevronRight size={20} aria-hidden="true" />
                  </button>
                )}
              </div>
              </ViewTransition>

              {/* «Cómo funciona» va **después** del catálogo: en un móvil de
                  390 px, entre el héroe y este bloque se iban 421 px y el
                  primer libro quedaba a 1,3 pantallas de distancia. Explica
                  el mecanismo, así que se lee mejor después de haber visto
                  que hay libros de verdad. */}
              {view === "home" && (
                <section className="how-it-works" aria-labelledby="how-it-works-title">
                  <h2 id="how-it-works-title">{t("Cómo funciona")}</h2>
                  <ol>
                    <li>
                      <span className="how-step" aria-hidden="true">
                        1
                      </span>
                      <h3>{t("Comparte")}</h3>
                      <p>
                        {t(
                          "Publica el libro que desees poner a disposición de la comunidad, con su estado y tu ciudad.",
                        )}
                      </p>
                    </li>
                    <li>
                      <span className="how-step" aria-hidden="true">
                        2
                      </span>
                      <h3>{t("Encuentra")}</h3>
                      <p>
                        {t(
                          "Busca por título, autoría o tema y filtra por distancia e idioma.",
                        )}
                      </p>
                    </li>
                    <li>
                      <span className="how-step" aria-hidden="true">
                        3
                      </span>
                      <h3>{t("Quedad y confirmad")}</h3>
                      <p>
                        {t(
                          "Acordáis la entrega en la conversación. Quien la hace confirma la entrega y quien recibe el libro confirma la recepción. El ejemplar pasa a la estantería de quien lo recibe y puede volver a circular.",
                        )}
                      </p>
                    </li>
                  </ol>
                  <p className="how-note">
                    {t(
                      "No hace falta que os cambiéis libros entre vosotros: lo que hoy das, mañana lo recibe otra persona. La plataforma solo mantiene el índice; el ejemplar está en posesión de quien lo ofrece.",
                    )}
                  </p>
                </section>
              )}

              {(view === "discover" || view === "shelf") &&
                (total > pageSize || loadState === "loading") && (
                <div className="catalog-more">
                  <span className="catalog-more-status" role="status" aria-live="polite">
                    {loadState === "loading"
                      ? t("Cargando más libros…")
                      : t("Mostrando {shown} de {total}", {
                          shown: visibleListings.length,
                          total,
                        })}
                  </span>
                  {loadState === "error" && (
                    <button
                      type="button"
                      className="secondary-button small"
                      onClick={() => {
                        setLoad(null);
                        void loadMore();
                      }}
                    >
                      {t("Reintentar")}
                    </button>
                  )}
                  {/* El scroll infinito depende de un `IntersectionObserver`:
                      si no dispara (navegador antiguo, hidratación a medias,
                      un contenedor que no hace scroll) la lista se quedaba
                      corta sin salida. Este botón es el plan B y, de paso, la
                      forma natural de seguir con el teclado. */}
                  {loadState === "idle" && canLoadMore && (
                    <button
                      type="button"
                      className="secondary-button small"
                      onClick={() => void loadMore()}
                    >
                      {t("Ver más libros")}
                    </button>
                  )}
                  {/* Centinela del scroll infinito: cuando entra en pantalla se
                      pide la fila siguiente. */}
                  <div ref={sentinelRef} className="catalog-sentinel" aria-hidden="true" />
                </div>
              )}
            </>
          )}

          <footer className="page-footer">
            <span>{t("Hecho para que las historias sigan viajando.")}{" "}</span>
            {user && (
              <>
                <nav className="footer-links" aria-label={t("Secciones de la comunidad")}>
                  <Link href={href("/lectores")} className="link-pending">
                    {t("Lectores")}
                    <LinkHint />
                  </Link>
                  <FooterSeparator />
                  <Link href={href("/listas")} className="link-pending">
                    {t("Listas")}
                    <LinkHint />
                  </Link>
                </nav>
                <FooterSeparator />
              </>
            )}
            {/* Sin sesión también: la política de privacidad hay que poder
                leerla antes de crear la cuenta, y la documentación técnica
                antes de desplegar la instancia. */}
            <nav
              className="footer-links legal-links"
              aria-label={t("Información y documentación")}
            >
              <Link href={href("/descubrir")} className="link-pending">
                {t("Descubrir todos los libros")}
                <LinkHint />
              </Link>
              <FooterSeparator />
              <Link href={href("/datenschutz")}>{t("Privacidad")}</Link>
              <FooterSeparator />
              <Link href={href("/aviso-legal")}>{t("Aviso legal")}</Link>
              <FooterSeparator />
              <Link href={href("/projekt")}>{t("El proyecto")}</Link>
              <FooterSeparator />
              <Link href={href("/normas")}>{t("Normas")}</Link>
              <FooterSeparator />
              <Link href={href("/techdoc")}>{t("Documentación")}</Link>
              <FooterSeparator />
              <MastodonLink />
            </nav>
            <FooterSeparator />
            {buildCommit && buildCommitUrl ? (
              <span className="footer-build">
                {t("Código desplegado")}{" "}
                <a href={buildCommitUrl} target="_blank" rel="noreferrer">
                  {buildCommit.slice(0, 7)}
                </a>
                {"."}{" "}
              </span>
            ) : null}
            <span>
              {t("Comunidad abierta")} · {stats.cities}{" "}
              {t(stats.cities === 1 ? "ciudad de" : "ciudades de")} {REGION}
            </span>
          </footer>
        </div>
      </section>

      {user && (
      <div className="mobile-bottom-nav" role="navigation" aria-label={t("Navegación móvil")}>
        <button
          type="button"
          className={
            view === "home" || view === "discover" ? "mobile-active" : ""
          }
          aria-current={view === "home" || view === "discover" ? "page" : undefined}
          onPointerEnter={() => prefetchView("discover")}
          onClick={() => navigate({ view: "discover", page: 1 })}
        >
          <Compass size={19} />
          <span>{t("Descubrir")}</span>
        </button>
        <button
          type="button"
          className={view === "shelf" ? "mobile-active" : ""}
          aria-current={view === "shelf" ? "page" : undefined}
          aria-label={user ? undefined : t("Entra para ver tu estantería")}
          onPointerEnter={() => prefetchView("shelf")}
          onClick={() => (requireAuth() ? navigate({ view: "shelf", page: 1 }) : undefined)}
        >
          <Heart size={19} />
          <span>{t("Estantería")}</span>
        </button>
        <button
          type="button"
          className={view === "offer" ? "mobile-add mobile-active" : "mobile-add"}
          aria-current={view === "offer" ? "page" : undefined}
          aria-label={t("Ofrecer un libro")}
          onClick={openOffer}
        >
          <span className="mobile-add-icon" aria-hidden="true">
            <Plus size={18} />
          </span>
          <span>{t("Ofrecer")}</span>
        </button>
        <button
          type="button"
          className={view === "exchanges" ? "mobile-active" : ""}
          aria-current={view === "exchanges" ? "page" : undefined}
          aria-label={user ? undefined : t("Entra para ver tus intercambios")}
          onPointerEnter={() => prefetchView("exchanges")}
          onClick={() => (requireAuth() ? navigate({ view: "exchanges", page: 1 }) : undefined)}
        >
          <span className="mobile-nav-icon">
            <ArrowDownUp size={19} />
            {user && unreadMessages > 0 && (
              <span className="mobile-nav-badge" aria-hidden="true">
                {unreadMessages > 9 ? "9+" : unreadMessages}
              </span>
            )}
          </span>
          {/* En la barra inferior el hueco es de ~58 px: «Intercambios» no cabe
              y se partía por la mitad. «Tratos» cabe y no se confunde con
              «cambios» de ajustes. */}
          <span>{t("Tratos")}</span>
          {user && unreadMessages > 0 && (
            <span className="sr-only">
              {unreadMessages === 1
                ? t("1 mensaje sin leer")
                : t("{n} mensajes sin leer", { n: unreadMessages })}
            </span>
          )}
        </button>
        <button
          type="button"
          className={view === "community" ? "mobile-active" : ""}
          aria-current={view === "community" ? "page" : undefined}
          aria-label={user ? undefined : t("Entra para participar en la comunidad")}
          onPointerEnter={() => prefetchView("community")}
          onClick={() => (requireAuth() ? navigate({ view: "community", page: 1 }) : undefined)}
        >
          <Users size={19} />
          <span>{t("Comunidad")}</span>
        </button>
      </div>
      )}

      {toast && (
        <div
          className={`toast${toast.tone === "error" ? " toast-error" : ""}${
            toastClosing ? " is-closing" : ""
          }`}
          role={toast.tone === "error" ? "alert" : "status"}
        >
          {toast.tone === "error" ? <TriangleAlert size={17} /> : <Check size={17} />}
          {toast.message}
          <button type="button" aria-label={t("Cerrar aviso")} onClick={dismissToast}>
            <X size={15} />
          </button>
        </div>
      )}

      {/* El tour solo se ofrece en la portada y a quien todavía no ha publicado
          ni pedido nada; con `?tour=1` se reabre desde la cuenta. */}
      {user && (
        <OnboardingTour
          autoStart={
            // `sessionUser` es el valor del servidor: tras un acceso optimista
            // llega con el refresco, y así no se abre el tour de una cuenta con
            // recorrido solo porque el snapshot todavía sea el anónimo.
            Boolean(sessionUser) &&
            view === "home" &&
            !onboarding.published &&
            !onboarding.requested
          }
        />
      )}

      <LazyDialog open={authOpen && !user}>
      <AuthDialog
        turnstileSiteKey={turnstileSiteKey}
        open={authOpen && !user}
        onClose={() => {
          pendingFavorite.current = null;
          setAuthOpen(false);
          setAuthNext(null);
          // Tras un acceso correcto, la navegación al destino se lleva los
          // parámetros: un `replaceState` aquí competía con el `router.push`
          // y, con el servidor en frío, lo cancelaba (la persona acababa en
          // `/?next=…` sin llegar al libro).
          if (justLoggedIn.current) justLoggedIn.current = false;
          else clearQueryParams("auth", "offer");
        }}
        onSuccess={(nextUser) => {
          const target = authNext ?? nextPath;
          const pending = pendingFavorite.current;
          pendingFavorite.current = null;
          justLoggedIn.current = true;
          notify(t("Sesión iniciada. ¡Buena lectura!"));
          // Una sola navegación. Encadenar `router.refresh()` y
          // `router.push()` dejaba dos peticiones compitiendo por el router y
          // la de la ficha llegaba antes de que el servidor viera la sesión,
          // así que la redirigía a `/?auth=1&next=…`. El `push` ya pide la
          // instantánea nueva al servidor, así que el refresco sobra.
          if (target) {
            startTransition(() => {
              addOptimisticUser(nextUser);
              router.push(target);
            });
          } else {
            refresh(nextUser);
          }
          if (pending) {
            void api(`/api/listings/${pending.id}/favorite`, {
              method: "POST",
              body: { favorite: pending.favorite },
            })
              .then(() => {
                setFavoriteOverrides((overrides) => ({ ...overrides, [pending.id]: pending.favorite }));
                notify(
                  pending.favorite
                    ? t("Guardado en tu estantería.")
                    : t("Quitado de tu estantería."),
                );
                refresh();
              })
              .catch(() => notify(t("No se pudo actualizar tu estantería."), "error"));
          }
        }}
      />
      </LazyDialog>

      <LazyDialog open={notificationsOpen}>
      <NotificationsDialog
          open={notificationsOpen}
        onClose={() => {
          setNotificationsOpen(false);
          clearQueryParams("notifications");
        }}
        notifications={notifications}
        unread={unreadNotifications}
        onMarkRead={markNotificationsRead}
        onRefresh={refresh}
      />
      </LazyDialog>

      {exchangeRequest && (
        <ExchangeDialog
          // Cada intercambio es un contexto distinto: al cambiar de uno a otro
          // no puede quedar armada la confirmación ni la valoración del anterior.
          key={exchangeRequest.id}
          open={exchangeOpen}
          onClose={() => {
            setExchangeOpen(false);
            clearQueryParams("t");
          }}
          request={exchangeRequest}
          onChanged={refresh}
        />
      )}
    </main>
  );
}
