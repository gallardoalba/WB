# Runbook de despliegue

1. `npm run check` en local.
2. Revisar `git status` y que no haya secretos.
3. Publicar release firmada y esperar a CI.
4. Ejecutar `./deploy-production.sh <versión>`.
5. Comprobar `/api/health` y `/api/version`.
6. Revisar `/status` y los logs del servicio.
7. Si falla: `./deploy-production.sh --rollback`, restaurar backup si hace falta y comunicar.
