# Backup and restore runbook

1. Check the latest copy and its date.
2. Download and verify the encrypted copy.
3. Restore it in an isolated environment.
4. Run `PRAGMA quick_check` and check `/api/health`.
5. Test login, catalogue and a read-only operation.
6. Document duration, incidents and version.
7. Repeat at least every 90 days and keep the record.
8. For the quick drill in development or staging: `npm run build && npm run simulacro:restauracion -- --source <database-or-copy>`.
