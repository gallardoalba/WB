/**
 * Contrato del backend libolm.
 *
 * El mismo contrato se ejecuta contra vodozemac en `scripts/vodozemac-contract.ts`
 * porque ese artefacto necesita Rust/WASM y no debe bloquear `npm test`.
 */
import "./olm-setup.ts";

import { test } from "node:test";

import { libolmBackend } from "../src/lib/e2e-libolm.ts";
import { runRatchetContract } from "../scripts/ratchet-contract.ts";

test("el backend libolm cumple el contrato del ratchet", async () => {
  const checks = await runRatchetContract(libolmBackend);
  if (checks < 15) throw new Error(`El contrato ejecutó solo ${checks} comprobaciones`);
});
