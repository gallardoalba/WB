/**
 * Documentación técnica en inglés (`/techdoc`).
 *
 * Es la traducción del documento `ES` de `technical.ts`: mismos identificadores
 * de sección, mismos tipos de bloque y mismo orden, de modo que las tres
 * versiones se mantengan en paralelo. Solo se traduce la prosa; rutas, ficheros,
 * variables, identificadores y fragmentos de código son idénticos en las tres.
 *
 */

import { REPOSITORY } from "./brand";
import { SCHEMA_VERSION } from "./db/schema";
import type { TechnicalDocument } from "./technical";
import { TECH_DOC_UPDATED } from "./technical-meta";

export const EN: TechnicalDocument = {
  title: "Technical documentation",
  updated: TECH_DOC_UPDATED,
  intro: [
    "How Wanderbibliothek works, in essentials: what its parts are, how data is protected and what can be checked. The full detail — routes, tables, migrations, variables and operations — is in `DOCUMENTATION.md`, in the repository.",
    "It is meant for anyone who is going to read the code, deploy it or audit what it stores. This page describes the code run by the instance that serves it.",
  ],
  sections: [
    {
      id: "resumen",
      heading: "Overview",
      blocks: [
        {
          kind: "p",
          text: "A modular monolith in Next.js 16 (App Router with Cache Components), strict TypeScript and SQLite with `better-sqlite3`. A single process: SQLite allows one writer and the live notification bus lives in memory.",
        },
        {
          kind: "p",
          text: "The catalogue does not depend on mandatory external services: Open Library and the DNB provide bibliographic data, covers are served by this instance, and email and push are configured separately.",
        },
        {
          kind: "p",
          text: "The home page shows three figures and a row of books in the interface language. The code is under AGPL-3.0 and this page describes the instance that serves it.",
        },
      ],
    },
    {
      id: "arquitectura",
      heading: "Architecture",
      blocks: [
        {
          kind: "code",
          lines: [
            "src/",
            "  proxy.ts             CSP with nonce and security headers",
            "  app/                 pages and route handlers (App Router)",
            "    api/               HTTP routes, all through route()",
            "    styles/            tokens and styles",
            "  components/          server shell and client islands",
            "  lib/",
            "    db/                SQLite, base schema (v2) and migrations (v3–v79)",
            "    repo/              SQL queries per domain",
            "    validation.ts      Zod schemas with translated messages",
            "    route.ts           session, body, quota, origin and errors",
            "    e2e*.ts            end-to-end encryption (v1 and v2)",
            "tests/                 unit and integration tests",
            "e2e/                   browser tests with Playwright",
            "deploy/                systemd, nginx and deployment guide",
          ],
        },
        {
          kind: "p",
          text: "Internal pages use a Server Component shell (`site-shell.tsx`); only the interactive islands hydrate. The home page, catalogue, shelf, exchanges and community use the `wanderbibliothek-app` client island.",
        },
        {
          kind: "p",
          text: "Every API route goes through `route()` (`src/lib/route.ts`), which applies the session, validation, quota, origin guard, error translation and trace headers. Queries live in `src/lib/repo/`, and the public cache is invalidated with the `public-data` tag.",
        },
      ],
    },
    {
      id: "funcionamiento",
      heading: "How it works",
      blocks: [
        {
          kind: "list",
          items: [
            "Catalogue: `works` groups editions (`books`), and each copy (`listings`) records its condition and city; search uses FTS5.",
            "Exchanges: a request reserves the copy, the owner accepts or declines, and closing is two-sided; on completion the receiver gets a copy of their own.",
            "Messaging: messages are end-to-end encrypted. v1 uses one key per platform slot; v2 adds per-device identity and a Double Ratchet.",
            "Accounts: session in an `httpOnly` cookie, TOTP second factor for moderation, JSON export and complete deletion.",
            "Privacy: the public catalogue carries no names, there is no third-party analytics, and the project's own notices and counters expire.",
            `Schema: \`PRAGMA user_version\` (current: v${SCHEMA_VERSION}) with ${SCHEMA_VERSION - 2} steps since v2; published migrations are never rewritten.`,
          ],
        },
      ],
    },
    {
      id: "seguridad",
      heading: "Security and privacy",
      blocks: [
        {
          kind: "list",
          items: [
            "Passwords with `scrypt` and a unique salt; sign-in always verifies a hash so it does not reveal registered addresses.",
            "256-bit session in an `httpOnly` cookie; in production only the `__Host-` prefix is accepted, and only its SHA-256 lives in the database.",
            "E2E with ECDH P-256 + HKDF-SHA256 + AES-GCM (v1) and a Double Ratchet (v2); first contact is TOFU and the limits are documented.",
            "Atomic quotas per IP and account, bodies of at most 64 KB, and a same-origin check on every mutation.",
            "Encrypted backups, complete account deletion and no third-party analytics. Exceptions and details are in `DOCUMENTATION.md`.",
          ],
        },
      ],
    },
    {
      id: "verificar",
      heading: "What can be checked",
      blocks: [
        {
          kind: "p",
          text: "`/api/version` publishes the commit, image digest and build time; every `v*` tag is released as a signed image with an SBOM and provenance. `/api/health` reports the state of the service and the schema.",
        },
        {
          kind: "p",
          text: "The public catalogue is signed daily when the instance has `TRANSPARENCY_SIGNING_KEY`, and `npm run transparency:verify` recomputes the chain from outside. What that guarantee does not cover is explained in `DOCUMENTATION.md`.",
        },
      ],
    },
    {
      id: "enlaces",
      heading: "Further reading",
      blocks: [
        {
          kind: "links",
          items: [
            {
              label: "DOCUMENTATION.md",
              href: `${REPOSITORY}/blob/main/DOCUMENTATION.md`,
              note: "All the details: routes, data, security, environment, tests and operations.",
            },
            {
              label: "deploy/README.md",
              href: `${REPOSITORY}/blob/main/deploy/README.md`,
              note: "Deployment with systemd, nginx, TLS and backups.",
            },
            {
              label: "CONTRIBUTING.md",
              href: `${REPOSITORY}/blob/main/CONTRIBUTING.md`,
              note: "Environment, quality commands and conventions.",
            },
            {
              label: "SECURITY.md",
              href: `${REPOSITORY}/blob/main/SECURITY.md`,
              note: "How to report a vulnerability.",
            },
            {
              label: "Repository",
              href: REPOSITORY,
              note: "Source code and history.",
            },
          ],
        },
      ],
    },
  ],
};
