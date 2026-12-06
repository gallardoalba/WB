# Usability plan

## Goal
Test the key tasks with real people and turn findings into actionable issues.

## Personas
See `docs/personas.md`. Each round must include at least one person with little technological familiarity and one who uses a screen reader or keyboard.

## Tasks
1. Publish a book with ISBN and cover.
2. Search for a title and filter by city and language.
3. Request a copy and agree on the handover.
4. Cancel a request.
5. Save a search and understand the notice.
6. Report an error on a record.
7. Report an error on a record.

## Method
- 5 people per round, think-aloud.
- 30-45 minute sessions in a quiet environment.
- Record success, time, errors and verbatim quotes.
- Consent and anonymisation.

## Output
- Issues with severity (`blocking`, `serious`, `improvement`) and evidence.
- Summary in `docs/usabilidad.md` with date and version.
- Accessibility review with axe and keyboard in every round.

## DIN SPEC 66336 checklist
Review the 13 points of the Servicestandard: understand needs, problem and goals, responsibility, test and adapt, reuse, accessibility, open standards, privacy, security, open source, availability, measurement and legal framework.

## Status

- Kit and issue template prepared.
- Initial heuristic review (2026-12-05): the key tasks for catalogue, facets, no results, help, newsletter and metadata reporting were reviewed.
- Automated audit: axe passes on the service pages and on the catalogue with no results; the full Chromium suite passes.
- **Pending:** the round with 5 real people requires scheduling and participants; it is not replaced by automated tests.
