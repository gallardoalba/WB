import assert from "node:assert/strict";
import { test } from "node:test";

import { percentile, summarize } from "../scripts/carga-publica.ts";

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
