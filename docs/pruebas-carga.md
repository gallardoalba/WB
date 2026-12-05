# Pruebas de carga de lectura

Script: `scripts/carga-publica.ts` · comando: `npm run carga:publica`.

Solo consulta rutas públicas y de salud. No crea cuentas, no publica ejemplares y no escribe en la base.

## Uso

```bash
# Contra una instancia local ya arrancada en :3100
npm run carga:publica -- --base-url http://localhost:3100

# Staging, 30 s, 16 workers y umbral de p95 más estricto
npm run carga:publica -- \
  --base-url https://staging.example.org \
  --duration 30 \
  --concurrency 16 \
  --max-p95 1000 \
  --max-error-rate 0.005

# Limitar a una ruta concreta
npm run carga:publica -- --base-url http://localhost:3100 --path '/api/public/works?limit=50'
```

Rutas por defecto: `/api/health`, `/api/public/works?limit=50`, `/api/public/export?format=json&limit=100` y `/`.

## Umbrales

- `p95 <= 1500 ms` y `error <= 1 %` por defecto.
- Las respuestas **429** se cuentan aparte: no son errores del servidor, pero indican que la cuota por IP está actuando. `--max-rate-limited` permite fijar un máximo.
- `--max-p95`, `--max-error-rate`, `--max-rate-limited`, `--timeout`, `--duration` y `--concurrency` son configurables.
- El proceso termina con código distinto de cero si se supera un umbral o falla el warmup (un 429 en warmup se tolera).

## Antes de ejecutarla

- Usa staging, una copia local o una instancia de pruebas. No la lances contra producción sin coordinarlo.
- Comprueba que el catálogo de pruebas tiene un volumen parecido al real.
- Para medir la exportación con catálogos grandes, sube `--duration` y usa `--path` con el límite real que quieras validar.
- La prueba no sustituye a las métricas de `/api/metrics` ni a una revisión de logs.
