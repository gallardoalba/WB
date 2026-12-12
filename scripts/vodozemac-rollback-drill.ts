/**
 * Drill de rollback: apaga la cohorte y comprueba que no se ofrece migración.
 * La compatibilidad de estado se cubre en `tests/e2e-v2-idb.test.ts`.
 */
import assert from "node:assert/strict";

import { canMigrateToVodozemac, rolloutMode } from "../src/lib/e2e-rollout.ts";

assert.equal(rolloutMode({ NEXT_PUBLIC_E2E_VODOZEMAC_ROLLOUT: "off" }), "off");
assert.equal(canMigrateToVodozemac("usr_ana", { NEXT_PUBLIC_E2E_VODOZEMAC_ROLLOUT: "off" }), false);
assert.equal(canMigrateToVodozemac("usr_ana", { NEXT_PUBLIC_E2E_VODOZEMAC_ROLLOUT: "all" }), true);
assert.equal(
  canMigrateToVodozemac("usr_ana", {
    NEXT_PUBLIC_E2E_VODOZEMAC_ROLLOUT: "canary",
    NEXT_PUBLIC_E2E_VODOZEMAC_CANARY: "0",
  }),
  false,
);
console.log("ok - drill de rollback: flag apagado, cohorte cerrada");
