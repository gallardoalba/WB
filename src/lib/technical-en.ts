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
      id: "funciones",
      heading: "What it offers",
      blocks: [
        {
          kind: "list",
          items: [
            "Public catalogue of works, editions and copies: FTS5 search with filters by subject, language, condition and distance; bibliographic data is completed from the DNB and Open Library and covers are uploaded by the community.",
            "Exchanges without money or shipping: a request reserves the copy, the owner accepts or declines, and both sides confirm the handover; on completion the receiver gets a copy of their own and the book's aggregated journey carries no names.",
            "Reading lists, saved searches with alerts, a directory of nearby readers, reviews, comments per work, following and a double opt-in newsletter.",
            "End-to-end encrypted messaging in exchanges and direct messages, in-app, email and Web Push notifications, and a full interface in German, Spanish and English.",
            "Privacy and control: full JSON export behind password and 2FA, account deletion, no third-party analytics, and a public catalogue aggregated by city.",
          ],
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
            "    db/                SQLite, base schema (v2) and migrations (v3–v86)",
            "    repo/              SQL queries per domain",
            "    validation.ts      Zod schemas with translated messages",
            "    route.ts           session, body, quota, origin and errors",
            "    e2e*.ts            end-to-end encryption (v1 and v2)",
            "    public-api.ts      public read-only API and exports",
            "    transparency.ts    signed, verifiable snapshots",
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
          text: "The 98 route files under `src/app/api` go through `route()` (`src/lib/route.ts`), which applies the session, validation, quota, origin guard, error translation and trace headers; only the two Open Graph images (`route.tsx`) stay outside because they do not return JSON. Queries live in `src/lib/repo/`, and the public cache is invalidated with the `public-data` tag.",
        },
        {
          kind: "p",
          text: "The interface is served in German without a prefix and under `/es/…` and `/en/…` with their own `hreflang` and canonical entries; social cards follow the language of the canonical URL, not the crawler's `Accept-Language`.",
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
            "Catalogue: `works` groups editions (`books`), and each copy (`listings`) records its condition and city; search uses FTS5 and editions are grouped through `books.work_id`.",
            "Exchanges: a request reserves the copy, the owner accepts or declines, and closing is two-sided; on completion the receiver gets a copy of their own. Unanswered requests expire after 14 days, and the rating scores the person, not the book.",
            "Messaging: messages are end-to-end encrypted. v1 uses one key per platform slot; v2 adds per-device identity, one-time keys and a Double Ratchet with libolm/vodozemac. New devices use vodozemac and libolm stays as a read fallback; the limit is five devices, first contact is TOFU, and there is no post-quantum protection.",
            "Accounts: session in an `httpOnly` cookie, optional TOTP for any account and mandatory for moderation in production, recovery codes, JSON export behind password and 2FA, and complete deletion.",
            "Privacy: the public catalogue carries no names, there is no third-party analytics; read notifications are purged after 90 days and notifications and activity events after 180, and email or push copies use opaque links.",
            `Schema: \`PRAGMA user_version\` (current: v${SCHEMA_VERSION}) with ${SCHEMA_VERSION - 2} steps since v2; published migrations are never rewritten.`,
          ],
        },
      ],
    },
    {
      id: "api-publica",
      heading: "Public read API",
      blocks: [
        {
          kind: "p",
          text: "No session and no personal data: the public API returns only works with available copies, aggregated by city, with `Cache-Control: no-store` and per-IP quotas. The contract and examples are in `docs/public-api.md`.",
        },
        {
          kind: "list",
          items: [
            "`GET /api/public/works?limit=50&offset=0` and `GET /api/public/works/{id}`: paginated catalogue and detail of one work.",
            "`GET /api/public/export?format=json|csv&limit=1000&offset=0`: bounded export; 1000 works by default, at most 5000, with `X-Total-Count`, `X-Limit` and `X-Offset`.",
            "`GET /api/public/openapi.json`: OpenAPI 3.1 contract; `GET /feed.xml`: RSS feed of the public catalogue.",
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
            "Passwords with `scrypt` and a unique salt, with parameters stored in the hash; sign-in always verifies a hash (a decoy when the account does not exist) so it does not reveal registered addresses.",
            "256-bit session in an `httpOnly`, `SameSite=Lax` cookie; in production only the `__Host-` prefix is accepted, and only its SHA-256 lives in the database. Changing the password ends every session, and verification, reset and appeal tokens are single-use, hashed and expire.",
            "E2E: v1 with ECDH P-256 + HKDF-SHA256 + AES-GCM; v2 with per-device identity, one-time keys and a Double Ratchet (libolm/vodozemac), first contact TOFU and documented limits (five devices, no post-quantum protection and no recovery if local state is lost).",
            "Atomic quotas per IP and account with `429` and `Retry-After`, bodies of at most 64 KB, and a same-origin check on every mutation.",
            "`CSP` with nonce and `strict-dynamic`, `COOP`/`CORP`/`X-Frame-Options`/`HSTS` headers, optional Turnstile on registration and Web Push restricted to standard providers.",
            "Encrypted backups with AES-256-GCM, TOTP secret encrypted by a key ring, complete account deletion, opaque notification links and no third-party analytics. Exceptions and details are in `DOCUMENTATION.md`.",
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
          text: "`/api/version` publishes the commit, image digest, build time and repository links; `/api/health` reports the state of the service, database and schema. Every `v*` tag is released as a signed image with a CycloneDX SBOM, SLSA provenance, a cosign signature and `SHA256SUMS`; `deploy/verify-release.sh` checks the signatures.",
        },
        {
          kind: "p",
          text: "The instance creates at most one daily snapshot of the public catalogue when `TRANSPARENCY_SIGNING_KEY` is set: Merkle root, payload hash and Ed25519 signature. `/api/transparency` lists snapshots, `/api/transparency/export` serves the exact signed NDJSON, `/api/transparency/keys` publishes the key-directory chain, and each account can request its inclusion proof at `/api/account/keys/proof`. `npm run transparency:verify -- --url …` recomputes the chain from outside and can pin the key fingerprint and root; without hardware attestation the guarantee is detectability, not impossibility, as explained in `DOCUMENTATION.md`.",
        },
      ],
    },
    {
      id: "calidad",
      heading: "Quality and tests",
      blocks: [
        {
          kind: "p",
          text: "The project is validated in continuous integration with `npm run lint`, `npm run typecheck`, `npm test`, coverage, `npm run build`, dependency auditing, static analysis and a dedicated Rust/WASM suite for vodozemac.",
        },
        {
          kind: "list",
          items: [
            "1257 unit and integration tests (167 files) on in-memory SQLite.",
            "95 browser tests in Chromium (15 files), plus a WebCrypto/IndexedDB smoke in Firefox and WebKit.",
            "Minimum coverage: 92 % lines, 80 % branches and 88 % functions; contracts fail when figures, migration range or documentation go stale.",
            "Every release publishes Node and Rust SBOMs, a reproducible WASM hash, a cosign-signed image and SLSA provenance.",
          ],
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
              label: "docs/public-api.md",
              href: `${REPOSITORY}/blob/main/docs/public-api.md`,
              note: "Contract and examples for the public API.",
            },
            {
              label: "docs/e2e-protocol-v2.md",
              href: `${REPOSITORY}/blob/main/docs/e2e-protocol-v2.md`,
              note: "v2 protocol, Double Ratchet and limits.",
            },
            {
              label: "GOVERNANCE.md",
              href: `${REPOSITORY}/blob/main/GOVERNANCE.md`,
              note: "Governance, moderation and appeals.",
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
