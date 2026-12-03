import assert from "node:assert/strict";
import { test } from "node:test";

import { SCHEMA_VERSION } from "../src/lib/db/schema.ts";
import { healthSnapshot } from "../src/lib/health.ts";

test("una base al día responde ok con la versión y el estado del proxy", () => {
  const snapshot = healthSnapshot({
    databaseOk: true,
    schemaVersion: SCHEMA_VERSION,
    trustedProxy: true,
  });
  assert.equal(snapshot.status, 200);
  assert.equal(snapshot.body.status, "ok");
  assert.equal(snapshot.body.database, "ok");
  assert.equal(snapshot.body.schema, "ok");
  assert.equal(snapshot.body.schemaVersion, SCHEMA_VERSION);
  assert.equal(snapshot.body.proxy, "trusted");
});

test("una base más nueva que el código no puede responder sano", () => {
  const snapshot = healthSnapshot({
    databaseOk: true,
    schemaVersion: SCHEMA_VERSION + 1,
    trustedProxy: false,
  });
  assert.equal(snapshot.status, 503);
  assert.equal(snapshot.body.status, "error");
  assert.equal(snapshot.body.schema, "newer");
  assert.equal(snapshot.body.schemaVersion, SCHEMA_VERSION + 1);
});

test("sin base disponible el estado no es ok", () => {
  const snapshot = healthSnapshot({
    databaseOk: false,
    schemaVersion: SCHEMA_VERSION,
    trustedProxy: false,
  });
  assert.equal(snapshot.body.database, "unknown");
});
