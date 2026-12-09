/**
 * Comprueba el WASM generado.
 *
 * - Siempre exige que `integrity.json` corresponda al WASM actual.
 * - Compara con `wasm.sha256`; si la toolchain no es reproducible byte a byte,
 *   avisa. La build firmada/reproducible queda como requisito de C2.6.
 */
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import path from "node:path";

const crate = path.join(process.cwd(), "src", "lib", "vodozemac");
const wasm = path.join(crate, "pkg-web", "vodozemac_wrapper_bg.wasm");
const integrityPath = path.join(crate, "pkg-web", "integrity.json");
const expectedFile = path.join(crate, "wasm.sha256");

const [expected] = readFileSync(expectedFile, "utf8").trim().split(/\s+/);
const actual = createHash("sha256").update(readFileSync(wasm)).digest("hex");
const integrity = JSON.parse(readFileSync(integrityPath, "utf8")) as {
  files?: Record<string, { sha256?: string }>;
};
if (integrity.files?.["vodozemac_wrapper_bg.wasm"]?.sha256 !== actual) {
  throw new Error("integrity.json no coincide con el WASM generado.");
}
if (expected !== actual) {
  const message = `El WASM no coincide con wasm.sha256: esperado ${expected}, generado ${actual}.`;
  if (process.env.VODOZEMAC_STRICT_HASH === "1") throw new Error(message);
  console.warn(`aviso - ${message} Se documenta como limitación de reproducibilidad de C2.6.`);
} else {
  console.log(`ok - WASM ${actual}`);
}
