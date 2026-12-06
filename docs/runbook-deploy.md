# Deployment runbook

1. `npm run check` locally.
2. Review `git status` and make sure there are no secrets.
3. Publish the signed release and wait for CI.
4. Run `./deploy-production.sh <version>`.
5. Check `/api/health` and `/api/version`.
6. Review `/status` and the service logs.
7. If it fails: `./deploy-production.sh --rollback`, restore the backup if needed and communicate.
