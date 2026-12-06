# Local restore drill

Script: `scripts/simulacro-restauracion.ts` · command: `npm run simulacro:restauracion`.

Reproduces the full path without Docker:

1. consistent copy of a database using the SQLite API;
2. restore into an empty directory and migrations from the current code;
3. `next start` startup against the restored database;
4. check of `/api/health`, `/api/version`, public catalogue, export and home page;
5. JSON report with the measured RTO and the result of each check.

## Requirements

- Production build: `npm run build`.
- A source database. `.data/wanderbibliothek.db` by default; a staging copy or an e2e database also works:
  ```bash
  npm run simulacro:restauracion -- --source /tmp/wb-e2e.db
  ```
- If `WANDERBIBLIOTHEK_BACKUP_KEY` is defined, the copy is encrypted and decryption is tested too.

## Result

- Report at `.data/reports/restauracion-<date>.json`.
- Non-zero exit code if the restore or any check fails.
- `--keep` keeps the temporary directory for inspection.
- RTO is the time from launching the server until `/api/health` responds.

## Production

For a restore with the real image and a production env-file there is `deploy/restore-drill.sh`, which also starts the container pinned by digest. This local script is the quick drill for development and CI.
