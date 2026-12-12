/**
 * Máquina de recuperación y operaciones pendientes de C2.3.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import {
  markOperationConfirmed,
  markOperationFailed,
  markOperationSent,
  newPendingOperation,
  reconcilePendingOperation,
  newRecoveryState,
  retryRecovery,
  runRecovery,
  type RecoveryDependencies,
} from "../src/lib/e2e-recovery.ts";
import type { RecoveryState } from "../src/lib/e2e-migration.ts";

function deps(overrides: Partial<RecoveryDependencies> = {}): {
  deps: RecoveryDependencies;
  persisted: RecoveryState[];
  calls: string[];
} {
  const persisted: RecoveryState[] = [];
  const calls: string[] = [];
  const value: RecoveryDependencies = {
    async createIdentity() {
      calls.push("create");
      return { newDeviceId: "device-new" };
    },
    async publish() {
      calls.push("publish");
    },
    async revoke() {
      calls.push("revoke");
    },
    async persist(state) {
      persisted.push(state);
    },
    ...overrides,
  };
  return { deps: value, persisted, calls };
}

test("la recuperación publica antes de revocar y termina", async () => {
  const runtime = deps();
  const final = await runRecovery(newRecoveryState("device-old"), runtime.deps);
  assert.equal(final.state, "completed");
  assert.equal(final.newDeviceId, "device-new");
  assert.deepEqual(runtime.calls, ["create", "publish", "revoke"]);
  assert.deepEqual(
    runtime.persisted.map((state) => state.state),
    ["identity-generated", "published", "revoking-old", "completed"],
  );
});

test("si falla la publicación no se revoca y se puede reintentar", async () => {
  let fail = true;
  const runtime = deps({
    async publish() {
      runtime.calls.push("publish");
      if (fail) throw new Error("red");
    },
  });
  const blocked = await runRecovery(newRecoveryState("device-old"), runtime.deps);
  assert.equal(blocked.state, "identity-generated");
  assert.equal(blocked.lastError, "red");
  assert.deepEqual(runtime.calls, ["create", "publish"]);

  fail = false;
  const final = await runRecovery(blocked, runtime.deps);
  assert.equal(final.state, "completed");
  assert.deepEqual(runtime.calls, ["create", "publish", "publish", "revoke"]);
});

test("si falla la revocación queda revoking-old y no republica", async () => {
  let fail = true;
  const runtime = deps({
    async revoke() {
      runtime.calls.push("revoke");
      if (fail) throw new Error("revoke");
    },
  });
  const pending = await runRecovery(newRecoveryState("device-old"), runtime.deps);
  assert.equal(pending.state, "revoking-old");
  assert.equal(pending.lastError, "revoke");
  fail = false;
  const final = await runRecovery(pending, runtime.deps);
  assert.equal(final.state, "completed");
  assert.deepEqual(runtime.calls, ["create", "publish", "revoke", "revoke"]);
});

test("un fallo al crear la identidad bloquea y retry vuelve a pending", async () => {
  const runtime = deps({
    async createIdentity() {
      throw new Error("sin identidad");
    },
  });
  const blocked = await runRecovery(newRecoveryState("device-old"), runtime.deps);
  assert.equal(blocked.state, "blocked");
  const retried = retryRecovery(blocked);
  assert.equal(retried.state, "pending");
  assert.equal(retried.lastError, undefined);
});

test("las operaciones pendientes llevan idempotencia y estados", () => {
  const operation = newPendingOperation({
    kind: "publish-device",
    payload: "device",
    idempotencyKey: "op-1",
    createdAt: "2026-12-08T00:00:00.000Z",
    id: "id-1",
  });
  const sent = markOperationSent(operation);
  const failed = markOperationFailed(sent, "red");
  const confirmed = markOperationConfirmed(failed);
  assert.equal(sent.status, "sent");
  assert.equal(sent.attempts, 1);
  assert.equal(failed.status, "failed");
  assert.equal(failed.attempts, 2);
  assert.equal(confirmed.status, "confirmed");
  assert.equal(confirmed.idempotencyKey, "op-1");

  assert.equal(reconcilePendingOperation(operation, "unknown").status, "pending");
  assert.equal(reconcilePendingOperation(operation, "absent").status, "pending");
  assert.equal(reconcilePendingOperation(operation, "applied").status, "confirmed");
});
