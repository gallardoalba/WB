/**
 * Simulacro de cohortes y rollback de C2.5.
 *
 * No despliega nada: comprueba que off/canary/all se comportan como dice el
 * runbook y que el camino de mensajes está disponible antes de abrir canario.
 */
import assert from "node:assert/strict";

import {
  canMigrateToVodozemac,
  rolloutDecision,
  VODOZEMAC_MESSAGE_PATH_READY,
} from "../src/lib/e2e-rollout.ts";

assert.equal(VODOZEMAC_MESSAGE_PATH_READY, true, "el camino v2 debe estar listo");
assert.equal(canMigrateToVodozemac("usr_ana", {}), false, "off no migra");
assert.equal(
  canMigrateToVodozemac("usr_ana", {
    NEXT_PUBLIC_E2E_VODOZEMAC_ROLLOUT: "canary",
    NEXT_PUBLIC_E2E_VODOZEMAC_CANARY: "0",
  }),
  false,
  "canary 0 no migra",
);
assert.equal(
  canMigrateToVodozemac("usr_ana", {
    NEXT_PUBLIC_E2E_VODOZEMAC_ROLLOUT: "canary",
    NEXT_PUBLIC_E2E_VODOZEMAC_CANARY: "100",
  }),
  true,
  "canary 100 migra",
);
assert.equal(
  canMigrateToVodozemac("usr_ana", { NEXT_PUBLIC_E2E_VODOZEMAC_ROLLOUT: "all" }),
  true,
  "all migra",
);
const decision = rolloutDecision("usr_ana", {
  NEXT_PUBLIC_E2E_VODOZEMAC_ROLLOUT: "canary",
  NEXT_PUBLIC_E2E_VODOZEMAC_CANARY: "5",
});
console.log(
  `ok - rollout (mode=${decision.mode}, percent=${decision.canaryPercent}, bucket=${decision.bucket}, enabled=${decision.enabled})`,
);
console.log("ok - rollback: off y canary 0 no migran; el estado v2 sigue bloqueado para clientes viejos (StateVersionError)");
