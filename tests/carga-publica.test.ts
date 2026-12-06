import assert from "node:assert/strict";
import { test } from "node:test";

import { parseArgs, percentile, summarize, thresholdFailure } from "../scripts/carga-publica.ts";

test("los percentiles usan rango más cercano y toleran listas vacías", () => {
  assert.equal(percentile([], 95), 0);
  assert.equal(percentile([10, 20, 30, 40], 50), 20);
  assert.equal(percentile([10, 20, 30, 40], 95), 40);
  assert.equal(percentile([10, 20, 30, 40], 100), 40);
});

test("el resumen calcula errores, RPS y latencias", () => {
  const summary = summarize(
    [
      { path: "/", ms: 10, status: 200, ok: true, rateLimited: false },
      { path: "/", ms: 30, status: 200, ok: true, rateLimited: false },
      { path: "/", ms: 40, status: 429, ok: false, rateLimited: true },
      { path: "/", ms: 50, status: 500, ok: false, rateLimited: false },
    ],
    1_000,
  );
  assert.equal(summary.total, 4);
  assert.equal(summary.ok, 2);
  assert.equal(summary.rateLimited, 1);
  assert.equal(summary.errors, 1);
  assert.equal(summary.errorRate, 1 / 4);
  assert.equal(summary.rateLimitedRate, 1 / 4);
  assert.equal(summary.requestsPerSecond, 4);
  assert.equal(summary.p50Ms, 30);
  assert.equal(summary.p95Ms, 50);
  assert.equal(summary.maxMs, 50);
});

test("el veredicto falla por errores, p95 o exceso de 429", () => {
  const options = parseArgs([]);
  const base = {
    total: 10,
    ok: 10,
    rateLimited: 0,
    errors: 0,
    errorRate: 0,
    rateLimitedRate: 0,
    requestsPerSecond: 1,
    p50Ms: 1,
    p95Ms: 1,
    p99Ms: 1,
    maxMs: 1,
  };
  assert.equal(thresholdFailure(base, options), null);
  assert.match(thresholdFailure({ ...base, errors: 1, errorRate: 0.1 }, options) ?? "", /error/);
  assert.match(thresholdFailure({ ...base, p95Ms: 99_000 }, options) ?? "", /p95/);
  assert.match(
    thresholdFailure(
      { ...base, rateLimited: 1, rateLimitedRate: 0.1 },
      { ...options, maxRateLimitedRate: 0 },
    ) ?? "",
    /429/,
  );
});
