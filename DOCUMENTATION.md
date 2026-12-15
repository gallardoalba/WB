# Technical documentation

How Wanderbibliothek is built: architecture, routes, data, security and operations. It is meant for anyone who is going to read the code, deploy it or audit what it stores.

The running instance serves a technical summary at `/techdoc`: Spanish and German from `src/lib/technical.ts`, English from `src/lib/technical-en.ts`, so when you change the shared facts, change the three versions.

## Overview

A modular monolith on Next.js 16 (App Router with Cache Components), strict TypeScript and SQLite through `better-sqlite3`. One single process: SQLite has one writer and the live notification bus lives in memory.

External services are optional for the catalogue: the **server** queries Open Library and the German National Library for bibliographic data, and Photon and Nominatim for city suggestions, with local fallbacks. Book covers are uploaded by users and served by this instance. In production a mail provider is required (Brevo or a mail webhook) because verification and password reset depend on it; the error webhook, Cloudflare Turnstile and Web Push are optional. The browser loads Cloudflare only when Turnstile is enabled and contacts its browser-selected push service only after the user activates Push.

The code is AGPL-3.0 licensed.

## Architecture

```
src/
  proxy.ts             CSP with nonce and security headers
  app/                 pages and route handlers (App Router)
    api/               98 route files grouped by domain
    styles/            tokens, typography, structure, cards, dialogs, detail pages
  components/          server shell and interactive islands
  lib/
    db/                connection, base schema (v2), migrations (v3–v86), seed
    repo/              SQL queries per domain; `repo.ts` only re-exports
    validation.ts      Zod schemas with translated messages
    secret-box.ts      reversible encryption with a key ring (TOTP)
    e2e.ts             end-to-end encryption (ECDH + HKDF + AES-GCM)
    e2e-v2*.ts         device identity, ratchet, key directory and safety numbers
    e2e-ratchet.ts     common Olm backend contract
    e2e-libolm.ts      libolm backend adapter
    e2e-vodozemac.ts   vodozemac backend adapter
    e2e-v2-device-v2.ts  v2 message path over vodozemac
    e2e-migration.ts   account/session migration and trust capabilities
    e2e-recovery.ts    identity recovery state machine and pending operations
    e2e-v2-migrate.ts  client migration, server verification and OTK renewal
    e2e-v2-server.ts   device HTTP API shared by the bridge and migration
    e2e-locks.ts       per-account Web Locks wrapper
    e2e-rollout.ts     C2.5 cohort flag and stable canary bucket
    vodozemac-runtime.ts  WASM loader and integrity verification
    route.ts           route wrapper: session, body, quota, errors
tests/                 1260 unit and integration tests (167 files)
e2e/                   15 spec files; 95 browser tests in Chromium with Playwright (+ WebCrypto smoke in Firefox and WebKit)
deploy/                systemd, nginx, environment template and guide
```

**Rendering.** The shell (`site-shell.tsx`, `site-rail.tsx`) is a Server Component: the sidebar, header, footer and mobile navigation arrive already rendered. Within it, only the interactive islands hydrate: `account-menu`, `theme-toggle`, `locale-switcher` and `verify-email-banner` (`repository-link` is a plain link). The application views (home, discover, shelf, exchanges and community) render the `wanderbibliothek-app` client island with its own shell.

**Interface language.** The three dictionaries do not ship together: `i18n.ts` is only imported on the server and the layout hands the client provider only the active language's texts (the Spanish dictionary is empty because its key is the source text itself), addressed by a 32-bit `messageId` instead of by the source text, so the Spanish key does not travel. The switcher decides; without that cookie the browser language is used, with German as the last resort. Views that are not on screen (exchanges, notifications and dialogs) are loaded with `next/dynamic`, so the home page ships only what it renders.

**Data access.** `getDb()` hooks `prepare` to reuse compiled statements (FIFO cache of 400 per connection) and opens every transaction with `BEGIN IMMEDIATE`: the write lock is requested at the start, so a race with the cron becomes a wait instead of a `SQLITE_BUSY` in the middle of the work. Public aggregates are served through `use cache` with the `public-data` tag, invalidated by the routes that mutate.

**Clock.** Rendering never reads the current clock (`Date.now()` / `new Date()` without an argument): Next treats it as an unstable value when prerendering. Formatting an existing date is fine. Notification, maintenance and limiter timestamps are written by SQLite with `strftime('%Y-%m-%dT%H:%M:%fZ','now')`.

## Routes

Internal pages require a session; without one they redirect to `/?auth=1&next=…`. Public pages are the home page, the catalogue, public work pages, reading lists, the project and rules pages, the Turnstile bridge (`/verificacion`), legal pages, flows with their own link and technical documentation. Catalogues, works, lists, reader directories and profiles carry `noindex` and are omitted from the sitemap. They remain crawlable so compliant search engines can read the directive; `robots.txt` is not access control and removal from existing indexes may take time.

| Route | Content |
| --- | --- |
| `/` | Public home page: hero, three figures and a single row of books **in the interface language** (`BOOK_LANGUAGE_BY_LOCALE`); the filter itself lives in `/descubrir`, and the home page falls back to the whole catalogue when there is nothing in that language. |
| `/descubrir` | Catalogue with search, categories, sorting and pagination in the URL. Visible without a session, but each copy shows only the book and the city, never who offers it; requesting a copy requires an account. |
| `/werk/[id]` | Public work page with JSON-LD `Book`/`Offer`; marked `noindex`. |
| `/ofrecer` | Publish a copy; the ISBN fills in the bibliographic record. |
| `/buscar` | Global search: works, readers and lists. |
| `/estanteria`, `/intercambios` | Private sections: own copies and requests with their next step. |
| `/comunidad` | Hub with tabs (conversations, activity, readers, lists) and scope in `?scope=`. |
| `/lectores` | Directory with search, city and sorting by distance or activity. |
| `/listas`, `/listas/[listId]` | Reading lists: readable without a session (the signature only appears if the owner allows it), editable only by their owner. |
| `/libro/[id]` | Copy page with metadata, its journey (if it has changed hands) and JSON-LD `Book`/`Offer`. |
| `/obra/[bookId]` | Canonical work: conversation about the title, copies and recommendations. |
| `/u/[id]` | Profile visible to signed-in readers: bio, figures, reviews, shelf and following. |
| `/cuenta` | Settings: profile, notifications, password, encryption, second factor, journey visibility, welcome tour, export and deletion. |
| `/mensajes` | Direct-message inbox: threads, last activity and unread counts. |
| `/admin` | Moderation and appeals. Moderators review reports and hide content; administrators also suspend accounts. Requires an active second factor. |
| `/admin/estadisticas` | Native operational dashboard for administrators, reachable from **Administration → Statistics**: live metrics with gauges, selectable 6 h/24 h/7 d history from `metrics_samples`, hourly/daily request bars, a sample status history, community figures and a Grafana-style panel grid. Requires an active second factor. |
| `/datenschutz`, `/aviso-legal` | Privacy policy (art. 13 GDPR) and imprint (§ 5 DDG). |
| `/verificar`, `/restablecer` | Email confirmation and new password from the link. |
| `/techdoc` | Technical documentation page (Spanish, German and English). |
| `/projekt` | What the project is, why it exists, that it is non-commercial, and what it demonstrates. |
| `/normas` | Governance, moderation, sanctions and appeals policy (public). |
| `/apelar` | Appeal form opened from the sanction email; token-based, no session and not indexed. |
| `/verificacion` | Cloudflare Turnstile bridge for clients without their own domain (WebView); public and `noindex`. |
| `/feed.xml` | Public catalogue RSS: works with available copies, aggregated by city and without names. |
| `/api/health` | Service and database status. |
| `/api/version` | Commit, image digest and build time this instance claims to serve. Public, with no personal data. |
| `/api/transparency`, `/api/transparency/export` | Signed snapshots of the public catalogue: Merkle root, payload hash and Ed25519 signature; the export is the exact NDJSON that was signed. |
| `/sitemap.xml`, `/robots.txt` | The sitemap publishes the home page and information pages in all three languages. Public catalogue, work, list and profile pages are omitted and marked `noindex`; no search-engine notifications are sent. |

The API has 98 route files under `src/app/api`. `route()` (`src/lib/route.ts`) applies the session, the Zod body schema, the quota with origin guard and `handleApiError()` in one place, and every handler goes through it. `tests/route.test.ts` checks on the files that no route leaves errors untranslated, that every mutation checks the origin and that no new route skips the wrapper. `route.tsx` (Open Graph images) is out of that count because it does not return JSON.

- `/api/auth/*`: registration, sign-in, sign-out, session, verification and reset with single-use tokens.
- `/api/listings`, `/api/listings/[id]`, `…/favorite`: publish, edit, withdraw and save copies.
- `/api/requests`, `/api/requests/[id]` and its children (`events` over SSE, `messages`, `read`, `review`, `incident`): the whole exchange lifecycle.
- `/api/books/*`: work search, comments, likes, per-work alerts and reading states.
- `/api/lists/*`, `/api/direct/*`, `/api/users/[userId]/follow`, `/api/blocks`: lists, encrypted direct messages, following and blocking.
- `/api/account/*`: profile, language, password, encryption keys, TOTP, export and deletion.
- `/api/account/devices` (list and revoke), `/api/account/devices/[deviceId]`, `/api/users/[userId]/devices` (and `…/claim`, `…/proof`): the v2 device registry: each device publishes its signed bundle, the account lists and revokes its own, a peer gets the public bundle list, a single-use key is handed out only to an account it could talk to, and a proof shows that a device is in the signed key directory.
- `/api/account/appeals`, `/api/account/appeal-link`, `/api/admin/appeals/[id]`: sanction appeals with a single-use token; the link can be requested again with the account email, and the review is done by a different person — from the team or, with their name recorded, from another instance.
- `/api/admin/*`, `/api/reports`, `/api/comments/[id]`, `/api/notifications`: reports, moderation, comments and notifications. `/api/notifications/[id]/go` resolves the opaque link used by email and push, so the provider only sees an `ntf_…` identifier.
- `/api/cover/*`, `/api/isbn/[isbn]`: covers and bibliographic records (DNB and Open Library). Covers are streamed from disk as they are read (`src/lib/cover-response.ts`, chunked, no buffer per visitor). After the first sanitisation in each process, a conditional request is answered `304` from the `stat` without reopening the image; the browser requests the reduced WebP variant through `/_next/image`, so a 220 px card never downloads the full uploaded image, which can be up to 6000 px on a side. Each URL carries a version (`?v=…`, set on upload), which is what keeps a replaced cover out of every cache.
- `/api/cities?q=`: town suggestions for the city picker (OpenStreetMap through Photon), without a session because the city is chosen during registration.
- `/api/cron/maintenance`: scheduled tasks, with `MAINTENANCE_TOKEN`. It retries pending deliveries, purges old rows and creates the daily catalogue snapshot (signed when `TRANSPARENCY_SIGNING_KEY` is configured).

## Data

- Three levels, each with its own identity: `works` is the work (the book people search for), `books` the edition (one ISBN, publisher, year) and `listings` the copy someone has. `books.work_id` points at the work — that is what groups editions, so they share the page, the conversation and the list of copies — and `books.work_key` keeps the derived key (`ol:<id>` or `t:<hash>`) used to find the work in the first place. The work's `id` is stable; its `key` may improve when an external catalogue finally knows it, and then its editions move to that work without touching ids already in use (`src/lib/repo/works.ts`).
- Copy states: `available`, `reserved`, `given`, `paused`, `removed`.
- Request states: `pending`, `accepted`, `declined`, `cancelled`, `completed`, `expired`.
- Search through FTS5 maintained by triggers: `listings_fts` for the catalogue and `books_fts` for works; `unaccent()` folds accents so "Lucía" is found by typing "lucia".
- `cities` holds a curated set of cities in Germany and Austria with their coordinates; `city_distances` stores distances for that set. `searchCities()` gets suggestions from OpenStreetMap through Photon, constrained to both countries, and falls back to the local catalogue if Photon is unavailable. `resolveCity()` checks the selected name with Nominatim, also limited to Germany and Austria. Only ambiguous Austrian names (Baden, Linz) carry `(AT)` to avoid collisions with German names. Other municipalities can still be selected, but do not have precomputed distances; the radius filter is ignored for them rather than returning no results.

- `users.is_moderator` separates moderation from administration; `suspended_until` and `suspension_reason` make a suspension explainable and time-bound.
- `appeals` keeps a snapshot of the sanction (reason, date and sanctioner), the appeal text and its review, including whether it was reviewed by the team or by an external reviewer and that person's name; a partial unique index allows only one open appeal per sanction.
- Provenance: every copy created by closing an exchange keeps `from_listing_id` (where it came from) and `from_request_id` (which exchange; unique, so a retry cannot duplicate the copy). `getCopyJourney()` walks that chain and returns an **aggregate** journey — ordered cities, month and year, and accumulated kilometres — with no names or identifiers; a stop whose owner hides their city (v48) carries no city and does not add kilometres. `users.show_journey` (v56, on by default) lets the current owner hide the whole journey: it then returns nothing for everyone else and stays visible to them, marked as hidden.

Migrations are versioned with `PRAGMA user_version` (currently v86). A new installation starts from `SCHEMA_V2` and its indexes and runs the 84 steps up to v86; existing ones climb the ladder in `src/lib/db/migrations.ts`, which preserves the data still in use; migrations that retire a feature delete its own schema and data (v61, v65, v67). The most relevant for reading today's code are:

- **v40** — One key slot per platform (the browser uses `web`) and one encrypted envelope per key.
- **v44** — When an exchange closes, the receiver gets a copy of their own.
- **v52** — Moderation separated from administration, suspensions with reason and time limit, and appeals.
- **v53** — Who reviewed an appeal and whether it was an external reviewer.
- **v54** — Signed snapshots of the public catalogue.
- **v56** — The copy's journey: copies inherit their provenance and the copy page can tell it.
- **v57** — The work becomes an entity: `works` holds a stable id, its key and its own record, and `books.work_id` points at it, so grouping editions no longer means rewriting a derived string.
- **v58** — Deferred work stops having one table per thing: `jobs` keeps status, attempts, next attempt and last error for any kind of job, and mail is one kind.
- **v59** — Archiving a closed exchange is personal: `request_archives` keeps one row per person and request, so one side can put it away without the other losing sight of it.
- **v60** — The city-distance catalogue adds Austria while preserving existing German city names.
- **v61** — Drops the dead shipping and handover columns: old postal addresses and codes that no query reads.
- **v62** — Dated acceptance for delivery incidents, plus the responder’s version on a report.
- **v63** — A signed snapshot of the key directory, so a substituted key can be proven against a published root.
- **v64** — Drops the `(AT)` marker from Austrian cities that cannot be confused with a German one.
- **v65** — Retires the reading circles: their nine tables, the reports and notices that pointed at them, and the counter table those tables were measured with are dropped.
- **v66** — Deletes derived rows left without a parent (tags, favourites, likes, envelopes, read marks, list items and wall entries), so a copy restored from a backup passes `foreign_key_check` again.
- **v67** — Drops the two leftover tables of the former social publishing queue, so no unused schema or orphan rows remain.
- **v68** — Keeps the native admin dashboard's history: `metrics_samples` stores one compact JSON snapshot every 15 minutes so the panel can draw 24 h/7 d without Prometheus or Grafana.
- **v69** — Keeps the first-steps checklist dismissed in the account, so it no longer reappears when signing in from another browser; the local flag remains as a fallback.
- **v70** — The v2 end-to-end protocol: `device_keys` holds each device's public bundle and `device_one_time_keys` the keys handed out once per session.
- **v71** — The envelopes of that protocol: the existing envelope tables gain `protocol` (1 = v1 slot, 2 = v2 device) and `type` (pre-key or ratchet message), so one row per recipient device holds the body and nothing the server can read.
- **v72** — Which device signed each message, kept apart from the v1 slot because the v1 associated data is derived from it.
- **v73** — The key directory becomes an append-only log (`key_directory_log`): snapshots are built from it, so a new root is an extension of the previous one and a consistency proof exists.
- **v74** — The device leaf in the key directory includes the Ed25519 signing key, so the operator commitment binds both device keys; existing v73 leaves are followed by a new-format line.
- **v75** — Claimed one-time keys leave a tombstone (`device_one_time_keys_used`), so a lost publication response cannot republish a key that was already handed out.
- **v76** — A new email address waits in `pending_email` until its link is opened, and TOTP recovery codes are stored hashed in `totp_recovery_codes`.
- **v77** — `books.created_by` separates ownership of the shared bibliographic record from owning a copy; city indexes speed up the directory and the catalogue.
- **v78** — Messages and direct messages accept a `client_message_id`, unique per sender, so a retried send returns the already stored message instead of duplicating it.
- **v79** — The idempotency key is scoped to its conversation: unique by request/thread and sender, so the same client id can be reused in another thread without returning the wrong message.
- **v80** — Bibliographic entities and saved searches: `book_identifiers`, `entities`, `book_contributors`, `saved_searches`, `metadata_reports` and `newsletter_subscriptions`.
- **v81** — Aggregate search misses, one row per day and normalised query, with no user or IP.
- **v82** — Identifier uniqueness moves from scheme/value to book/scheme/value, so two editions can share a Wikidata or GND authority.
- **v83** — Saved-search alerts store a composite cursor `(created_at, listing_id)`, so a batch boundary cannot skip listings published in the same millisecond, and category/language/condition indexes support the facets.
- **v84** — Duplicate `want` notifications are removed and a partial unique index on `(user_id, listing_id)` prevents two maintenance passes from notifying the same listing twice.
- **v85** — Indexes for activity walls (`events.actor_id`), request ordering (`requests.updated_at`), notifications, reviews, blocks, direct-message reads, comment likes, newsletter tokens and book recency, avoiding full scans on hot paths.
- **v86** — Monotonic `device_keys.state_generation` checkpoint used to reject stale local E2E state; OTK available/claimed IDs remain derived from the existing one-time-key tables.

The detail of every step lives in that file and in its git history.

The v61 migration removed the unused hand-over and shipping columns (`handover_*`, `ship_*`). The hand-over is agreed in the conversation, and each side confirms in the platform once it has the book.

An exchange never leaves the book orphaned. When it closes, the copy that was handed over stays `given` (it is the record of what happened) and the receiver gets **a copy of their own**: same edition, same condition, their city, paused. `listings.from_listing_id` and `from_request_id` keep the trail, and the unique index on `from_request_id` makes sure one exchange can never produce two copies. From their shelf the receiver can activate it and the book travels again.

Messages within an exchange and direct messages are encrypted end to end (see **Security**): the database stores the envelope and the recipient key or device identifier (v1 key fingerprint, v2 device id), and the API rejects plain text (422).

- A copy is only reserved if it is still `available`, inside the same transaction.
- On acceptance, competing requests move to `expired`; only the owner accepts or declines.
- Closing is two-sided: each side confirms separately, and only the second confirmation completes the exchange.
- Once a handover is confirmed the exchange can no longer be cancelled: the copy does not return to the catalogue behind the back of whoever already declared that they handed it over.
- The rating (1–5 and an optional comment) scores **the person** you swap with, not the book. One per side and exchange, only once it is completed, stored in `reviews` and shown on the public profile as an average, a count and the comments.
- Unanswered requests expire after 14 days and notify the waiting person.
- Blocks, suspended accounts and paused copies are filtered in SQL, not in the client.

## Security

- Passwords with asynchronous `scrypt` and a unique salt, with the parameters stored in the hash itself (`scrypt$N,r,p$salt$hash`) so they can be raised later without locking anyone out; the previous format is still verified and rehashed at the next sign-in; sign-in always verifies a hash (against a decoy when the account does not exist), so response time does not reveal which addresses are registered.
- Exchange and direct messages are end-to-end encrypted (ECDH P-256 + HKDF-SHA256 + AES-GCM). Each account publishes **one key per platform slot** (`web` for the browser, `android` for the app); the sender stores one envelope per recipient key, so every slot or device with its own key can read the message. In v1 a second browser replaces the `web` slot key; v2 adds one identity per device. Only the first key of an account is published without confirmation (TOFU): as soon as any slot exists, both replacing a key and **adding a slot** require the account password, and every change raises a security notification. The protocol, its threat model and the accepted limitations are in [`docs/e2e-protocol.md`](docs/e2e-protocol.md).
- Protocol **v2** is implemented ([`docs/e2e-protocol-v2.md`](docs/e2e-protocol-v2.md)): identity **per device** instead of per platform slot, one-time keys handed out only once, and a Double Ratchet from libolm/vodozemac (vodozemac for new and migrated sessions). It gives forward secrecy and authenticates the sender inside the session. First contact remains TOFU; an optional signed `state_generation` checkpoint detects a restored local state.
- Each device signs its bundle and every one-time key. The server verifies the signature before storing it and the client before opening a session. A claimed one-time key is recorded in `device_one_time_keys_used` (v75) and cannot be republished; an interrupted publication discards its unpublished batch.
- Messages travel in per-device envelopes. The conversation is inside the ciphertext and the text is padded to 256-byte blocks, so moving an envelope to another thread makes decryption fail and the size only reveals a block bucket.
- A valid `revoked:<date>` proof prunes the device on send. On receive, a pending message may still open with the existing session, but a pre-key cannot establish a new session with a revoked or omitted device.
- The client pins the peer's `(identity, signing)` pair and the operator key, requires inclusion and consistency proofs, and blocks on change. The safety number is compared out of band; the interface stores the last value, blocks when it changes and offers a trust reset after the comparison. The client also disables v2 if the server publishes different keys for its own device.
- v1 remains available while either account has no active v2 device. Once both sides have at least one, the server refuses a v1-only message; `E2E_V1_SUNSET` sets the retirement date.
- Local state is encrypted with AES-GCM and a non-extractable key, serialised across tabs with `navigator.locks`, and keeps the last 500 decrypted messages. A lost browser state loses that history.
- Limits: at most 5 devices per account and no post-quantum protection. libolm is deprecated; the vodozemac 0.12 backend and its libolm→vodozemac migration are implemented and enabled for the rollout cohort (explicit migration in My account; the cohort is compiled into the image). The WASM wrapper, envelope format and trust rules have not had an independent cryptographic audit; libolm's audit does not cover them. Migrated sessions keep a receive-only libolm fallback until a continuity probe is possible.
- The browser keeps **one identity per account** (`identity-v2:<userId>` in IndexedDB), never one per browser: two accounts that share a device must not share a key pair. The single identity of older versions is adopted once, and only for the account whose published `web` key is that same key; after that it is marked as taken, so the second account creates its own and has to confirm the password to publish it.
- What it does **not** protect against, plainly: a v1 message is encrypted with the identity key of its slot, **with no forward secrecy** (no ratchet), and there is no recovery. Whoever gets both the database and one device's private key can read what that device received; losing the device or the browser data means losing that history. Changing it takes a versioned protocol change, not a patch.
- 256-bit session in an `httpOnly` cookie with `SameSite=Lax`; in production only the `__Host-` prefix is accepted, and the database only stores its SHA-256.
- Second factor (TOTP per RFC 6238, ±1 step window, anti-replay) required for moderation and administration in production; secrets are stored encrypted.
- The TOTP secret — and, in older databases, the shipping columns that v61 removed — is stored with AES-256-GCM and a key ring (`APP_ENCRYPTION_KEY`, `APP_ENCRYPTION_OLD_KEYS`), with an AAD that binds each value to its row and column. In production a value stored in plain text is a configuration error, not something to read silently: `decryptSecret()` throws and `npm run rotate:secrets` encrypts the leftovers.
- Sanctions carry a reason and a duration (1–365 days); the email includes a single-use 30-day appeal link. The person who imposed the sanction cannot review the appeal.
- Atomic quotas in the database per IP and per account, with `429` and `Retry-After`.
- Every route goes through `route()` (`src/lib/route.ts`), which resolves the session, validates the body, applies the same-origin guard to every mutation, counts the quota and translates errors. File-level tests in `tests/route.test.ts` fail if a new route skips the wrapper, if one leaves errors untranslated or if a mutation does not check the origin. `readJson()` requires `application/json` and truncates bodies over 64 KB.
- CSP with nonce and `strict-dynamic`, `X-Frame-Options: DENY`, COOP/CORP, `nosniff`, `Referrer-Policy`, `Permissions-Policy` and HSTS in production (`src/proxy.ts`).
- Directory `0700` and database `0600`; `npm run db:backup` uses SQLite's `.backup()` API and encrypts with AES-256-GCM when `WANDERBIBLIOTHEK_BACKUP_KEY` is set.
- Registration with honeypot, minimum elapsed time and optional Cloudflare Turnstile; the answer is generic so addresses are not disclosed.
- Web Push subscriptions only accept endpoints from the standard browser push providers (`fcm.googleapis.com`, Mozilla, Apple and Windows Notification Service); an arbitrary HTTPS endpoint would turn the server into an SSRF proxy.
- Account tokens are single-use, hashed and expire (24 hours for verification, 1 hour for password reset, 30 days for appeals); changing the password ends every session.
- `POST /api/account/export` requires the account password (and the 2FA code when active), then returns the account data and activity as JSON: profile metadata, listings, exchanges, messages sent and received **with their envelopes**, direct messages with theirs, reviews, lists, follows, blocks, reports, notifications, sessions, push subscriptions, devices, public keys, alerts, archived requests, appeals and newsletter status. There is no session-only `GET` export. Security-only records (hashes, tokens, private keys and abuse counters) are excluded. Deleting the account anonymises the profile, withdraws its copies, deletes its device keys and direct conversations, removes its reviews, book comments (leaving a text-less tombstone when they have replies), reading lists, favourites, wants, reading states, follows, blocks, reports, appeals, notifications, sessions and newsletter subscription, and clears its likes. It keeps the exchange history without tearing other people's threads. `GET /api/notifications` also reports the number of unread items.
- An encrypted message is rejected when the envelope for one of the recipient's active devices is missing: that device could not read it and the failure would only show up days later.
- Notifications that identify another person keep their text in the in-app inbox, but the email and push copies use a generic text and an opaque `/api/notifications/<id>/go` link: the mail provider and the push service never receive the sender or the direct link. This removes copies of the graph from logs and third parties; it does **not** remove `dm_threads(user_a, user_b)` or `requests(requester_id, owner_id)`, which is the remaining limit described in [`docs/e2e-protocol-v2.md`](docs/e2e-protocol-v2.md) §9.1.

## Transparency

Wanderbibliothek separates two questions that are easy to mix: **which code is
running** and **what content is being served**. Each has its own, deliberately
limited, mechanism.

**Software.** `/api/version` is public and publishes the commit, the image digest
and the build time the instance was built with, plus the repository links. When a
deployment does not know them, the fields are `null` rather than invented. The
release workflow (`.github/workflows/release.yml`) pushes every `v*` tag to GHCR
by digest, attaches an SBOM, signs the image with cosign in keyless mode and
publishes `SHA256SUMS` with the release. The SLSA provenance comes from
`slsa-github-generator`, which makes it verifiable with `slsa-verifier` as well
as with cosign. `deploy/verify-release.sh` checks both signatures against this
repository and workflow; `deploy/README.md` documents the exact commands.

**Content.** The maintenance cron creates at most one snapshot per day of the
public catalogue: one canonical JSON line per work, its SHA-256, a Merkle root and
an Ed25519 signature (when `TRANSPARENCY_SIGNING_KEY` is set). `/api/transparency`
lists the snapshots and `/api/transparency/export` serves the exact NDJSON that was
signed. `npm run transparency:verify -- --url …` recomputes everything from
outside and checks the chain of roots; an external witness can pin a root and
detect a rewritten snapshot. The payload only contains data that is already
public — work, editions, copies per city — and never who owns a copy, so the
whole thing can be public without exposing anyone. Moderation stays aggregate,
for the same reason: per-case detail would identify people in a small community.

The key directory is signed in the same pass: `/api/transparency/keys` publishes
roots and signatures without saying which key belongs to which account, and each
account can request its inclusion proof at `/api/account/keys/proof`, so a
substituted key cannot be proven against a published root.

**What is not covered.** Without hardware attestation (TPM 2.0 with IMA and a
verifier such as Keylime, or a confidential VM with SEV-SNP/TDX), nothing
cryptographically proves that the process answering is the signed image. Open
code, signed images and signed snapshots make tampering **detectable**, not
impossible. The technical documentation and `deploy/README.md` state this
explicitly instead of implying a guarantee that does not exist.

## Permissions per resource

Signing in is not enough: every operation also checks that the resource belongs to the person asking for it, and does so **inside the query** (`owner_id = ?` or “either of the two parties”), not in an `if` in the component. When the resource must not be visible to the requester, the query hides it and answers `404` (“it does not exist”); for actions on already visible resources or relationships it answers `403` with a permission message.

| Operation | Signed out | Another account | Party or owner | Administration |
|---|---|---|---|---|
| Browse the catalogue and a work page | Yes | Yes | Yes | Yes |
| Publish a copy | No | Yes, with a confirmed email | Yes | Yes |
| Edit, pause or withdraw a copy | No | No | Only its owner | Withdraws, does not edit |
| See an exchange request | No | No | Only its two parties | No |
| Accept, cancel or confirm an exchange | No | No | Its two parties, according to role and transition | No |
| Read or write in a direct thread | No | No | Its participants; to write, the recipient’s policy must allow it — mutual following by default, or an accepted/completed exchange when the recipient chose `exchanged` — and a published key is needed to encrypt | No |
| Rate the other person | No | No | Once, after the exchange is completed | No |
| Comment or write in a list | No | Yes, with a confirmed email | Yes | Yes |
| Moderate: reports, suspensions, removals | No | No | No | Yes, with 2FA in production |
| Export or delete the account | No | No | Only its owner | No |

Two roles share the team: a **moderator** (`is_moderator`) reviews reports, hides content and can reject an appeal; an **administrator** (`is_admin`) can also suspend accounts, appoint the team and lift a suspension when an appeal is upheld. Sanctions require a reason and a duration, and an appeal can only be reviewed by someone other than the sanctioner. In production both roles require a second factor.

`tests/authorization.test.ts` walks this table with an owner, a third account and a one-sided follow; the privacy, exchange and governance tests cover the remaining roles.

## Environment variables

Outside production, `WANDERBIBLIOTHEK_ALLOW_PLAINTEXT=1` permits cleartext secrets for development. In production the flag is rejected at startup and `encryptSecret()` fails if no key is configured; `src/instrumentation.ts` checks the configuration at start-up and aborts on error, leaving the reason in the log.

| Variable | Default | Purpose |
| --- | --- | --- |
| `NEXT_PUBLIC_SITE_URL` | `http://localhost:3000` | Base for the canonical URLs, `sitemap.xml` and `robots.txt`. Mandatory in production, always `https://`. |
| `APP_ENCRYPTION_KEY` | unset | 32 bytes in hex or base64 for the TOTP secret. Mandatory; `APP_ENCRYPTION_KEY_ID` and `APP_ENCRYPTION_OLD_KEYS` are only needed when rotating it. |
| `WANDERBIBLIOTHEK_DB` | `.data/wanderbibliothek.db` | SQLite database path (`:memory:` in tests). |
| `BREVO_API_KEY` / `MAIL_FROM` | unset | Mail sent directly through the Brevo API. `MAIL_FROM` accepts `Name <address@domain>`. In production this pair or the webhook is mandatory; with neither, start-up fails. |
| `MAIL_WEBHOOK_URL` / `MAIL_WEBHOOK_TOKEN` | unset | Alternative to Brevo: receives `{to, subject, text}`; with both configured the webhook wins. |
| `MAINTENANCE_TOKEN` | required in production | Token for `POST /api/cron/maintenance`; production refuses to start without it because retention and mail retries would stop silently. |
| `TRUST_PROXY` | unset | `1` only behind your own proxy: allows `X-Forwarded-For`/`-Host` and enables per-IP quotas. |
| `SSE_MAX_STREAMS` | `500` | Global cap on open live streams (SSE). Each account is already limited to 3; this protects file descriptors and SQLite timers on a single instance. |
| `WANDERBIBLIOTHEK_BACKUP_KEY` / `WANDERBIBLIOTHEK_BACKUP_KEEP` | unset / `14` | Key of the encrypted backups and how many are kept when rotating. In production the key is mandatory: without it the service does not start. |
| `ERROR_WEBHOOK_URL` / `ERROR_WEBHOOK_TOKEN` | unset | Receive 500s as JSON, already redacted. |
| `NEXT_PUBLIC_TURNSTILE_SITE_KEY` / `TURNSTILE_SECRET` | unset | Enable Cloudflare Turnstile on registration. Read at request time (not baked into the bundle); the secret without the public key refuses to start, because every sign-up would be rejected. |
| `REQUIRE_EMAIL_VERIFICATION` | production: required | In production a confirmed address is required to publish, request, comment and write; `0` disables it and `1` forces it outside production. |
| `AUDIT_RETENTION_DAYS` | `730` | Days `admin_audit` is kept (0 = forever). |
| `MESSAGE_RETENTION_DAYS` | `365` | Days of exchange and direct messages (and their envelopes) kept. `0` keeps them forever; otherwise the cron deletes older messages and spent one-time keys. |
| `LEGAL_*` | unset | Controller, address, contact and optional details for `/datenschutz` and `/aviso-legal`. |
| `TRANSPARENCY_SIGNING_KEY` | unset | Ed25519 private key (PKCS#8 in base64, or PEM) used to sign the daily catalogue snapshots. Without it, catalogue snapshots are published unsigned and v2 device activation/proof answers `503`. |
| `E2E_V1_SUNSET` | unset | ISO date from which v1 envelopes are rejected with `410`. |
| `APP_COMMIT_SHA` / `APP_BUILD_TIME` | unset | Build identity published at `/api/version`. Filled by the release workflow (Docker build args) or by `deploy/deploy.sh` (`.build-info.json`). |
| `WANDERBIBLIOTHEK_IMAGE` | unset | Deployment reference pinned by digest; the container receives it as `APP_IMAGE`, which `/api/version` publishes. |
| `WANDERBIBLIOTHEK_CPUS` | `1.5` | CPU limit for the application container. The root filesystem is read-only; only `/data`, the Next cache and `/tmp` are writable, and `/backups` is mounted read-only. |

The canonical template is `deploy/env.example`: it holds the variables an operator sets, commented with their default value. The `APP_*` build values are injected by the deployment or the release workflow.

## Tests and continuous integration

`npm test` runs 1260 unit and integration tests in 167 files (Node test runner on SQLite in memory), and `npm run test:e2e` adds 95 browser tests in Chromium, starting its own server on port 3100; `npm run test:e2e:smoke` runs the WebCrypto/IndexedDB smoke in Firefox and WebKit.

`npm run test:coverage` enforces minimum thresholds of 92 % lines, 80 % branches and 88 % functions. Two of the browser tests are guards rather than features: `e2e/accesibilidad.spec.ts` runs **axe** (WCAG 2.0/2.1 A and AA) on the home page, the catalogue, a copy page and the sign-in dialog and fails on `serious` or `critical` findings, and `e2e/rendimiento.spec.ts` checks that a catalogue visit stays under a **byte budget** and that no single image goes over 250 KB — the guard against covers going back to the 1.3 MB originals. The budget is measured against the production build, so it only runs in CI. Continuous integration (`.github/workflows/ci.yml`) runs `lint`, `typecheck`, `test`, `test:coverage`, `build`, `npm audit --omit=dev`, the browser tests and a build of the Docker image, which is then scanned with Trivy. A separate `vodozemac` job compiles the Rust/WASM wrapper, runs `fmt`/`clippy`, `cargo audit`, `cargo test`, the backend contract, the C2.2 migration/classification checks, the C2.4 client/server migration integration, the libolm interoperability suite, the strict WASM reference hash, the two-tab migration E2E and a browser smoke in Chromium, Firefox and WebKit. The image scan only fails on **critical vulnerabilities that have a fix**; `npm audit --omit=dev` follows npm's rule and can also fail on high or unfixed advisories.

Each release publishes **CycloneDX SBOMs** for the Node production dependencies (`npm sbom`) and for the Rust crates of the vodozemac wrapper (`cargo cyclonedx`), so an advisory can be traced back to a deployment. The vodozemac WASM build is path-normalized, so its reference hash can be checked against `src/lib/vodozemac/wasm.sha256`. Tags (`v*`) go through `.github/workflows/release.yml`: GHCR image pinned by digest, SLSA provenance, image SBOM, cosign keyless signature and a release with `SHA256SUMS` and the image reference. `tests/no-secrets.test.ts` scans the working tree and, when a full clone is available, the complete git history (added lines and commit messages) for credentials (Brevo keys, GitHub tokens, private keys, 32-byte keys assigned to a key-like variable), locally and in CI, without any service; CI checks out with `fetch-depth: 0` for that. Static analysis (CodeQL, `security-extended`) lives in `.github/workflows/codeql.yml` and is also scheduled weekly.

CI also audits **development** dependencies with `npm run audit:dev` (`scripts/audit-dev.ts`): ESLint, TypeScript and Playwright build what gets published. It applies the same rule as the image scan — a **high or critical advisory with a non-breaking fix fails the job**, because that can be resolved in the change itself; one with no published patch, or one whose only fix is a major bump, is reported in the job summary and does not block. A bare `npm audit` fails in both cases, which leaves the branch red for something the repository cannot fix. And the `minimatch@11` `override` in `package.json` is there because `@typescript-eslint/typescript-estree` resolved a version carrying a ReDoS advisory; it only affects the ESLint chain, not the runtime, and can be dropped once that dependency brings it on its own.

```bash
npm install
npm run lint && npm run typecheck && npm test
npm run build
npx playwright install chromium && npm run test:e2e
```

## Operations

- `npm run db:backup` uses SQLite's `.backup()` API, checks integrity, rotates backups, encrypts when a key is present and runs `WANDERBIBLIOTHEK_BACKUP_HOOK`. Never copy the file while WAL is active.
- `npm run simulacro:restauracion` copies a database, restores it in an empty directory, starts the production build against it and checks health, version, catalogue and export. It writes a JSON report with the measured RTO under `.data/reports/`.
- `npm run carga:publica` runs a read-only load test against public and health routes, with configurable concurrency, duration and p95/error thresholds. Use staging or a local copy, not production without coordination.
- `npm run db:verify` is the restore rehearsal: it decrypts the newest backup (or the one given as an argument), opens it read-only like the app would, runs `integrity_check` and `foreign_key_check`, checks the schema version and counts the main tables. It exits non-zero when the backup cannot be restored. The `wanderbibliothek-verify.timer` runs it every Sunday against the latest backup, so a copy that no longer restores shows up in the journal instead of on the day it is needed.
- `POST /api/cron/maintenance` with `Authorization: Bearer $MAINTENANCE_TOKEN` expires requests, purges sessions, notifications and quotas, deletes old activity (`events`, 180 days), resolved reports (1 year), resolved appeals (2 years) and the moderation audit according to `AUDIT_RETENTION_DAYS`; it also prunes messages, their envelopes and spent one-time keys according to `MESSAGE_RETENTION_DAYS` (one year by default; `0` keeps them forever).
- `npm run user:verify -- <address>` and `npm run admin:2fa-off -- <address>` are the emergency exits when mail or the second factor locks someone out.
- `npm run moderator:create -- <address> 'password'` creates a moderation-only account (no suspensions); `npm run admin:create` keeps creating administrators.
- `npm run informe:moderacion -- [--days 30] [--json]` prints aggregate moderation figures — reports, measures, suspensions and appeals — without names or individual cases.
- `npm run transparency:snapshot` creates a signed catalogue snapshot immediately (the cron already does one a day); `npm run transparency:verify -- --url https://…` checks it from outside, recomputing the hash, the Merkle root and the Ed25519 signature and checking the chain of roots. `--key-fingerprint` pins the Ed25519 public key and `--pin` the Merkle root, so an external witness fails if a snapshot is rewritten or the instance starts signing with another key.
- Every handler wrapped by `route()` leaves a `[req] {…}` line and the `x-response-time` header; the two Open Graph image routes are outside that wrapper. The path is logged as a template (`/api/direct/:userId`, `/u/:id`) and nginx does not log the `Referer`; the journal therefore does not become a second social graph. nginx logs every application request with the same `x-request-id` (also returned to the client), so a request can still be correlated end to end.
- `GET /api/metrics` returns uptime, memory, p50/p95/p99 latency, error and request counters, open live streams, the state of each job queue and database/WAL size. JSON by default; `?format=prometheus` (or `Accept: text/plain`) returns the same picture in the exposition format, so a scraper needs no translator. It accepts an admin session **or** the `MAINTENANCE_TOKEN` — the watchdog and a local scraper have no cookie — and never carries request data. `deploy/nginx.conf` only lets it in from the host, like the maintenance cron: it is an operations endpoint, not a page. The cron keeps 30 days of samples in `metrics_samples` (one every 15 minutes); the native admin dashboard at `/admin/estadisticas` draws them server-side, without Prometheus or Grafana.
- `npm run mail:health [-- --json]` checks what makes a mailbox trust the sender — SPF, DKIM under `<MAIL_DKIM_SELECTOR>._domainkey.<domain>` and the DMARC policy — plus the real state of the queue: pending, lost in the last 24 h and how many minutes the most overdue one has been late. It exits 1 when something has to be fixed, so it can be chained into maintenance. If the provider accepts a message and the inbox files it as spam, nothing else records it.
- A query over 50 ms leaves a `[db] consulta lenta` notice with its duration and the truncated SQL: `better-sqlite3` is synchronous, so while a query runs the whole process is stopped. The cron also returns under `db` the size of the file, the WAL and the free pages **after** the checkpoint.
- A single instance: SQLite has one writer, so horizontal scaling needs PostgreSQL. The live channel does **not**: the in-memory bus is only a latency shortcut and the source of truth is a stamp polled from the database, so a second process keeps working (up to 15 s of delay between instances). A shared bus would remove that delay, not enable the deployment.
- Updating restarts that single process: the deploy scripts take a backup, swap the release, restart and check `/api/health`, rolling back on failure. An update therefore means a few seconds of downtime, and there is no high availability.
- Order-of-magnitude figures from `npm run bench:sqlite` on a development machine: about 99 000 single writes/s, 250 000/s in a batch, 350 000 reads/s by primary key and 2 000/s for a filter without an index over 5 000 rows. They depend on hardware; the real limit is the duration of each transaction, not the number of visits.

Secrets are stored as `enc:v2:<key>:<flags>:<iv>.<tag>.<data>`. To change the key without losing anything:

```bash
# 1. Dry run: the new key is active, the old one stays for reading
APP_ENCRYPTION_KEY=<new> APP_ENCRYPTION_OLD_KEYS=<old> \
  npm run rotate:secrets -- --dry-run

# 2. When the report adds up, without --dry-run
APP_ENCRYPTION_KEY=<new> APP_ENCRYPTION_OLD_KEYS=<old> \
  npm run rotate:secrets

# 3. Remove APP_ENCRYPTION_OLD_KEYS
```

## Deployment

- The full guide (system user, systemd, nginx, TLS, timers and restore) is in [`deploy/README.md`](deploy/README.md).
- `deploy/wanderbibliothek.service`, `deploy/nginx.conf` and `deploy/env.example`: the application listens on `127.0.0.1:3000`, nginx terminates TLS, and `/api/requests` runs without buffering so the SSE channel is not cut.
- `deploy/wanderbibliothek-maintenance.timer` (every 15 minutes) and `deploy/wanderbibliothek-backup.timer` (every 6 hours).
- Alternatively `Dockerfile` and `docker-compose.yml`, multi-stage and with production dependencies only; the image build is checked in CI. `better-sqlite3` compiles with node-gyp, so the final stage reuses the `node_modules` already built in the dependencies stage and prunes devDependencies instead of installing again.
- When a required setting is missing from the configuration, `assertEnv()` throws during `register()`, the process exits and systemd restarts it; `/api/health` never becomes healthy. Only `WANDERBIBLIOTHEK_SKIP_ENV_CHECK=1` lets it start anyway.
- `tsx` is a production dependency: `admin:create`, `db:backup`, `user:verify` and `smoke` need it. The final image reuses the compiled `node_modules` from the dependencies stage and runs `npm prune --omit=dev`, instead of installing again.

## Interface and accessibility

- Internal pages use the `SiteShell` shell; the home page, catalogue, shelf, exchanges and community use the `wanderbibliothek-app` client island with its own shell.
- The main interface palette comes from tokens (`src/app/styles/tokens.css`); the admin statistics dashboard has its own `--gf-*` palette in `monitoring.css`, and a few fixed brand colours live in icons, the manifest, the OG images and the standalone error page. The night theme has its own cyberpunk palette (deep blue, electric cyan and magenta), ambient glows, a faint grid with scanlines, hover halos and a neon focus ring, and keeps the same AA minimum.
- Four breakpoints (480, 768, 1120 and 1400/1800 px), spacing scale from 4 to 48 px and controls at 40 px, 44 px on mobile.
- Dialogs with trapped focus, closing on `Escape` and focus restoration; a "Skip to content" link, `aria-current` in navigation, filters with `aria-pressed` and errors with `role="alert"`.
- Minimum AA contrast, type from 12 px, 44 px touch targets on phones and `prefers-reduced-motion` respected.
- First steps: the home page shows a dismissible checklist for signed-in accounts (complete the profile, publish a copy, request one, follow a reader) fed by the server, and a four-step welcome tour. The tour is offered on the home page to accounts that have neither published nor requested anything, and can be replayed from `/cuenta` with `/?tour=1`. The tour mark lives in `localStorage` (`wb-tour-seen`); the checklist dismissal is stored in the account (`users.onboarding_checklist_dismissed_at`, v69), with `wb-checklist-off` kept only as a legacy fallback.
- The interface is trilingual and every language has its own URL: German is the default and stays unprefixed (`/werk/x`), while Spanish and English are published under `/es/…` and `/en/…`, each with its own `hreflang` and canonical so search engines index them separately (the `/es`/`/en` prefix is removed by `rewrites()` in `next.config.ts`; the proxy derives the locale and passes it in a header and cookie). Inside a prefixed URL the prefix wins; otherwise the switcher does, setting the `wanderbibliothek-locale` cookie and, with a session, the account preference used for notifications and mail. Without a preference the browser language (`Accept-Language`) decides; German is the last resort. Mail links carry `?lang=…` so the page they open speaks the language of the message.

## Further reading

- [`README.md`](README.md) — what the project is, its principles and how to run it.
- [`CONTRIBUTING.md`](CONTRIBUTING.md) — environment, quality commands, commit conventions and migration rules.
- [`GOVERNANCE.md`](GOVERNANCE.md) — roles, moderation, sanctions and appeals.
- [`docs/e2e-protocol.md`](docs/e2e-protocol.md) — v1 messaging protocol, threat model and its accepted limitations (no forward secrecy, no anti-replay, TOFU keys).
- [`docs/e2e-protocol-v2.md`](docs/e2e-protocol-v2.md) — v2 device protocol, Double Ratchet, key directory and its remaining limits.
- [`SECURITY.md`](SECURITY.md) — how to report a vulnerability and self-hosting notes.
- [`deploy/README.md`](deploy/README.md) — step-by-step deployment with systemd, nginx and TLS.
- [`LICENSE`](LICENSE) — AGPL-3.0.
- [`NOTICE`](NOTICE) — credits for the cover photograph and for the third-party components.
