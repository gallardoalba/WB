/**
 * Semántica de confianza de C2.2: capacidades persistentes y número de
 * seguridad basado solo en identidades.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { RatchetError } from "../src/lib/e2e-ratchet.ts";
import { recordPeerCapabilities, type DeviceStateV2 } from "../src/lib/e2e-migration.ts";
import { v2SafetyNumber, type DeviceFingerprint } from "../src/lib/e2e-v2-safety.ts";

test("una capacidad ya observada no se puede ocultar", () => {
  const state: Pick<DeviceStateV2, "peerCapabilities"> = { peerCapabilities: {} };
  recordPeerCapabilities(state, "ana:phone", {
    protocols: [2, 3],
    snapshotId: "snap-1",
    checkedAt: "2026-12-08T10:00:00.000Z",
  });
  assert.deepEqual(state.peerCapabilities?.["ana:phone"]?.protocols, [2, 3]);

  recordPeerCapabilities(state, "ana:phone", {
    protocols: [2, 3, 4],
    snapshotId: "snap-2",
    checkedAt: "2026-12-08T11:00:00.000Z",
  });
  assert.deepEqual(state.peerCapabilities?.["ana:phone"]?.protocols, [2, 3, 4]);

  assert.throws(
    () =>
      recordPeerCapabilities(state, "ana:phone", {
        protocols: [2],
        snapshotId: "snap-3",
        checkedAt: "2026-12-08T12:00:00.000Z",
      }),
    (error: unknown) => error instanceof RatchetError && error.kind === "invalid-input",
  );
});

test("el número de seguridad no cambia si se conservan las identidades", async () => {
  const me: DeviceFingerprint[] = [
    { deviceId: "this-device", identityKey: "A".repeat(43), signingKey: "B".repeat(43) },
  ];
  const peer: DeviceFingerprint[] = [
    { deviceId: "peer-device", identityKey: "C".repeat(43), signingKey: "D".repeat(43) },
  ];
  const before = await v2SafetyNumber(me, peer, { me: "u1", peer: "u2" });
  const afterMigration = await v2SafetyNumber(me, peer, { me: "u1", peer: "u2" });
  assert.equal(afterMigration, before);

  const changed = await v2SafetyNumber(
    me,
    [{ ...peer[0]!, identityKey: "E".repeat(43) }],
    { me: "u1", peer: "u2" },
  );
  assert.notEqual(changed, before);
});
