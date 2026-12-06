# Security drills

## Quarterly
- Backup restore.
- Access and 2FA review.
- `security.txt` check.
- Dependency and CVE review.

## Yearly
- Replacement of a non-critical service.
- Incident communication exercise.
- Threat model review.
- Retention and contract review.

Record date, participants, result and actions.

## Evidence status

| Procedure | Status |
| --- | --- |
| Backup restore | Run on 2026-12-05 with schema v84 using `npm run simulacro:restauracion`; RTO 628 ms (589 ms startup + 34 ms copy/restore), 5/5 checks |
| Access and 2FA review | Pending the next quarterly review |
| `security.txt` | Checked in CI; review expiry every quarter |
| Dependencies and CVEs | Automated review; quarterly report pending |
| Incident simulation | Pending |
| Secret rotation | Script available (`npm run rotate:secrets`); real execution pending |
| Revocation of administrative access | Pending the next review |
| Version rollback | Documented procedure; drill pending |
| Replacement of a non-critical service | Pending |

## Log

- **2026-12-05 — Local drill with v84.** `npm run simulacro:restauracion -- --source /tmp/opencode/e2e-audit7/wb.db`: consistent copy, restore into an empty directory, v84 migration, `next start` startup, `/api/health` in 589 ms and the full drill in 628 ms, with 5/5 checks (health, version, catalogue, export and home page). Report at `.data/reports/restauracion-2026-12-05T16-42-36-941Z.json`.
- **2026-12-05 — Real restore (local).** Encrypted 2.1 MB copy generated with `db:backup`; restored with `db:restore-drill` into a clean directory. Result: integrity `ok`, 66 tables, schema v81 (historical; the current database is at v84), 1 test book, restore accepted by the current code. Non-impacting warning: the test database had no covers directory.
