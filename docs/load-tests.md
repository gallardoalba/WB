# Read load tests

Script: `scripts/carga-publica.ts` · command: `npm run carga:publica`.

It only queries public and health routes. It does not create accounts, publish copies or write to the database.

## Usage

```bash
# Against a local instance already running on :3100
npm run carga:publica -- --base-url http://localhost:3100

# Staging, 30 s, 16 workers and a stricter p95 threshold
npm run carga:publica -- \
  --base-url https://staging.example.org \
  --duration 30 \
  --concurrency 16 \
  --max-p95 1000 \
  --max-error-rate 0.005

# Limit to a specific path
npm run carga:publica -- --base-url http://localhost:3100 --path '/api/public/works?limit=50'
```

Default paths: `/api/health`, `/api/public/works?limit=50`, `/api/public/export?format=json&limit=100` and `/`.

## Thresholds

- `p95 <= 1500 ms` and `error <= 1 %` by default.
- **429** responses are counted separately: they are not server errors, but they indicate that the per-IP quota is active. `--max-rate-limited` sets an optional maximum.
- `--max-p95`, `--max-error-rate`, `--max-rate-limited`, `--timeout`, `--duration` and `--concurrency` are configurable.
- The process exits with a non-zero code if a threshold is exceeded or warmup fails (a 429 during warmup is tolerated).

## Before running it

- Use staging, a local copy or a test instance. Do not run it against production without coordinating.
- Check that the test catalogue has a volume similar to the real one.
- To measure export with large catalogues, increase `--duration` and use `--path` with the real limit you want to validate.
- The test does not replace `/api/metrics` or a log review.
