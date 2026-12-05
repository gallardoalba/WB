# Mapa de arquitectura de Wanderbibliothek

> Generado por `npm run docs:map`. No editar a mano.
> Esquema actual: v84.

## Rutas API

| Ruta | Métodos | Tipo | Archivo |
| --- | --- | --- | --- |
| `/api/account/appeal-link` | POST | JSON | `src/app/api/account/appeal-link/route.ts` |
| `/api/account/appeals` | POST | JSON | `src/app/api/account/appeals/route.ts` |
| `/api/account/delete` | POST | JSON | `src/app/api/account/delete/route.ts` |
| `/api/account/devices` | GET | JSON | `src/app/api/account/devices/route.ts` |
| `/api/account/devices/:deviceId` | DELETE, PUT | JSON | `src/app/api/account/devices/[deviceId]/route.ts` |
| `/api/account/email` | DELETE, GET, PATCH | JSON | `src/app/api/account/email/route.ts` |
| `/api/account/export` | GET, POST | JSON | `src/app/api/account/export/route.ts` |
| `/api/account/keys` | GET, PUT | JSON | `src/app/api/account/keys/route.ts` |
| `/api/account/keys/proof` | GET | JSON | `src/app/api/account/keys/proof/route.ts` |
| `/api/account/locale` | POST | JSON | `src/app/api/account/locale/route.ts` |
| `/api/account/onboarding` | POST | JSON | `src/app/api/account/onboarding/route.ts` |
| `/api/account/password` | PATCH | JSON | `src/app/api/account/password/route.ts` |
| `/api/account/privacy` | POST | JSON | `src/app/api/account/privacy/route.ts` |
| `/api/account/profile` | PATCH | JSON | `src/app/api/account/profile/route.ts` |
| `/api/account/sessions` | DELETE, GET | JSON | `src/app/api/account/sessions/route.ts` |
| `/api/account/totp` | GET | JSON | `src/app/api/account/totp/route.ts` |
| `/api/account/totp/disable` | POST | JSON | `src/app/api/account/totp/disable/route.ts` |
| `/api/account/totp/enable` | POST | JSON | `src/app/api/account/totp/enable/route.ts` |
| `/api/account/totp/recovery` | POST | JSON | `src/app/api/account/totp/recovery/route.ts` |
| `/api/account/totp/setup` | POST | JSON | `src/app/api/account/totp/setup/route.ts` |
| `/api/account/verify-email` | POST | JSON | `src/app/api/account/verify-email/route.ts` |
| `/api/admin/appeals/:id` | POST | JSON | `src/app/api/admin/appeals/[id]/route.ts` |
| `/api/admin/contributors` | GET, POST | JSON | `src/app/api/admin/contributors/route.ts` |
| `/api/admin/identifiers` | GET, POST | JSON | `src/app/api/admin/identifiers/route.ts` |
| `/api/admin/identifiers/:id` | DELETE | JSON | `src/app/api/admin/identifiers/[id]/route.ts` |
| `/api/admin/metadata-reports` | GET | JSON | `src/app/api/admin/metadata-reports/route.ts` |
| `/api/admin/metadata-reports/:id` | PATCH | JSON | `src/app/api/admin/metadata-reports/[id]/route.ts` |
| `/api/admin/moderation` | POST | JSON | `src/app/api/admin/moderation/route.ts` |
| `/api/admin/reports` | GET | JSON | `src/app/api/admin/reports/route.ts` |
| `/api/admin/reports/:id` | POST | JSON | `src/app/api/admin/reports/[id]/route.ts` |
| `/api/admin/suggestions` | GET | JSON | `src/app/api/admin/suggestions/route.ts` |
| `/api/alerts/availability` | GET, POST | JSON | `src/app/api/alerts/availability/route.ts` |
| `/api/auth/challenge` | GET | JSON | `src/app/api/auth/challenge/route.ts` |
| `/api/auth/forgot` | POST | JSON | `src/app/api/auth/forgot/route.ts` |
| `/api/auth/login` | POST | JSON | `src/app/api/auth/login/route.ts` |
| `/api/auth/logout` | POST | JSON | `src/app/api/auth/logout/route.ts` |
| `/api/auth/me` | GET | JSON | `src/app/api/auth/me/route.ts` |
| `/api/auth/register` | POST | JSON | `src/app/api/auth/register/route.ts` |
| `/api/auth/reset` | POST | JSON | `src/app/api/auth/reset/route.ts` |
| `/api/auth/verify` | POST | JSON | `src/app/api/auth/verify/route.ts` |
| `/api/blocks` | DELETE, POST | JSON | `src/app/api/blocks/route.ts` |
| `/api/books` | GET | JSON | `src/app/api/books/route.ts` |
| `/api/books/:bookId/comments` | GET, POST | JSON | `src/app/api/books/[bookId]/comments/route.ts` |
| `/api/books/:bookId/reading-state` | GET, POST | JSON | `src/app/api/books/[bookId]/reading-state/route.ts` |
| `/api/books/:bookId/want` | GET, POST | JSON | `src/app/api/books/[bookId]/want/route.ts` |
| `/api/catalog/facets` | GET | JSON | `src/app/api/catalog/facets/route.ts` |
| `/api/catalog/suggestions` | GET | JSON | `src/app/api/catalog/suggestions/route.ts` |
| `/api/cities` | GET | JSON | `src/app/api/cities/route.ts` |
| `/api/comments/:commentId` | DELETE | JSON | `src/app/api/comments/[commentId]/route.ts` |
| `/api/comments/:commentId/body` | GET | JSON | `src/app/api/comments/[commentId]/body/route.ts` |
| `/api/comments/:commentId/like` | POST | JSON | `src/app/api/comments/[commentId]/like/route.ts` |
| `/api/community` | GET | JSON | `src/app/api/community/route.ts` |
| `/api/cover/book/:bookId` | DELETE, GET, PUT | JSON | `src/app/api/cover/book/[bookId]/route.ts` |
| `/api/cron/maintenance` | POST | JSON | `src/app/api/cron/maintenance/route.ts` |
| `/api/direct/:userId` | GET, POST | JSON | `src/app/api/direct/[userId]/route.ts` |
| `/api/direct/:userId/read` | POST | JSON | `src/app/api/direct/[userId]/read/route.ts` |
| `/api/health` | GET | JSON | `src/app/api/health/route.ts` |
| `/api/isbn/:isbn` | GET | JSON | `src/app/api/isbn/[isbn]/route.ts` |
| `/api/listings` | GET, POST | JSON | `src/app/api/listings/route.ts` |
| `/api/listings/:id` | DELETE, GET, PATCH | JSON | `src/app/api/listings/[id]/route.ts` |
| `/api/listings/:id/favorite` | POST | JSON | `src/app/api/listings/[id]/favorite/route.ts` |
| `/api/lists` | GET, POST | JSON | `src/app/api/lists/route.ts` |
| `/api/lists/:listId` | DELETE, GET, PATCH | JSON | `src/app/api/lists/[listId]/route.ts` |
| `/api/lists/:listId/items` | DELETE, POST | JSON | `src/app/api/lists/[listId]/items/route.ts` |
| `/api/metadata-reports` | POST | JSON | `src/app/api/metadata-reports/route.ts` |
| `/api/metrics` | GET | JSON | `src/app/api/metrics/route.ts` |
| `/api/newsletter/confirm` | POST | JSON | `src/app/api/newsletter/confirm/route.ts` |
| `/api/newsletter/subscribe` | POST | JSON | `src/app/api/newsletter/subscribe/route.ts` |
| `/api/newsletter/unsubscribe` | POST | JSON | `src/app/api/newsletter/unsubscribe/route.ts` |
| `/api/notifications` | GET | JSON | `src/app/api/notifications/route.ts` |
| `/api/notifications/:notificationId` | DELETE, PATCH | JSON | `src/app/api/notifications/[notificationId]/route.ts` |
| `/api/notifications/:notificationId/go` | GET | JSON | `src/app/api/notifications/[notificationId]/go/route.ts` |
| `/api/notifications/read` | POST | JSON | `src/app/api/notifications/read/route.ts` |
| `/api/og/:locale` | ? | OG | `src/app/api/og/[locale]/route.tsx` |
| `/api/og/werk/:id` | ? | OG | `src/app/api/og/werk/[id]/route.tsx` |
| `/api/public/export` | GET | JSON | `src/app/api/public/export/route.ts` |
| `/api/public/openapi.json` | GET | JSON | `src/app/api/public/openapi.json/route.ts` |
| `/api/public/works` | GET | JSON | `src/app/api/public/works/route.ts` |
| `/api/public/works/:id` | GET | JSON | `src/app/api/public/works/[id]/route.ts` |
| `/api/push` | DELETE, GET, POST | JSON | `src/app/api/push/route.ts` |
| `/api/reports` | POST | JSON | `src/app/api/reports/route.ts` |
| `/api/requests` | GET, POST | JSON | `src/app/api/requests/route.ts` |
| `/api/requests/:requestId` | GET, PATCH | JSON | `src/app/api/requests/[requestId]/route.ts` |
| `/api/requests/:requestId/events` | GET | JSON | `src/app/api/requests/[requestId]/events/route.ts` |
| `/api/requests/:requestId/incident` | POST | JSON | `src/app/api/requests/[requestId]/incident/route.ts` |
| `/api/requests/:requestId/messages` | GET, POST | JSON | `src/app/api/requests/[requestId]/messages/route.ts` |
| `/api/requests/:requestId/read` | POST | JSON | `src/app/api/requests/[requestId]/read/route.ts` |
| `/api/requests/:requestId/review` | POST | JSON | `src/app/api/requests/[requestId]/review/route.ts` |
| `/api/saved-searches` | GET, POST | JSON | `src/app/api/saved-searches/route.ts` |
| `/api/saved-searches/:id` | DELETE | JSON | `src/app/api/saved-searches/[id]/route.ts` |
| `/api/shelf` | GET | JSON | `src/app/api/shelf/route.ts` |
| `/api/transparency` | GET | JSON | `src/app/api/transparency/route.ts` |
| `/api/transparency/export` | GET | JSON | `src/app/api/transparency/export/route.ts` |
| `/api/transparency/keys` | GET | JSON | `src/app/api/transparency/keys/route.ts` |
| `/api/transparency/keys/consistency` | GET | JSON | `src/app/api/transparency/keys/consistency/route.ts` |
| `/api/users/:userId/devices` | GET | JSON | `src/app/api/users/[userId]/devices/route.ts` |
| `/api/users/:userId/devices/:deviceId/claim` | POST | JSON | `src/app/api/users/[userId]/devices/[deviceId]/claim/route.ts` |
| `/api/users/:userId/devices/:deviceId/proof` | GET | JSON | `src/app/api/users/[userId]/devices/[deviceId]/proof/route.ts` |
| `/api/users/:userId/follow` | POST | JSON | `src/app/api/users/[userId]/follow/route.ts` |
| `/api/version` | GET | JSON | `src/app/api/version/route.ts` |
| `/api/werk/:id/citation` | GET | JSON | `src/app/api/werk/[id]/citation/route.ts` |

## Tablas SQLite

55 tablas de dominio en la instantánea del esquema.

```
account_tokens
admin_audit
appeals
auth_attempts
availability_alerts
blocks
book_comment_likes
book_comments
book_contributors
book_identifiers
book_wants
books
cities
city_distances
device_keys
device_one_time_keys
device_one_time_keys_used
dm_message_envelopes
dm_messages
dm_reads
dm_threads
entities
events
favorites
follows
jobs
key_directory_log
key_snapshots
listing_tags
listings
message_envelopes
messages
metadata_reports
metrics_samples
newsletter_subscriptions
notifications
public_key_history
push_subscriptions
reading_list_items
reading_lists
reading_states
reports
request_archives
request_reads
requests
reviews
saved_searches
search_misses
sessions
throttle
totp_recovery_codes
transparency_snapshots
user_keys
users
works
```

Tablas internas de FTS (no forman parte del modelo de dominio): books_fts, books_fts_config, books_fts_data, books_fts_docsize, books_fts_idx, listings_fts, listings_fts_config, listings_fts_data, listings_fts_docsize, listings_fts_idx.

## Módulos de repositorio

```
src/lib/repo/account.ts
src/lib/repo/alerts.ts
src/lib/repo/appeals.ts
src/lib/repo/catalog.ts
src/lib/repo/comments.ts
src/lib/repo/devices.ts
src/lib/repo/direct.ts
src/lib/repo/identifiers.ts
src/lib/repo/journey.ts
src/lib/repo/lists.ts
src/lib/repo/maintenance.ts
src/lib/repo/metadata-reports.ts
src/lib/repo/moderation-report.ts
src/lib/repo/moderation.ts
src/lib/repo/newsletter.ts
src/lib/repo/notifications.ts
src/lib/repo/profile.ts
src/lib/repo/provenance.ts
src/lib/repo/public-works.ts
src/lib/repo/reading.ts
src/lib/repo/requests.ts
src/lib/repo/reviews.ts
src/lib/repo/saved-searches.ts
src/lib/repo/shared.ts
src/lib/repo/snapshots.ts
src/lib/repo/social.ts
src/lib/repo/stats.ts
src/lib/repo/suggestions.ts
src/lib/repo/totp-recovery.ts
src/lib/repo/totp.ts
src/lib/repo/users.ts
src/lib/repo/wants.ts
src/lib/repo/works.ts
```

## Tests

- Unitarios/integración: 160 ficheros en `tests/`.
- Navegador: 14 ficheros en `e2e/`.

### Unitarios

```
tests/account-email.test.ts
tests/architecture-map.test.ts
tests/audit-dev.test.ts
tests/authentication.test.ts
tests/authorization.test.ts
tests/backup-guard.test.ts
tests/backup-hook.test.ts
tests/backup-verify.test.ts
tests/build-info.test.ts
tests/captcha.test.ts
tests/carga-publica.test.ts
tests/catalog-search.test.ts
tests/citation.test.ts
tests/cities-germany.test.ts
tests/city-lookup.test.ts
tests/city-search.test.ts
tests/client-api.test.ts
tests/concurrency-processes.test.ts
tests/contracts.test.ts
tests/cover-convert.test.ts
tests/cover-image.test.ts
tests/cover-route.test.ts
tests/cron-maintenance.test.ts
tests/db-concurrency.test.ts
tests/db-file.test.ts
tests/deploy-scripts.test.ts
tests/devices.test.ts
tests/dnb-marc.test.ts
tests/docs-version.test.ts
tests/e2e-identity.test.ts
tests/e2e-property.test.ts
tests/e2e-v2-chat-store.test.ts
tests/e2e-v2-chat.test.ts
tests/e2e-v2-device.test.ts
tests/e2e-v2-directory.test.ts
tests/e2e-v2-idb.test.ts
tests/e2e-v2-locks.test.ts
tests/e2e-v2-safety.test.ts
tests/e2e-v2.test.ts
tests/env-check.test.ts
tests/exchange-audit.test.ts
tests/facets.test.ts
tests/formatting.test.ts
tests/governance.test.ts
tests/health.test.ts
tests/i18n.test.ts
tests/identifiers.test.ts
tests/impact.test.ts
tests/isbn-lookup.test.ts
tests/jobs.test.ts
tests/key-transparency.test.ts
tests/legacy-upgrade.test.ts
tests/legal-documents.test.ts
tests/live.test.ts
tests/mail-health.test.ts
tests/mail-outbox.test.ts
tests/mail-templates.test.ts
tests/mailer-failures.test.ts
tests/message-encryption.test.ts
tests/message-v2.test.ts
tests/metadata-reports.test.ts
tests/metrics-history.test.ts
tests/metrics.test.ts
tests/migrations-data.test.ts
tests/migrations-v83.test.ts
tests/newsletter.test.ts
tests/nginx.test.ts
tests/no-secrets.test.ts
tests/observability.test.ts
tests/og-cache.test.ts
tests/og-card.test.ts
tests/olm-integrity.test.ts
tests/onboarding.test.ts
tests/ops-auth.test.ts
tests/privacy-anon.test.ts
tests/privacy-settings.test.ts
tests/privacy.test.ts
tests/prometheus.test.ts
tests/provenance.test.ts
tests/proxy.test.ts
tests/public-api.test.ts
tests/public-routes.test.ts
tests/public-works-cache.test.ts
tests/push.test.ts
tests/repo-edges.test.ts
tests/repo.test.ts
tests/request-archive.test.ts
tests/request-flow.test.ts
tests/restore-drill.test.ts
tests/reviews-trust.test.ts
tests/route.test.ts
tests/saved-searches.test.ts
tests/schema-snapshot.test.ts
tests/schema.test.ts
tests/search-suggestions.test.ts
tests/secret-box-formats.test.ts
tests/security.test.ts
tests/sensitive-routes.test.ts
tests/service-docs.test.ts
tests/session-lifecycle.test.ts
tests/sessions.test.ts
tests/site-maintenance.test.ts
tests/social.test.ts
tests/suggestions.test.ts
tests/text.test.ts
tests/throttle-maintenance.test.ts
tests/totp-recovery.test.ts
tests/transparency-api.test.ts
tests/transparency.test.ts
tests/type-scale.test.ts
tests/v10.test.ts
tests/v11.test.ts
tests/v12.test.ts
tests/v13.test.ts
tests/v14.test.ts
tests/v15.test.ts
tests/v16.test.ts
tests/v19.test.ts
tests/v22.test.ts
tests/v23.test.ts
tests/v24.test.ts
tests/v25.test.ts
tests/v26.test.ts
tests/v28.test.ts
tests/v29.test.ts
tests/v30.test.ts
tests/v31.test.ts
tests/v32.test.ts
tests/v33.test.ts
tests/v34.test.ts
tests/v36.test.ts
tests/v39.test.ts
tests/v4.test.ts
tests/v41.test.ts
tests/v42.test.ts
tests/v43.test.ts
tests/v44.test.ts
tests/v45.test.ts
tests/v46.test.ts
tests/v47.test.ts
tests/v48.test.ts
tests/v49.test.ts
tests/v5.test.ts
tests/v50.test.ts
tests/v51.test.ts
tests/v56.test.ts
tests/v57.test.ts
tests/v58.test.ts
tests/v59.test.ts
tests/v6.test.ts
tests/v60.test.ts
tests/v64.test.ts
tests/v8.test.ts
tests/v9.test.ts
tests/validation.test.ts
tests/version-api.test.ts
tests/watchdog.test.ts
tests/witness.test.ts
tests/work-summary.test.ts
tests/works-report.test.ts
```

### Navegador

```
e2e/accesibilidad.spec.ts
e2e/account.spec.ts
e2e/api.spec.ts
e2e/app.spec.ts
e2e/crypto-smoke.spec.ts
e2e/crypto-v2.spec.ts
e2e/direct.spec.ts
e2e/locale.spec.ts
e2e/motion.spec.ts
e2e/onboarding.spec.ts
e2e/optimistic.spec.ts
e2e/rendimiento.spec.ts
e2e/search.spec.ts
e2e/seguridad.spec.ts
```

## Verificación

```bash
npm test
npm run lint
npm run typecheck
npm run test:e2e   # workers: 1
npm run db:schema-snapshot
npm run impact
npm run validate
npm run docs:map:check
```

## Límites conocidos

- SQLite se despliega en una sola instancia; no hay coordinación multi-proceso.
- v1 no tiene forward secrecy, post-compromise security ni anti-replay; v2 usa un Double Ratchet y los aporta, con TOFU inicial y sin protección post-cuántica.
- El servidor guarda sobres cifrados, nunca mensajes E2E en claro.
