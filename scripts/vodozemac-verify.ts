/**
 * Comprueba que el WASM generado coincide con el hash de referencia versionado.
 *
 * No sustituye a la verificación en el cargador del navegador (C2), pero impide
 * que una toolchain, una dependencia o un cambio de build alteren el artefacto
 * sin que alguien actualice `wasm.sha256` de forma deliberada.
 */
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import path from "node:path";

const crate = path.join(process.cwd(), "src", "lib", "vodozemac");
const wasm = path.join(crate, "pkg-web", "vodozemac_wrapper_bg.wasm");
const expectedFile = path.join(crate, "wasm.sha256");

const [expected] = readFileSync(expectedFile, "utf8").trim().split(/\s+/);
const actual = createHash("sha256").update(readFileSync(wasm)).digest("hex");
if (expected !== actual) {
  throw new Error(
    `El WASM no coincide con wasm.sha256: esperado ${expected}, generado ${actual}. ` +
      "Si el cambio es intencionado, actualiza src/lib/vodozemac/wasm.sha256.",
  );
}
console.log(`ok - WASM ${actual}`);
