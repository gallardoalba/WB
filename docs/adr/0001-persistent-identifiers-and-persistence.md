# ADR 0001: Persistent identifiers and persistence

## Context
The catalogue uses ISBN and free text for authorship. To interoperate with Wikidata/GND/ORCID and to cite better, stable identifiers are needed.

## Decision
- Add `book_identifiers`, `entities` and `book_contributors`.
- Keep SQLite and additive migrations.
- Do not adopt MARC/PICA or a BMS.

## Consequences
- Better quality and external links.
- Migration and human review of data.
- Compatibility with the current catalogue.
