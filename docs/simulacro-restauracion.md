# Simulacro local de restauración

Script: `scripts/simulacro-restauracion.ts` · comando: `npm run simulacro:restauracion`.

Reproduce el recorrido completo sin Docker:

1. copia consistente de una base con la API de SQLite;
2. restauración en un directorio vacío y migraciones del código actual;
3. arranque de `next start` contra la base restaurada;
4. comprobación de `/api/health`, `/api/version`, catálogo público, exportación y portada;
5. informe JSON con el RTO medido y el resultado de cada comprobación.

## Requisitos

- Build de producción: `npm run build`.
- Una base de origen. Por defecto `.data/wanderbibliothek.db`; también vale una copia de staging o una base e2e:
  ```bash
  npm run simulacro:restauracion -- --source /tmp/wb-e2e.db
  ```
- Si `WANDERBIBLIOTHEK_BACKUP_KEY` está definida, la copia se cifra y se prueba también el descifrado.

## Resultado

- Informe en `.data/reports/restauracion-<fecha>.json`.
- Código de salida distinto de cero si falla la restauración o alguna comprobación.
- `--keep` conserva el directorio temporal para inspeccionarlo.
- El RTO es el tiempo desde que se lanza el servidor hasta que responde `/api/health`.

## Producción

Para una restauración con la imagen real y un env-file de producción existe `deploy/restore-drill.sh`, que además arranca el contenedor fijado por digest. Este script local es el ensayo rápido en desarrollo y CI.
