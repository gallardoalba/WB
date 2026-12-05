# Mapa de datos

| Dominio | Tablas | Finalidad | Acceso |
|---|---|---|---|
| Cuentas | users, sessions, auth_attempts | identidad y acceso | mínimo, admin acotado |
| Catálogo | works, books, listings, listing_tags | catálogo y disponibilidad | público sin datos personales |
| Intercambios | requests, messages, message_envelopes | coordinación E2E | participantes |
| Social | comments, reviews, follows, lists | comunidad | según visibilidad |
| Moderación | reports, appeals, admin_audit | seguridad y convivencia | moderación |
| Operación | jobs, throttle, metrics_samples | entrega y salud | operación |
| Nuevos | book_identifiers, entities, book_contributors, saved_searches, metadata_reports, newsletter_subscriptions, search_misses, notifications | metadatos, alertas, boletín y calidad | según función |

Regla: ningún dato personal en la API pública ni en JSON-LD.
