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
            "    db/                SQLite, esquema base (v2) y migraciones (v3–v82)",
            "    repo/              consultas SQL por dominio",
            "    validation.ts      esquemas Zod con mensajes traducidos",
            "    route.ts           sesión, cuerpo, cuota, origen y errores",
            "    e2e*.ts            cifrado de extremo a extremo (v1 y v2)",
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
          text: "Cada ruta de la API pasa por `route()` (`src/lib/route.ts`), que aplica sesión, validación, cuota, guardia de origen, traducción de errores y cabeceras de traza. Las consultas viven en `src/lib/repo/` y la caché pública se invalida con la etiqueta `public-data`.",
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
            "Catálogo: `works` agrupa las ediciones (`books`) y cada ejemplar (`listings`) indica su estado y su ciudad; la búsqueda usa FTS5.",
            "Intercambios: una solicitud reserva el ejemplar, el dueño acepta o rechaza y el cierre es bilateral; al completarse, quien recibe estrena su propia copia.",
            "Mensajería: los mensajes van cifrados de extremo a extremo. v1 usa una clave por ranura de plataforma; v2 añade identidad por dispositivo y Double Ratchet.",
            "Cuentas: sesión en cookie `httpOnly`, segundo factor TOTP para moderar, exportación en JSON y borrado completo.",
            "Privacidad: el catálogo público no lleva nombres, no hay analítica de terceros y los avisos y contadores propios caducan.",
            `Esquema: \`PRAGMA user_version\` (actual: v${SCHEMA_VERSION}) con ${SCHEMA_VERSION - 2} escalones desde la v2; las migraciones publicadas no se reescriben.`,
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
            "Contraseñas con `scrypt` y sal única; el acceso verifica siempre un hash para no revelar qué correos están registrados.",
            "Sesión de 256 bits en cookie `httpOnly`; en producción solo se acepta el prefijo `__Host-` y en la base solo vive su SHA-256.",
            "E2E con ECDH P-256 + HKDF-SHA256 + AES-GCM (v1) y Double Ratchet (v2); el primer contacto es TOFU y los límites están documentados.",
            "Cuotas atómicas por IP y cuenta, cuerpos de como máximo 64 KB y comprobación del mismo origen en toda mutación.",
            "Copias de seguridad cifradas, borrado de cuenta completo y ninguna analítica de terceros. Las excepciones y los detalles están en `DOCUMENTATION.md`.",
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
          text: "`/api/version` publica el commit, el digest de la imagen y la hora del build; cada etiqueta `v*` se publica como imagen firmada, con SBOM y provenance. `/api/health` declara el estado del servicio y del esquema.",
        },
        {
          kind: "p",
          text: "El catálogo público se firma a diario cuando la instancia tiene `TRANSPARENCY_SIGNING_KEY`, y `npm run transparency:verify` recalcula la cadena desde fuera. Lo que esa garantía no cubre está explicado en `DOCUMENTATION.md`.",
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
            "    db/                SQLite, Basisschema (v2) und Migrationen (v3–v82)",
            "    repo/              SQL-Abfragen je Domäne",
            "    validation.ts      Zod-Schemata mit übersetzten Meldungen",
            "    route.ts           Sitzung, Body, Kontingent, Herkunft und Fehler",
            "    e2e*.ts            Ende-zu-Ende-Verschlüsselung (v1 und v2)",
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
          text: "Jede API-Route läuft über `route()` (`src/lib/route.ts`), das Sitzung, Validierung, Kontingent, Herkunftsprüfung, Fehlerübersetzung und Trace-Kopfzeilen anwendet. Die Abfragen liegen in `src/lib/repo/`, und der öffentliche Cache wird über das Tag `public-data` entwertet.",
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
            "Katalog: `works` bündelt die Ausgaben (`books`), und jedes Exemplar (`listings`) nennt Zustand und Stadt; die Suche nutzt FTS5.",
            "Tausch: eine Anfrage reserviert das Exemplar, die Eigentümerin nimmt an oder lehnt ab, und der Abschluss ist beidseitig; danach bekommt die empfangende Person ein eigenes Exemplar.",
            "Nachrichten: Ende-zu-Ende verschlüsselt. v1 nutzt einen Schlüssel pro Plattform-Slot; v2 ergänzt Geräteidentität und Double Ratchet.",
            "Konten: Sitzung im `httpOnly`-Cookie, TOTP als zweiter Faktor für die Moderation, JSON-Export und vollständige Löschung.",
            "Datenschutz: Der öffentliche Katalog trägt keine Namen, es gibt keine Analyse von Dritten, und eigene Hinweise und Zähler verfallen.",
            `Schema: \`PRAGMA user_version\` (aktuell: v${SCHEMA_VERSION}) mit ${SCHEMA_VERSION - 2} Stufen seit v2; veröffentlichte Migrationen werden nicht umgeschrieben.`,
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
            "Passwörter mit `scrypt` und eigenem Salt; die Anmeldung prüft immer einen Hash, um keine Adressen zu verraten.",
            "256-Bit-Sitzung im `httpOnly`-Cookie; in Produktion wird nur das Präfix `__Host-` akzeptiert, und in der Datenbank liegt nur ihr SHA-256.",
            "E2E mit ECDH P-256 + HKDF-SHA256 + AES-GCM (v1) und Double Ratchet (v2); der Erstkontakt ist TOFU und die Grenzen sind dokumentiert.",
            "Atomare Kontingente je IP und Konto, Bodys von höchstens 64 KB und Herkunftsprüfung bei jeder schreibenden Anfrage.",
            "Verschlüsselte Sicherungen, vollständige Kontolöschung und keine Analyse von Dritten. Ausnahmen und Details stehen in `DOCUMENTATION.md`.",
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
          text: "`/api/version` veröffentlicht Commit, Image-Digest und Build-Zeit; jedes Tag `v*` wird als signiertes Image mit SBOM und Provenance veröffentlicht. `/api/health` meldet den Zustand von Dienst und Schema.",
        },
        {
          kind: "p",
          text: "Der öffentliche Katalog wird täglich signiert, wenn die Instanz `TRANSPARENCY_SIGNING_KEY` hat, und `npm run transparency:verify` berechnet die Kette von außen neu. Was diese Garantie nicht abdeckt, steht in `DOCUMENTATION.md`.",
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
