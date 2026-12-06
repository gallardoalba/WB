# Data map

| Domain | Tables | Purpose | Access |
|---|---|---|---|
| Accounts | users, sessions, auth_attempts | identity and access | minimal, scoped admin |
| Catalogue | works, books, listings, listing_tags | catalogue and availability | public, without personal data |
| Exchanges | requests, messages, message_envelopes | E2E coordination | participants |
| Social | comments, reviews, follows, lists | community | according to visibility |
| Moderation | reports, appeals, admin_audit | safety and coexistence | moderation |
| Operations | jobs, throttle, metrics_samples | delivery and health | operations |
| New | book_identifiers, entities, book_contributors, saved_searches, metadata_reports, newsletter_subscriptions, search_misses, notifications | metadata, alerts, newsletter and quality | according to function |

Rule: no personal data in the public API or in JSON-LD.
