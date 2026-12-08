/**
 * Ejecuta el mismo contrato del ratchet contra vodozemac.
 *
 * Requiere `npm run vodozemac:build`; no forma parte de `npm test` por la
 * toolchain Rust. El job de CI `vodozemac` lo ejecuta.
 */
import { createRequire } from "node:module";

import { setVodozemac, type VodozemacModule } from "../src/lib/vodozemac-runtime.ts";
import { vodozemacBackend } from "../src/lib/e2e-vodozemac.ts";
import { runRatchetContract } from "../tests/ratchet-contract.ts";

const require = createRequire(import.meta.url);
const wrapper = require("../src/lib/vodozemac/pkg-node/vodozemac_wrapper.js") as VodozemacModule;

setVodozemac(wrapper);

runRatchetContract(vodozemacBackend)
  .then((checks) => console.log(`ok - contrato vodozemac (${checks} comprobaciones)`))
  .catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  });
