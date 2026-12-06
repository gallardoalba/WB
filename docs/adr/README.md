# Architecture decisions (ADR)

Short record of decisions that are not obvious from the code and should not be
changed without analysing the consequences. They are a summary of the decision
with links to the implementation and tests; they do not replace
`DOCUMENTATION.md`.

- [ADR-0001: SQLite on a single instance](0001-sqlite-single-instance.md)
- [ADR-0002: E2E v2 and its threat model](0002-e2e-v2.md)
- [ADR-0003: Step-versioned migrations](0003-migrations.md)
- [ADR-0004: Second factor on sensitive operations](0004-2fa-sensitive-operations.md)

A new decision is added as `NNNN-title.md` with status, context, decision and
consequences. If it replaces another, both are linked.
