/**
 * Compila la envoltura Rust de vodozemac y genera los paquetes WASM.
 *
 * El artefacto del navegador se genera en `pkg-web`; el de Node, que usan las
 * pruebas de interoperabilidad, en `pkg-node`. Los dos se derivan del mismo
 * `.wasm` y no se versionan.
 */
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import path from "node:path";

const crate = path.join(process.cwd(), "src", "lib", "vodozemac");
const target = "wasm32-unknown-unknown";
const wasm = path.join(crate, "target", target, "release", "vodozemac_wrapper.wasm");
const bindgen = process.env.WASM_BINDGEN ?? "wasm-bindgen";

function run(command: string, args: string[]): void {
  execFileSync(command, args, { cwd: crate, stdio: "inherit" });
}

function has(command: string): boolean {
  return spawnSync(command, ["--version"], { stdio: "ignore" }).status === 0;
}

run("cargo", ["build", "--release", "--target", target]);
if (!existsSync(wasm)) throw new Error(`No se generó ${wasm}`);

for (const [targetName, directory] of [
  ["web", "pkg-web"],
  ["nodejs", "pkg-node"],
] as const) {
  run(bindgen, ["--target", targetName, "--out-dir", directory, wasm]);
}

const output = path.join(crate, "pkg-web", "vodozemac_wrapper_bg.wasm");
if (has("wasm-opt")) {
  const optimized = path.join(crate, "pkg-web", "vodozemac_wrapper_bg.opt.wasm");
  run("wasm-opt", ["-Oz", "-o", optimized, output]);
  renameSync(optimized, output);
} else {
  console.warn("wasm-opt no está instalado; el WASM se publica sin optimizar.");
}

const digest = createHash("sha256").update(readFileSync(output)).digest("hex");
writeFileSync(
  path.join(crate, "pkg-web", "integrity.json"),
  `${JSON.stringify({ files: { "vodozemac_wrapper_bg.wasm": { sha256: digest } } }, null, 2)}\n`,
);
console.log(`vodozemac wrapper: ${digest}`);
