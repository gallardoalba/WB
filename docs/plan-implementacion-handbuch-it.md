# Implementation plan: improvements inspired by the *Handbuch IT in Bibliotheken*

- **Status:** implemented on branch `feature/plan-handbuch-it`; under review
- **Scope:** main Wanderbibliothek repository
- **Basis:** evaluation of the [Handbuch IT in Bibliotheken](https://it-in-bibliotheken.de/) ([CC BY 4.0](https://creativecommons.org/licenses/by/4.0/deed.de))
- **Guiding principle:** adopt library practices that improve the catalogue and the community without turning Wanderbibliothek into an institutional BMS.

---

## 1. Executive summary

Wanderbibliothek already has a solid base: an ISBN catalogue, FTS5 search, lists, exchanges, E2E messaging, moderation, backups, SBOM/SLSA, signed images, social cards and a Mastodon bot. The manual mainly contributes **discipline in metadata, discovery, accessibility, operational privacy and communication**.

This plan is organised into thirteen small, reversible work packages. The main ones are:

1. Identifiers and authority data.
3. Facets and recovery of searches with no results.
4. Saved searches and alerts.
5. Data quality and error reporting.
6. UX, personas and accessibility.
7. Security and operational privacy.
8. Communication, public API and interoperability.
9. Mobile experience, offline and help centre.
10. Technology lifecycle, dependencies and continuity.

The second review of the manual adds packages 12 and 13 and strengthens geographic discovery, change governance, the data map, the legal register and the partner library kit.

Generative AI is explicitly discarded: only deterministic duplicate and tag suggestions are kept. **Not adopted:** BMS/ILS, MARC21/PICA, Z39.50/SRU, SIP2/NCIP/PAIA, Solr/Elasticsearch, digital repositories, METS/MODS or IIIF.

---

## 1.1. Implementation status on this branch

| Area | Status |
| --- | --- |
| Catalogue, identifiers, citations, facets, alerts, API and web newsletter | Implemented and covered by automated tests |
| Metadata administration and reports | Implemented; resolution time is measured with the quality report |
| Accessibility | Automated axe check; manual review pending per `docs/accesibilidad-manual.md` |
| Restore | Reproducible local drill with `npm run simulacro:restauracion` and recorded evidence |
| Operational security | Runbooks and evidence table in `docs/security-drills.md`; incident drill and real rotation pending |
| Android app, push and offline cache | Outside this repository; not presented as implemented until verified in the real app |
| Manual licence | CC BY 4.0 per section 1.5; the edition footer still shows 3.0 DE, confirm with the publication before reusing texts |

The documentation explicitly distinguishes between implemented code, automated test and pending operational procedure. A package is not considered “done” just because it has a page or a runbook.

---

## 2. Objectives and non-objectives

### Objectives

- Improve the quality and interoperability of the catalogue.
- Make discovery more useful without adding heavy infrastructure.
- Reduce operational risk and document privacy guarantees.
- Improve accessibility and the experience of key tasks.
- Give the community sustainable communication and participation channels.
- Measure impact with first-party, aggregated data and no third-party analytics.

### Non-objectives

- Replace SQLite/FTS5 with an external search engine.
- Implement an institutional library management system.
- Manage lending, acquisitions, licences or library budgets.
- Digitise collections, host repositories or serve IIIF.
- Introduce generative AI or send data to external models or providers.
- Copy the manual without adapting it to the context of exchange between individuals.

---

## 3. Design principles

1. **Small, reversible changes.** Additive migrations, feature flags when needed and documented rollback.
2. **SQLite first.** FTS5 and aggregation queries before new databases.
3. **Open data, protected people.** JSON-LD, citations and a read-only public API; never personal data in the public catalogue.
4. **Privacy by design.** No third-party analytics, defined retention, minimisation and explicit consent.
5. **Accessibility as a requirement.** WCAG 2.2 AA as the target, with automated tests and manual review.
6. **Interoperability without dependency.** Standard formats and documented APIs; no lock-in.
7. **Documentation and attribution.** ADRs, operational guides and credit to the manual when ideas are reused.

---

## 4. Baseline

Already exists and is reused:

- `works`, `books` and `listings` as an approximation of work/edition/copy.
- Search and filters with SQLite FTS5.
- ISBN metadata import (DNB/Open Library).
- Categories, tags, covers, reading lists and similar books.
- E2E v1/v2 messaging, notifications and transactional email.
- Moderation, 2FA, export and account deletion.
- Encrypted backups, restore, SBOM, SLSA, signed images and health checks.
- Unit/integration tests, Playwright, axe and byte budget.
- Mastodon bot and analytics in the `@wanderbibliothek/mastodon` repository.

What is missing or incomplete:

- Persistent identifiers and authority data.
- Citation export.
- Facets and saved searches.
- Metadata error reporting flow.
- Accessibility statement and usability programme.
- Incident runbook, `security.txt` and status page.
- Documented public API.
- Newsletter/digest with double opt-in.

---

## 5. Work packages

Each package includes objective, scope, technical design, tests, acceptance criteria and an indicative effort.

### WP1. Identifiers and authority data

**Objective:** every work and every authorship should have stable, verifiable identifiers.

**Scope**

- `book_identifiers` table for ISBN, Wikidata, GND, ORCID, ISNI, OCLC, DOI and reference URLs.
- `entities` and `book_contributors` tables for authors, translators, publishers and other roles, with an optional `authority_id`.
- Identifier normalisation and ISBN validation.
- Assisted reconciliation with Wikidata/GND; human review before saving.
- `sameAs` in JSON-LD.

**Technical design**

- Additive migrations in `src/lib/db/migrations.ts` (`v80`–`v84`), updating `SCHEMA_VERSION`.
- `src/lib/repo/identifiers.ts` repository; entities and contributors live in the same module.
- Internal administration endpoints to propose and approve identifiers.
- Work page view with identifiers and external links.
- Import/reconciliation script in `scripts/`.

**Proposed schema**

```sql
CREATE TABLE book_identifiers (
  id TEXT PRIMARY KEY,
  book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
  scheme TEXT NOT NULL,
  value TEXT NOT NULL,
  url TEXT,
  source TEXT,
  created_at TEXT NOT NULL,
  UNIQUE (scheme, value)
);

CREATE TABLE entities (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  preferred_name TEXT NOT NULL,
  sort_name TEXT,
  wikidata_id TEXT,
  gnd_id TEXT,
  orcid TEXT,
  isni TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE book_contributors (
  book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
  entity_id TEXT NOT NULL REFERENCES entities(id) ON DELETE CASCADE,
  role TEXT NOT NULL,
  position INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (book_id, entity_id, role)
);
```

**Tests**

- ISBN validation and scheme normalisation.
- Reconciliation with simulated Wikidata/GND data.
- Valid JSON-LD with `sameAs`.
- Idempotent migration compatible with existing data.

**Acceptance criteria**

- A work can have several identifiers and several contributors.
- The work page shows verifiable links.
- The JSON-LD validates with the schema.org validator.
- Existing `books`, `works` and `listings` are not broken.

**Effort:** M/L (4-6 weeks). **Depends on:** WP2 for citations and WP9 for the public API.

---

### WP2. Citation export — discarded

Removed from this delivery: it does not fit the intended use of the platform and added a bibliographic interoperability surface that the project does not want to maintain now.

### WP3. Facets and recovery of searches with no results

**Objective:** improve discovery without changing the search engine.

**Scope**

- Facets by category, tag, language, city, copy condition and availability.
- Counts consistent with the current search.
- Active filter chips and filter clearing.
- Suggestions when there are no results: synonyms, nearby tags, similar works and city broadening.
- Aggregated logging of searches with no results to improve the catalogue.
- Map/list view by city and proximity, with aggregation and without exact addresses.

**Technical design**

- `GET /api/catalog/facets` endpoint with `GROUP BY` queries over the existing tables.
- SQLite indexes for the columns used in facets.
- Facet component on `/descubrir` and in the mobile view.
- Short in-process cache if the catalogue grows.
- Aggregation by city or district; never people's coordinates or exact addresses.

**Tests**

- Facet counts equal to the filtered results.
- Facet combinations and order.
- Searches with no results with suggestions.
- E2E for filters and accessibility with axe.

**Acceptance criteria**

- Adding or removing a facet does not lose the other filters.
- The URL is shareable and the state can be reconstructed.
- The rate of searches with no results can be measured.
- The map does not allow inferring addresses or identifying people.

**Effort:** M (2-3 weeks).

---

### WP4. Saved searches and alerts

**Objective:** people searching for a book can receive notices when it appears.

**Scope**

- Save a search with a name.
- Alerts for new copies that match the filters.
- Configurable frequency and easy unsubscribe.
- Reuse of existing notifications and email.

**Technical design**

- `saved_searches` table with a serialised query in validated JSON.
- Maintenance task that evaluates searches and creates notifications.
- Per-account and per-day limit to prevent abuse.
- Unsubscribe link in every notice.

**Proposed schema**

```sql
CREATE TABLE saved_searches (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  query_json TEXT NOT NULL,
  last_run_at TEXT,
  created_at TEXT NOT NULL
);
```

**Tests**

- Serialisation and validation of filters.
- Do not duplicate notices for the same copy.
- Per-account limits.
- E2E for sign-up and unsubscribe.

**Acceptance criteria**

- A saved search generates at most one notice per new copy.
- Unsubscribe works from email and from the account.
- No email is sent without consent.

**Effort:** M (1-2 weeks).

---

### WP5. Data quality and error reporting

**Objective:** turn record correction into a visible, measurable process.

**Scope**

- “Report an error on this record” button.
- Review queue in administration.
- Periodic quality report: empty fields, invalid ISBNs, probable duplicates, authors without an authority.
- Normalisation of spaces, capitalisation and titles.

**Technical design**

- `metadata_reports` table or reuse of `reports` with a specific type.
- Repository and endpoints with quota and moderation.
- `scripts/calidad-catalogo.ts` script for reports.
- Administration panel with filters and states.

**Tests**

- Create, resolve and discard reports.
- Calculation of quality metrics.
- Permissions and quotas.
- E2E for the form.

**Acceptance criteria**

- Anyone can report without exposing personal data.
- Administration sees a prioritised queue.
- The quality report can be run without touching production.

**Effort:** S/M (1-2 weeks).

---

### WP6. UX, personas and accessibility

**Objective:** improve key tasks with evidence, not intuition.

**Scope**

- 4-5 documented personas.
- 5 usability tests with the *think aloud* method.
- Task success metrics: publish, search, request, cancel, report.
- Public accessibility statement (WCAG 2.2 AA / BITV as reference).
- Checklist of the 13 points of the *Servicestandard* (DIN SPEC 66336).

**Technical design**

- `docs/personas.md` and `docs/usabilidad.md`.
- `/barrierefreiheit` page with commitment, known limitations and contact.
- Issue template for usability findings.
- Review with axe and manual keyboard and screen-reader tests.

**Tests**

- axe on the key pages.
- Full keyboard navigation.
- Contrast and 200 % zoom.
- Test script with 5 people.

**Acceptance criteria**

- The accessibility statement is published and honest.
- Critical findings have an issue and priority.
- Key tasks have a baseline metric.

**Effort:** S/M (1-2 weeks of preparation and execution).

---

### WP7. Security and operational privacy

**Objective:** document and test what is already done well, and close operational gaps.

**Scope**

- `/.well-known/security.txt`.
- Incident runbook and contacts.
- Backup restore drill.
- Status page or external monitoring.
- Register of subprocessors, retention and threat model.
- Dependency update policy and CVE review.
- Data map: which data lives where, purpose, legal basis, retention and access.
- Legal register: GDPR, BITV, terms, liability and contracts.
- Quarterly access and permission review.
- Basic security training for administration and moderation.
- Limits and documentation of E2E guarantees.

**Technical design**

- `public/.well-known/security.txt`.
- `docs/incident-response.md`, `docs/data-retention.md`, `docs/threat-model.md`.
- `docs/data-map.md`, `docs/legal-register.md`, `docs/access-review.md`, `docs/security-training.md`.
- `src/app/status/page.tsx` with database, job and version status (no secrets).
- Existing backup verification and restore scripts, documented.
- Record of security decisions in `docs/adr/`.

**Tests**

- Full restore in a test environment.
- `security.txt` check.
- Log review without personal data.
- Simulated incident checklist.

**Acceptance criteria**

- Anyone can report a vulnerability.
- The team knows what to do in the first hour of an incident.
- Restore has been tested in the last 90 days.
- The retention policy matches the code.
- A reviewed data map and legal register exist.
- Access is reviewed at least every quarter.

**Effort:** S/M (1-2 weeks).

---

### WP8. Communication, community and newsletter

**Objective:** sustain communication without depending on opaque platforms.

**Scope**

- Editorial calendar and content templates.
- Newsletter or digest with double opt-in.
- Mandatory alternative text on social images.
- RSS/Atom and evaluation of ActivityPub.
- Active presence on `openbiblio.social`.
- Style and tone guide.
- Change management: advance announcement, release notes, comment period and habit migration.
- “What's new” section on web/app and monthly summary.
- Contextual help linked to the help centre.

**Technical design**

- Reuse the existing mail queue and notifications.
- Subscription table with confirmation and unsubscribe token.
- Email templates without tracking.
- `docs/comunicacion.md` with pillars, frequency and examples.
- `docs/change-management.md` with the announcement, testing and adoption process.
- Reuse the social cards and Mastodon bot texts.

**Tests**

- Sign-up, confirmation and unsubscribe.
- Do not send to unconfirmed addresses.
- Valid, one-time unsubscribe links.
- Alternative text on the cards.

**Acceptance criteria**

- No email is sent without verifiable consent.
- Unsubscribe is immediate and visible.
- The editorial calendar covers at least one quarter.
- Every relevant change has an announcement, notes and a comment channel.

**Effort:** M (1-2 weeks).

---

### WP9. Public API and interoperability

**Objective:** allow other people and projects to reuse the catalogue without exposing personal data.

**Scope**

- Read-only API: works, editions, aggregated availability and metadata.
- Published OpenAPI specification.
- CSV/JSON export of the catalogue.
- Evaluate Atom/OAI-PMH for partner libraries.
- Kit for partner libraries: CSV/JSON, embeddable search widget and integration guide.
- Usage limits, cache and documentation.

**Technical design**

- Routes `src/app/api/public/works/route.ts` and `.../[id]/route.ts`.
- Serialiser that excludes users, exact cities if considered appropriate, and contact data.
- `src/app/api/public/openapi.json/route.ts` or a generated static file.
- `src/app/api/public/export/route.ts` for CSV/JSON.
- Rate limit per IP and per token if added.
- Documentation in `docs/api-publica.md` and `docs/partners.md`.

**Tests**

- Stable JSON contracts.
- Absence of personal data.
- Limits and errors.
- OpenAPI validation.

**Acceptance criteria**

- The API responds without a session and does not reveal people.
- The documentation allows integration in an afternoon.
- Contract changes are announced and versioned.
- A partner library can import the catalogue and link to work pages without talking to the team.

**Effort:** M (1-2 weeks).

---

### WP10. Deterministic suggestions (no generative AI)

**Objective:** help review the catalogue with explicit rules and first-party data.

**Scope**

- Duplicate detection by title, authorship, ISBN and shared words.
- Tag suggestions based on genre and other works in the same category.
- No text generation, summary, automatic normalisation or external provider.
- Generative AI explicitly discarded; no data will be sent to models.

**Technical design**

- Pure functions and SQLite queries; no network calls.
- Results as suggestions, never automatic application.
- Human review in administration.

**Tests**

- Duplicate and non-duplicate cases.
- Suggested tags without repeating existing ones.
- No external dependencies or personal data.

**Acceptance criteria**

- All behaviour is explained by rules and catalogue data.
- There are no generative models or external providers.
- Suggestions are reviewed before applying.

**Effort:** S (already implemented in the administration API). **Generative AI: discarded.**

---

### WP11. Operations, observability and documentation

**Objective:** keep the project maintainable by one person.

**Scope**

- ADRs for important decisions.
- Deployment, rollback, backup and maintenance runbooks.
- Technical metrics dashboard without personal data.
- Periodic review of dependencies and CVEs.
- Update of `DOCUMENTATION.md`, `docs/architecture-map.md` and test counters.

**Tests**

- `npm run check` on every release.
- Rollback drill.
- Documentation review against the code.

**Acceptance criteria**

- A new person can deploy by following the guide.
- Every release has notes and a tested rollback.
- The documentation does not contradict the code.

**Effort:** continuous.

---

### WP12. Mobile experience, offline and help centre

**Objective:** the app and the web cover real tasks even with a poor connection, and anyone can find help without relying on manual support.

**Scope**

- Review the Android app: navigation, accessibility, deep links, push notifications and offline cache for shelf/lists.
- Help centre with FAQ, step-by-step guides, short videos and texts in the three languages.
- Empty states and onboarding consistent between web and app.
- Contextual help links in key tasks.

**Technical design**

- `src/app/hilfe/page.tsx` (or equivalent localised route) with static content and shared components.
- Reuse the i18n system and existing documentation.
- Documented deep links (`/werk/...`, `/obra/...`, `/estanteria`).
- Offline cache in the app with local storage and explicit synchronisation.
- Measurement of help usage without personal data.

**Tests**

- Keyboard and screen-reader navigation on the web.
- Manual tests on Android with a slow network and no connection.
- Deep links from Mastodon and email.
- axe in the help centre.

**Acceptance criteria**

- Key tasks have contextual help and FAQ.
- The app allows viewing the shelf and saved lists offline.
- The deep link and push documentation is published.
- The help centre is accessible and translated.

**Effort:** M (2-3 weeks). **Depends on:** WP6.

---

### WP13. Technology lifecycle, dependencies and continuity

**Objective:** reduce the risk of the project depending on a single person, an unmaintained library or a service that may disappear.

**Scope**

- Inventory of dependencies, external services and owners.
- Technology radar: supported versions, end-of-support dates and update plan.
- Exit plan for critical services (email, hosting, analytics, Mastodon, ISBN providers).
- Bus factor: documentation of decisions, access and runbooks; access review.
- Operations calendar: backups, restore, certificates, dependencies and permission review.
- Sustainability: image sizes, cache, hosting energy and device longevity.

**Technical design**

- `docs/technology-radar.md`, `docs/service-inventory.md`, `docs/exit-strategy.md`, `docs/operations-calendar.md`, `docs/access-review.md`.
- Reuse SBOM and `npm audit`/Trivy; add a quarterly report.
- Dependency review on every release and an update window.
- Record decisions in ADRs.

**Tests**

- Drill for replacing a non-critical service.
- Full restore and rollback.
- Quarterly review of access and dependencies.

**Acceptance criteria**

- Every critical service has an owner, an exit plan and documentation.
- Unsupported dependencies have an update or replacement plan.
- The operations calendar is followed and reviewed.
- The project can survive the temporary absence of a key person.

**Effort:** S/M continuous. **Depends on:** WP7.

---

## 6. Roadmap

### 0-30 days

- `security.txt`, accessibility statement and status page.
- Personas and usability plan.
- JSON-LD audit and citation export.
- Error report button and first quality report.
- Minimum help centre and FAQ.
- Data map and initial legal register.
- Dependency and service inventory.
- Access review.
- Initial ADR and documentation update.

### 30-90 days

- Facets and recovery of searches with no results.
- Saved searches and alerts.
- Identifier table and reconciliation with Wikidata/GND.
- Read-only public API and OpenAPI.
- Newsletter/digest with double opt-in.
- Incident runbook and restore drill.
- Mobile/offline: shelf and saved lists.
- Change management and “What's new”.
- Kit for partner libraries.
- Technology radar and exit plan.

### 90-180 days

- Entity and contributor model.
- Links to digital copies and author pages.
- Deterministic duplicate and tag suggestions (no generative AI).
- Interoperability with partner libraries.
- Trust & safety: reputation, incidents and logistics.
- App push and deep links.
- Service replacement drill.
- Sustainability and lifecycle review.
- Second usability and accessibility round.

---

## 7. Success metrics

- **Catalogue:** percentage of works with an ISBN, with an authority identifier and without duplicates.
- **Discovery:** rate of searches with no results, use of facets and search → request conversion.
- **Quality:** average resolution time for metadata reports.
- **UX:** success of key tasks and critical accessibility findings.
- **Operations:** verified backups, restore time, critical CVEs fixed.
- **Communication:** confirmed newsletter sign-ups, unsubscribes and Mastodon engagement.
- **Interoperability:** documented integrations and public API usage.
- **Help and mobile:** help centre usage, tasks resolved without support and offline usage.
- **Continuity:** unsupported dependencies, access reviews and completed drills.

---

## 8. Risks and mitigations

| Risk | Mitigation |
|---|---|
| Turning the project into a BMS | Explicit non-objectives and scope review |
| Migrations break data | Additive migrations, prior backup and tested rollback |
| Incorrect authority data | Human review and cited sources |
| Public API abused | Read-only, quotas, cache and no personal data |
| Opaque automation | Deterministic rules only, human review and catalogue data |
| Newsletter perceived as spam | Double opt-in, clear unsubscribe and moderate frequency |
| Unsustainable maintenance | Small changes, feature flags and documentation |
| Accessibility debt | axe in CI, manual review and public statement |

---

## 9. Governance and documentation

- **ADRs** in `docs/adr/` for architecture and data decisions.
- **Issues** with a problem, proposal and acceptance criteria template.
- **Release notes** with changes, migrations and rollback.
- **Attribution:** cite the *Handbuch IT in Bibliotheken* ([CC BY 4.0](https://creativecommons.org/licenses/by/4.0/deed.de)) when ideas or texts are reused.
- **Community review:** publish the roadmap and open comment periods before major changes.

---

## 10. Annexes

### A. Proposed endpoints

```text
GET  /api/catalog/facets
GET  /api/saved-searches
POST /api/saved-searches
DELETE /api/saved-searches/[id]
POST /api/metadata-reports
GET  /api/public/works
GET  /api/public/works/[id]
GET  /api/public/openapi.json
GET  /.well-known/security.txt
GET  /barrierefreiheit
GET  /status
GET  /hilfe
GET  /was-ist-neu
GET  /api/public/export?format=csv|json
```

### B. Planned files

```text
src/lib/repo/identifiers.ts
src/lib/repo/entities.ts
src/lib/repo/saved-searches.ts
src/lib/repo/metadata-reports.ts
src/lib/facets.ts
src/app/api/catalog/facets/route.ts
src/app/api/saved-searches/route.ts
src/app/api/metadata-reports/route.ts
src/app/api/public/works/route.ts
src/app/api/public/export/route.ts
src/app/barrierefreiheit/page.tsx
src/app/status/page.tsx
src/app/hilfe/page.tsx
src/app/was-ist-neu/page.tsx
public/.well-known/security.txt
docs/adr/
docs/incident-response.md
docs/threat-model.md
docs/data-retention.md
docs/data-map.md
docs/legal-register.md
docs/access-review.md
docs/security-training.md
docs/change-management.md
docs/partners.md
docs/technology-radar.md
docs/service-inventory.md
docs/exit-strategy.md
docs/operations-calendar.md
docs/api-publica.md
docs/personas.md
docs/comunicacion.md
scripts/calidad-catalogo.ts
```

### C. Definition of Done

Each package is considered done when:

- It has a tested, reversible migration.
- It has unit/integration tests and, if applicable, E2E.
- It respects accessibility and privacy.
- It is documented and has release notes.
- It passes `typecheck`, `lint`, tests, coverage and build.
- It has been deployed to staging or validated with the production build.

---

## 11. Source

This plan is inspired by the [Handbuch IT in Bibliotheken](https://it-in-bibliotheken.de/), especially chapters 2 (infrastructure), 3 (IT management), 4 (project), 5 (requirements analysis), 6 (privacy and security), 7 (data and metadata), 9 (discovery), 10 (digitisation), 12 (AI, with its generative part discarded), 13 (communication) and 14 (skills). The second review focused on chapters 2, 3, 4 and 14. The manual is published under CC BY 4.0.
