/**
 * Documentación técnica de la plataforma (`/techdoc`).
 *
 * Es un resumen para entender cómo funciona el proyecto. El detalle completo
 * —rutas, tablas, migraciones, variables y operación— vive en
 * `DOCUMENTATION.md`; aquí solo se explica lo necesario y se enlaza allí.
 *
 * Igual que `legal.ts`, el texto se compone por idioma en lugar de pasar por el
 * diccionario: son párrafos largos y `i18n.ts` solo debe llevar textos de
 * interfaz. Los identificadores (rutas, ficheros, variables) son los mismos en
 * las tres versiones.
 */

import { REPOSITORY } from "./brand";
import { SCHEMA_VERSION } from "./db/schema";
import type { Locale } from "./i18n";
import { EN } from "./technical-en";
import { TECH_DOC_UPDATED } from "./technical-meta";

export type DocBlock =
  | { kind: "p"; text: string }
  | { kind: "list"; items: string[] }
  /** Lista con una etiqueta en negrita delante: no depende de Markdown. */
  | { kind: "terms"; items: { label: string; text: string }[] }
  | { kind: "code"; lines: string[] }
  | { kind: "table"; head: string[]; rows: string[][] }
  | { kind: "links"; items: { label: string; href: string; note: string }[] };

export type DocSection = { id: string; heading: string; blocks: DocBlock[] };

export type TechnicalDocument = {
  title: string;
  updated: string;
  intro: string[];
  sections: DocSection[];
};

const ES: TechnicalDocument = {
  title: "Documentación técnica",
  updated: TECH_DOC_UPDATED,
  intro: [
    "Cómo funciona Wanderbibliothek, en lo esencial: qué piezas tiene, cómo se protegen los datos y qué se puede verificar. El detalle completo —rutas, tablas, migraciones, variables y operación— está en `DOCUMENTATION.md`, en el repositorio.",
    "Está pensada para quien va a leer el código, desplegarlo o auditar qué guarda. Esta página describe el código que ejecuta la instancia que la sirve.",
  ],
  sections: [
    {
      id: "resumen",
      heading: "Resumen",
      blocks: [
        {
          kind: "p",
          text: "Monolito modular en Next.js 16 (App Router con Cache Components), TypeScript en modo estricto y SQLite con `better-sqlite3`. Un solo proceso: SQLite admite un escritor y el bus de avisos en vivo vive en memoria.",
        },
        {
          kind: "p",
          text: "El catálogo no depende de servicios externos obligatorios: Open Library y la DNB aportan datos bibliográficos, las portadas se sirven desde esta instancia y el correo y las notificaciones push se configuran aparte.",
        },
        {
          kind: "p",
          text: "La portada enseña tres cifras y una fila de libros en el idioma de la interfaz. El código está bajo licencia AGPL-3.0 y esta página describe la instancia que la sirve.",
        },
      ],
    },
    {
      id: "funciones",
      heading: "Qué ofrece",
      blocks: [
        {
          kind: "list",
          items: [
            "Catálogo público organizado en obras, ediciones y ejemplares: búsqueda FTS5 con filtros por tema, idioma, estado y distancia; los datos bibliográficos se completan con la DNB y Open Library y las portadas las sube la comunidad.",
            "Intercambios sin dinero ni envíos: una solicitud reserva el ejemplar, el dueño acepta o rechaza y las dos partes confirman la entrega; al cerrarse, quien recibe estrena una copia propia y el recorrido agregado del libro queda sin nombres.",
            "Listas de lectura, búsquedas guardadas con alertas, directorio de lectoras cercanas, reseñas, comentarios por obra, seguimiento y un boletín con doble confirmación.",
            "Mensajería de extremo a extremo en intercambios y mensajes directos, notificaciones en la aplicación, por correo y Web Push, e interfaz completa en alemán, castellano e inglés.",
            "Privacidad y control: exportación completa en JSON bajo contraseña y 2FA, borrado de cuenta, sin analítica de terceros y con el catálogo público agregado por ciudad.",
          ],
        },
      ],
    },
    {
      id: "arquitectura",
      heading: "Arquitectura",
      blocks: [
        {
          kind: "code",
          lines: [
            "src/",
            "  proxy.ts             CSP con nonce y cabeceras de seguridad",
            "  app/                 páginas y manejadores de ruta (App Router)",
            "    api/               rutas HTTP, todas por route()",
            "    styles/            tokens y estilos",
            "  components/          estructura de servidor e islas de cliente",
            "  lib/",
            "    db/                SQLite, esquema base (v2) y migraciones (v3–v86)",
            "    repo/              consultas SQL por dominio",
            "    validation.ts      esquemas Zod con mensajes traducidos",
            "    route.ts           sesión, cuerpo, cuota, origen y errores",
            "    e2e*.ts            cifrado de extremo a extremo (v1 y v2)",
            "    public-api.ts      API pública de solo lectura y exportación",
            "    transparency.ts    instantáneas firmadas y verificables",
            "tests/                 pruebas unitarias y de integración",
            "e2e/                   pruebas de navegador con Playwright",
            "deploy/                systemd, nginx y guía de despliegue",
          ],
        },
        {
          kind: "p",
          text: "El armazón de las páginas internas es un Server Component (`site-shell.tsx`); solo hidratan las islas interactivas. La portada, el catálogo, la estantería, los intercambios y la comunidad usan la isla `wanderbibliothek-app`.",
        },
        {
          kind: "p",
          text: "Las 98 rutas de la API pasan por `route()` (`src/lib/route.ts`), que aplica sesión, validación, cuota, guardia de origen, traducción de errores y cabeceras de traza; las dos imágenes Open Graph (`route.tsx`) quedan fuera porque no devuelven JSON. Las consultas viven en `src/lib/repo/` y la caché pública se invalida con la etiqueta `public-data`.",
        },
        {
          kind: "p",
          text: "La interfaz se publica en alemán sin prefijo y en `/es/…` y `/en/…` con `hreflang` y canonical propios; las tarjetas sociales siguen el idioma de la URL canónica y no el `Accept-Language` del rastreador.",
        },
      ],
    },
    {
      id: "funcionamiento",
      heading: "Cómo funciona",
      blocks: [
        {
          kind: "list",
          items: [
            "Catálogo: `works` agrupa las ediciones (`books`) y cada ejemplar (`listings`) indica su estado y su ciudad; la búsqueda usa FTS5 y las obras se agrupan por `books.work_id`.",
            "Intercambios: una solicitud reserva el ejemplar, el dueño acepta o rechaza y el cierre es bilateral; al completarse, quien recibe estrena su propia copia. Las solicitudes sin respuesta caducan a los 14 días y la valoración puntúa a la persona, no al libro.",
            "Mensajería: los mensajes van cifrados de extremo a extremo. v1 usa una clave por ranura de plataforma; v2 añade identidad por dispositivo, claves de un solo uso y Double Ratchet con libolm/vodozemac. Los dispositivos nuevos usan vodozemac y libolm queda como respaldo de lectura; el límite es de cinco dispositivos, el primer contacto es TOFU y no hay protección postcuántica.",
            "Cuentas: sesión en cookie `httpOnly`, TOTP opcional para cualquier cuenta y obligatorio para moderación en producción, códigos de recuperación, exportación JSON con contraseña y 2FA, y borrado completo.",
            "Privacidad: el catálogo público no lleva nombres, no hay analítica de terceros; los avisos leídos se purgan a los 90 días y los avisos y eventos de actividad a los 180, y las copias por correo o push usan enlaces opacos.",
            `Esquema: \`PRAGMA user_version\` (actual: v${SCHEMA_VERSION}) con ${SCHEMA_VERSION - 2} escalones desde la v2; las migraciones publicadas no se reescriben.`,
          ],
        },
      ],
    },
    {
      id: "api-publica",
      heading: "API pública de lectura",
      blocks: [
        {
          kind: "p",
          text: "Sin sesión y sin datos personales: la API pública devuelve solo obras con ejemplares disponibles, agregadas por ciudad, con `Cache-Control: no-store` y cuotas por IP. El contrato y los ejemplos están en `docs/public-api.md`.",
        },
        {
          kind: "list",
          items: [
            "`GET /api/public/works?limit=50&offset=0` y `GET /api/public/works/{id}`: catálogo paginado y ficha de una obra.",
            "`GET /api/public/export?format=json|csv&limit=1000&offset=0`: exportación acotada; 1000 obras por defecto, máximo 5000, con `X-Total-Count`, `X-Limit` y `X-Offset`.",
            "`GET /api/public/openapi.json`: contrato OpenAPI 3.1; `GET /feed.xml`: RSS del catálogo público.",
          ],
        },
      ],
    },
    {
      id: "seguridad",
      heading: "Seguridad y privacidad",
      blocks: [
        {
          kind: "list",
          items: [
            "Contraseñas con `scrypt` y sal única, con los parámetros guardados en el hash; el acceso verifica siempre un hash (también uno señuelo si la cuenta no existe) para no revelar qué correos están registrados.",
            "Sesión de 256 bits en cookie `httpOnly` y `SameSite=Lax`; en producción solo se acepta el prefijo `__Host-` y en la base solo vive su SHA-256. Cambiar la contraseña cierra todas las sesiones y los tokens de verificación, restablecimiento y apelación son de un solo uso, hasheados y con caducidad.",
            "E2E: v1 con ECDH P-256 + HKDF-SHA256 + AES-GCM; v2 con identidad por dispositivo, claves de un solo uso y Double Ratchet (libolm/vodozemac), primer contacto TOFU y límites documentados (cinco dispositivos, sin protección postcuántica y sin recuperación si se pierde el estado local).",
            "Cuotas atómicas por IP y cuenta con `429` y `Retry-After`, cuerpos de como máximo 64 KB y comprobación del mismo origen en toda mutación.",
            "`CSP` con nonce y `strict-dynamic`, cabeceras `COOP`/`CORP`/`X-Frame-Options`/`HSTS`, Turnstile opcional en el registro y Web Push limitado a los proveedores estándar.",
            "Copias de seguridad cifradas con AES-256-GCM, secreto TOTP cifrado con anillo de claves, borrado de cuenta completo, tokens de notificación opacos y ninguna analítica de terceros. Las excepciones y los detalles están en `DOCUMENTATION.md`.",
          ],
        },
      ],
    },
    {
      id: "verificar",
      heading: "Qué se puede verificar",
      blocks: [
        {
          kind: "p",
          text: "`/api/version` publica el commit, el digest de la imagen, la hora del build y los enlaces al repositorio; `/api/health` declara el estado del servicio, la base y la versión del esquema. Cada etiqueta `v*` se publica como imagen firmada con SBOM CycloneDX, provenance SLSA, firma cosign y `SHA256SUMS`; `deploy/verify-release.sh` comprueba las firmas.",
        },
        {
          kind: "p",
          text: "La instancia crea como máximo una instantánea diaria del catálogo público cuando tiene `TRANSPARENCY_SIGNING_KEY`: raíz de Merkle, hash del payload y firma Ed25519. `/api/transparency` lista las instantáneas, `/api/transparency/export` sirve el NDJSON exacto, `/api/transparency/keys` publica la cadena del directorio de claves y cada cuenta puede pedir su prueba de inclusión en `/api/account/keys/proof`. `npm run transparency:verify -- --url …` recalcula la cadena desde fuera y permite fijar la huella de la clave y la raíz; sin atestación de hardware la garantía es de detectabilidad, no de imposibilidad, como se explica en `DOCUMENTATION.md`.",
        },
      ],
    },
    {
      id: "calidad",
      heading: "Calidad y pruebas",
      blocks: [
        {
          kind: "p",
          text: "El proyecto se valida en integración continua con `npm run lint`, `npm run typecheck`, `npm test`, cobertura, `npm run build`, auditoría de dependencias, análisis estático y una suite específica de Rust/WASM para vodozemac.",
        },
        {
          kind: "list",
          items: [
            "1260 pruebas unitarias y de integración en 167 ficheros sobre SQLite en memoria.",
            "95 pruebas de navegador en Chromium en 15 ficheros, más un humo de WebCrypto/IndexedDB en Firefox y WebKit.",
            "Cobertura mínima: 92 % de líneas, 80 % de ramas y 88 % de funciones; contratos que fallan si las cifras, el rango de migraciones o la documentación se desactualizan.",
            "Cada release publica SBOM de Node y Rust, hash reproducible del WASM, imagen firmada con cosign y provenance SLSA.",
          ],
        },
      ],
    },
    {
      id: "enlaces",
      heading: "Más documentación",
      blocks: [
        {
          kind: "links",
          items: [
            {
              label: "DOCUMENTATION.md",
              href: `${REPOSITORY}/blob/main/DOCUMENTATION.md`,
              note: "Todos los detalles: rutas, datos, seguridad, entorno, pruebas y operación.",
            },
            {
              label: "docs/public-api.md",
              href: `${REPOSITORY}/blob/main/docs/public-api.md`,
              note: "Contrato y ejemplos de la API pública.",
            },
            {
              label: "docs/e2e-protocol-v2.md",
              href: `${REPOSITORY}/blob/main/docs/e2e-protocol-v2.md`,
              note: "Protocolo v2, Double Ratchet y límites.",
            },
            {
              label: "GOVERNANCE.md",
              href: `${REPOSITORY}/blob/main/GOVERNANCE.md`,
              note: "Gobernanza, moderación y apelaciones.",
            },
            {
              label: "deploy/README.md",
              href: `${REPOSITORY}/blob/main/deploy/README.md`,
              note: "Despliegue con systemd, nginx, TLS y copias.",
            },
            {
              label: "CONTRIBUTING.md",
              href: `${REPOSITORY}/blob/main/CONTRIBUTING.md`,
              note: "Entorno, comandos de calidad y convenciones.",
            },
            {
              label: "SECURITY.md",
              href: `${REPOSITORY}/blob/main/SECURITY.md`,
              note: "Cómo reportar una vulnerabilidad.",
            },
            {
              label: "Repositorio",
              href: REPOSITORY,
              note: "Código fuente e historial.",
            },
          ],
        },
      ],
    },
  ],
};

const DE: TechnicalDocument = {
  title: "Technische Dokumentation",
  updated: TECH_DOC_UPDATED,
  intro: [
    "Wie Wanderbibliothek funktioniert, im Wesentlichen: welche Teile es gibt, wie die Daten geschützt werden und was sich prüfen lässt. Alle Details — Routen, Tabellen, Migrationen, Variablen und Betrieb — stehen in `DOCUMENTATION.md` im Repository.",
    "Gedacht für alle, die den Code lesen, die Anwendung betreiben oder prüfen wollen, was gespeichert wird. Diese Seite beschreibt den Code der Instanz, die sie ausliefert.",
  ],
  sections: [
    {
      id: "ueberblick",
      heading: "Überblick",
      blocks: [
        {
          kind: "p",
          text: "Modularer Monolith mit Next.js 16 (App Router mit Cache Components), strengem TypeScript und SQLite über `better-sqlite3`. Ein einziger Prozess: SQLite kennt nur einen Schreiber, und der Live-Bus für Hinweise liegt im Speicher.",
        },
        {
          kind: "p",
          text: "Der Katalog hängt nicht von verpflichtenden Fremddiensten ab: Open Library und die DNB liefern bibliografische Daten, Cover kommen von dieser Instanz, und E-Mail sowie Push werden getrennt konfiguriert.",
        },
        {
          kind: "p",
          text: "Die Startseite zeigt drei Kennzahlen und eine Reihe Bücher in der Sprache der Oberfläche. Der Code steht unter AGPL-3.0, und diese Seite beschreibt die Instanz, die sie ausliefert.",
        },
      ],
    },
    {
      id: "funktionen",
      heading: "Was sie bietet",
      blocks: [
        {
          kind: "list",
          items: [
            "Öffentlicher Katalog aus Werken, Ausgaben und Exemplaren: FTS5-Suche mit Filtern nach Thema, Sprache, Zustand und Entfernung; die bibliografischen Daten ergänzen DNB und Open Library, die Cover lädt die Gemeinschaft hoch.",
            "Tausch ohne Geld und ohne Versand: eine Anfrage reserviert das Exemplar, die Eigentümerin nimmt an oder lehnt ab, und beide Seiten bestätigen die Übergabe; danach erhält die empfangende Person ein eigenes Exemplar, und der aggregierte Weg des Buchs bleibt ohne Namen.",
            "Leselisten, gespeicherte Suchen mit Hinweisen, Verzeichnis naher Leser:innen, Bewertungen, Kommentare je Werk, Folgen und ein Newsletter mit Double-Opt-in.",
            "Ende-zu-Ende-verschlüsselte Nachrichten in Tausch und Direktnachrichten, Hinweise in der App, per E-Mail und Web Push sowie eine vollständige Oberfläche auf Deutsch, Spanisch und Englisch.",
            "Datenschutz und Kontrolle: vollständiger JSON-Export mit Passwort und 2FA, Kontolöschung, keine Analyse durch Dritte und ein öffentlicher Katalog, aggregiert nach Stadt.",
          ],
        },
      ],
    },
    {
      id: "architektur",
      heading: "Architektur",
      blocks: [
        {
          kind: "code",
          lines: [
            "src/",
            "  proxy.ts             CSP mit Nonce und Sicherheits-Header",
            "  app/                 Seiten und Route-Handler (App Router)",
            "    api/               HTTP-Routen, alle über route()",
            "    styles/            Tokens und Stile",
            "  components/          Server-Struktur und interaktive Inseln",
            "  lib/",
            "    db/                SQLite, Basisschema (v2) und Migrationen (v3–v86)",
            "    repo/              SQL-Abfragen je Domäne",
            "    validation.ts      Zod-Schemata mit übersetzten Meldungen",
            "    route.ts           Sitzung, Body, Kontingent, Herkunft und Fehler",
            "    e2e*.ts            Ende-zu-Ende-Verschlüsselung (v1 und v2)",
            "    public-api.ts      öffentliche Leseschnittstelle und Export",
            "    transparency.ts    signierte und prüfbare Momentaufnahmen",
            "tests/                 Unit- und Integrationstests",
            "e2e/                   Browser-Tests mit Playwright",
            "deploy/                systemd, nginx und Bereitstellungsanleitung",
          ],
        },
        {
          kind: "p",
          text: "Die Struktur der internen Seiten ist ein Server Component (`site-shell.tsx`); nur die interaktiven Inseln werden hydratisiert. Startseite, Katalog, Regal, Tauschansicht und Community nutzen die Insel `wanderbibliothek-app`.",
        },
        {
          kind: "p",
          text: "Die 98 Routen der API laufen über `route()` (`src/lib/route.ts`), das Sitzung, Validierung, Kontingent, Herkunftsprüfung, Fehlerübersetzung und Trace-Kopfzeilen anwendet; nur die beiden Open-Graph-Bilder (`route.tsx`) bleiben außen vor, weil sie kein JSON liefern. Die Abfragen liegen in `src/lib/repo/`, und der öffentliche Cache wird über das Tag `public-data` entwertet.",
        },
        {
          kind: "p",
          text: "Die Oberfläche erscheint auf Deutsch ohne Präfix und unter `/es/…` und `/en/…` mit eigenen `hreflang`- und Canonical-Angaben; die sozialen Karten folgen der Sprache der kanonischen URL und nicht dem `Accept-Language` des Crawlers.",
        },
      ],
    },
    {
      id: "funktionsweise",
      heading: "Wie es funktioniert",
      blocks: [
        {
          kind: "list",
          items: [
            "Katalog: `works` bündelt die Ausgaben (`books`), und jedes Exemplar (`listings`) nennt Zustand und Stadt; die Suche nutzt FTS5, und die Werke werden über `books.work_id` gebündelt.",
            "Tausch: eine Anfrage reserviert das Exemplar, die Eigentümerin nimmt an oder lehnt ab, und der Abschluss ist beidseitig; danach bekommt die empfangende Person ein eigenes Exemplar. Unbeantwortete Anfragen verfallen nach 14 Tagen, und die Bewertung gilt der Person, nicht dem Buch.",
            "Nachrichten: Ende-zu-Ende verschlüsselt. v1 nutzt einen Schlüssel pro Plattform-Slot; v2 ergänzt Geräteidentität, Einmal-Schlüssel und Double Ratchet mit libolm/vodozemac. Neue Geräte nutzen vodozemac, libolm bleibt als Lese-Fallback; das Limit liegt bei fünf Geräten, der Erstkontakt ist TOFU, und es gibt keinen Post-Quanten-Schutz.",
            "Konten: Sitzung im `httpOnly`-Cookie, TOTP optional für jedes Konto und in Produktion Pflicht für die Moderation, Wiederherstellungscodes, JSON-Export mit Passwort und 2FA sowie vollständige Löschung.",
            "Datenschutz: Der öffentliche Katalog trägt keine Namen, es gibt keine Analyse von Dritten; gelesene Hinweise werden nach 90 Tagen gelöscht, Hinweise und Aktivitätsereignisse nach 180 Tagen, und Kopien per E-Mail oder Push nutzen opake Links.",
            `Schema: \`PRAGMA user_version\` (aktuell: v${SCHEMA_VERSION}) mit ${SCHEMA_VERSION - 2} Stufen seit v2; veröffentlichte Migrationen werden nicht umgeschrieben.`,
          ],
        },
      ],
    },
    {
      id: "oeffentliche-api",
      heading: "Öffentliche Leseschnittstelle",
      blocks: [
        {
          kind: "p",
          text: "Ohne Sitzung und ohne personenbezogene Daten: Die öffentliche API liefert nur Werke mit verfügbaren Exemplaren, aggregiert nach Stadt, mit `Cache-Control: no-store` und Kontingenten je IP. Vertrag und Beispiele stehen in `docs/public-api.md`.",
        },
        {
          kind: "list",
          items: [
            "`GET /api/public/works?limit=50&offset=0` und `GET /api/public/works/{id}`: paginierter Katalog und Detail eines Werks.",
            "`GET /api/public/export?format=json|csv&limit=1000&offset=0`: begrenzter Export; 1000 Werke standardmäßig, höchstens 5000, mit `X-Total-Count`, `X-Limit` und `X-Offset`.",
            "`GET /api/public/openapi.json`: OpenAPI-3.1-Vertrag; `GET /feed.xml`: RSS des öffentlichen Katalogs.",
          ],
        },
      ],
    },
    {
      id: "sicherheit",
      heading: "Sicherheit und Datenschutz",
      blocks: [
        {
          kind: "list",
          items: [
            "Passwörter mit `scrypt` und eigenem Salt, die Parameter liegen im Hash; die Anmeldung prüft immer einen Hash (auch einen Köder, wenn es das Konto nicht gibt), um keine Adressen zu verraten.",
            "256-Bit-Sitzung im `httpOnly`-Cookie mit `SameSite=Lax`; in Produktion wird nur das Präfix `__Host-` akzeptiert, und in der Datenbank liegt nur ihr SHA-256. Ein Passwortwechsel beendet alle Sitzungen; Bestätigungs-, Rücksetz- und Einspruchstokens sind einmalig, gehasht und laufen ab.",
            "E2E: v1 mit ECDH P-256 + HKDF-SHA256 + AES-GCM; v2 mit Geräteidentität, Einmal-Schlüsseln und Double Ratchet (libolm/vodozemac), Erstkontakt TOFU und dokumentierten Grenzen (fünf Geräte, kein Post-Quanten-Schutz und keine Wiederherstellung bei Verlust des lokalen Zustands).",
            "Atomare Kontingente je IP und Konto mit `429` und `Retry-After`, Bodys von höchstens 64 KB und Herkunftsprüfung bei jeder schreibenden Anfrage.",
            "`CSP` mit Nonce und `strict-dynamic`, Header `COOP`/`CORP`/`X-Frame-Options`/`HSTS`, optionales Turnstile bei der Registrierung und Web Push nur zu den Standardanbietern.",
            "Verschlüsselte Sicherungen mit AES-256-GCM, TOTP-Geheimnis mit Schlüsselring verschlüsselt, vollständige Kontolöschung, opake Hinweis-Links und keine Analyse von Dritten. Ausnahmen und Details stehen in `DOCUMENTATION.md`.",
          ],
        },
      ],
    },
    {
      id: "pruefen",
      heading: "Was sich prüfen lässt",
      blocks: [
        {
          kind: "p",
          text: "`/api/version` veröffentlicht Commit, Image-Digest, Build-Zeit und Links zum Repository; `/api/health` meldet den Zustand von Dienst, Datenbank und Schema. Jedes Tag `v*` wird als signiertes Image mit CycloneDX-SBOM, SLSA-Provenance, Cosign-Signatur und `SHA256SUMS` veröffentlicht; `deploy/verify-release.sh` prüft die Signaturen.",
        },
        {
          kind: "p",
          text: "Die Instanz erstellt höchstens eine tägliche Momentaufnahme des öffentlichen Katalogs, wenn `TRANSPARENCY_SIGNING_KEY` gesetzt ist: Merkle-Wurzel, Payload-Hash und Ed25519-Signatur. `/api/transparency` listet die Momentaufnahmen, `/api/transparency/export` liefert das exakt signierte NDJSON, `/api/transparency/keys` veröffentlicht die Kette des Schlüsselverzeichnisses, und jedes Konto kann seinen Inklusionsnachweis unter `/api/account/keys/proof` anfragen. `npm run transparency:verify -- --url …` berechnet die Kette von außen neu und erlaubt, Schlüsselfingerabdruck und Wurzel festzulegen; ohne Hardware-Attestierung bedeutet die Garantie Erkennbarkeit, nicht Unmöglichkeit, wie in `DOCUMENTATION.md` erklärt.",
        },
      ],
    },
    {
      id: "qualitaet",
      heading: "Qualität und Tests",
      blocks: [
        {
          kind: "p",
          text: "Das Projekt wird in der kontinuierlichen Integration mit `npm run lint`, `npm run typecheck`, `npm test`, Coverage, `npm run build`, Abhängigkeitsprüfung, statischer Analyse und einer eigenen Rust/WASM-Suite für vodozemac geprüft.",
        },
        {
          kind: "list",
          items: [
            "1260 Unit- und Integrationstests (167 Dateien) auf SQLite im Speicher.",
            "95 Browser-Tests in Chromium in 15 Dateien, dazu ein WebCrypto-/IndexedDB-Smoke in Firefox und WebKit.",
            "Mindestabdeckung: 92 % Zeilen, 80 % Branches und 88 % Funktionen; Verträge schlagen fehl, wenn Zahlen, Migrationsbereich oder Dokumentation veralten.",
            "Jede Release veröffentlicht SBOM für Node und Rust, reproduzierbaren WASM-Hash, mit Cosign signiertes Image und SLSA-Provenance.",
          ],
        },
      ],
    },
    {
      id: "weiterlesen",
      heading: "Weiterlesen",
      blocks: [
        {
          kind: "links",
          items: [
            {
              label: "DOCUMENTATION.md",
              href: `${REPOSITORY}/blob/main/DOCUMENTATION.md`,
              note: "Alle Details: Routen, Daten, Sicherheit, Umgebung, Tests und Betrieb.",
            },
            {
              label: "docs/public-api.md",
              href: `${REPOSITORY}/blob/main/docs/public-api.md`,
              note: "Vertrag und Beispiele der öffentlichen API.",
            },
            {
              label: "docs/e2e-protocol-v2.md",
              href: `${REPOSITORY}/blob/main/docs/e2e-protocol-v2.md`,
              note: "Protokoll v2, Double Ratchet und Grenzen.",
            },
            {
              label: "GOVERNANCE.md",
              href: `${REPOSITORY}/blob/main/GOVERNANCE.md`,
              note: "Governance, Moderation und Einsprüche.",
            },
            {
              label: "deploy/README.md",
              href: `${REPOSITORY}/blob/main/deploy/README.md`,
              note: "Bereitstellung mit systemd, nginx, TLS und Sicherungen.",
            },
            {
              label: "CONTRIBUTING.md",
              href: `${REPOSITORY}/blob/main/CONTRIBUTING.md`,
              note: "Umgebung, Qualitätsbefehle und Konventionen.",
            },
            {
              label: "SECURITY.md",
              href: `${REPOSITORY}/blob/main/SECURITY.md`,
              note: "Wie man eine Schwachstelle meldet.",
            },
            {
              label: "Repository",
              href: REPOSITORY,
              note: "Quellcode und Verlauf.",
            },
          ],
        },
      ],
    },
  ],
};

/** Documento técnico en el idioma activo. */
export function technicalDocument(locale: Locale): TechnicalDocument {
  if (locale === "de") return DE;
  if (locale === "en") return EN;
  return ES;
}
