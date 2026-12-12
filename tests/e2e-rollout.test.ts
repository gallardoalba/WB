/**
 * Cohortes estables y fallo cerrado del flag de C2.5.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import {
  canMigrateToVodozemac,
  canaryPercent,
  rolloutBucket,
  rolloutDecision,
  rolloutMode,
} from "../src/lib/e2e-rollout.ts";

test("un flag inválido o ausente deja la migración apagada", () => {
  assert.equal(rolloutMode({}), "off");
  assert.equal(rolloutMode({ NEXT_PUBLIC_E2E_VODOZEMAC_ROLLOUT: "sí" }), "off");
  assert.equal(canMigrateToVodozemac("usr_ana", {}), false);
  assert.equal(
    canMigrateToVodozemac("usr_ana", { NEXT_PUBLIC_E2E_VODOZEMAC_ROLLOUT: "all" }),
    true,
  );
});

test("el bucket es estable y el canario respeta el porcentaje", () => {
  const bucket = rolloutBucket("usr_ana");
  assert.equal(rolloutBucket("usr_ana"), bucket);
  assert.ok(bucket >= 0 && bucket < 100);

  const zero = rolloutDecision("usr_ana", {
    NEXT_PUBLIC_E2E_VODOZEMAC_ROLLOUT: "canary",
    NEXT_PUBLIC_E2E_VODOZEMAC_CANARY: "0",
  });
  const hundred = rolloutDecision("usr_ana", {
    NEXT_PUBLIC_E2E_VODOZEMAC_ROLLOUT: "canary",
    NEXT_PUBLIC_E2E_VODOZEMAC_CANARY: "100",
  });
  assert.equal(zero.enabled, false);
  assert.equal(hundred.enabled, true);
  assert.equal(hundred.bucket, bucket);
});

test("el porcentaje se acota y los valores raros no abren el canario", () => {
  assert.equal(canaryPercent({ NEXT_PUBLIC_E2E_VODOZEMAC_CANARY: "-3" }), 0);
  assert.equal(canaryPercent({ NEXT_PUBLIC_E2E_VODOZEMAC_CANARY: "250" }), 100);
  assert.equal(canaryPercent({ NEXT_PUBLIC_E2E_VODOZEMAC_CANARY: "no" }), 0);
});

test("sin entorno inyectado se lee process.env (y se apaga al quitarlo)", () => {
  const previousRollout = process.env.NEXT_PUBLIC_E2E_VODOZEMAC_ROLLOUT;
  const previousCanary = process.env.NEXT_PUBLIC_E2E_VODOZEMAC_CANARY;
  try {
    process.env.NEXT_PUBLIC_E2E_VODOZEMAC_ROLLOUT = "all";
    process.env.NEXT_PUBLIC_E2E_VODOZEMAC_CANARY = "100";
    assert.equal(rolloutMode(), "all");
    assert.equal(canaryPercent(), 100);
    assert.equal(canMigrateToVodozemac("usr_ana"), true);

    delete process.env.NEXT_PUBLIC_E2E_VODOZEMAC_ROLLOUT;
    delete process.env.NEXT_PUBLIC_E2E_VODOZEMAC_CANARY;
    assert.equal(rolloutMode(), "off");
    assert.equal(canMigrateToVodozemac("usr_ana"), false);
  } finally {
    if (previousRollout === undefined) delete process.env.NEXT_PUBLIC_E2E_VODOZEMAC_ROLLOUT;
    else process.env.NEXT_PUBLIC_E2E_VODOZEMAC_ROLLOUT = previousRollout;
    if (previousCanary === undefined) delete process.env.NEXT_PUBLIC_E2E_VODOZEMAC_CANARY;
    else process.env.NEXT_PUBLIC_E2E_VODOZEMAC_CANARY = previousCanary;
  }
});
