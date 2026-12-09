/**
 * Compila la envoltura Rust de vodozemac y genera los paquetes WASM.
 *
 * El artefacto del navegador se genera en `pkg-web`; el de Node, que usan las
 * pruebas de interoperabilidad, en `pkg-node`. Los dos se derivan del mismo
 * `.wasm` y no se versionan. El build no usa un optimizador opcional: así el
 * hash depende solo de la toolchain fijada en `rust-toolchain.toml`, la
 * dependencia y el código.
 */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import path from "node:path";

const crate = path.join(process.cwd(), "src", "lib", "vodozemac");
const target = "wasm32-unknown-unknown";
const wasm = path.join(crate, "target", target, "release", "vodozemac_wrapper.wasm");
const bindgen = process.env.WASM_BINDGEN ?? "wasm-bindgen";

function run(command: string, args: string[]): void {
  execFileSync(command, args, { cwd: crate, stdio: "inherit" });
}

function version(command: string, args: string[]): string {
  return execFileSync(command, args, { cwd: crate, encoding: "utf8" }).trim();
}

const bindgenVersion = version(bindgen, ["--version"]);
if (!bindgenVersion.includes("0.2.130")) {
  throw new Error(`wasm-bindgen debe ser 0.2.130, no: ${bindgenVersion}`);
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
const scriptOutput = path.join(crate, "pkg-web", "vodozemac_wrapper.js");
const digest = createHash("sha256").update(readFileSync(output)).digest("hex");
const scriptDigest = createHash("sha256").update(readFileSync(scriptOutput)).digest("hex");
writeFileSync(
  path.join(crate, "pkg-web", "integrity.json"),
  `${JSON.stringify(
    {
      files: {
        "vodozemac_wrapper_bg.wasm": { sha256: digest },
        "vodozemac_wrapper.js": { sha256: scriptDigest },
      },
    },
    null,
    2,
  )}\n`,
);
writeFileSync(
  path.join(crate, "pkg-web", "build-manifest.json"),
  `${JSON.stringify(
    {
      artifact: "vodozemac_wrapper_bg.wasm",
      sha256: digest,
      script: "vodozemac_wrapper.js",
      scriptSha256: scriptDigest,
      target,
      rustc: version("rustc", ["--version"]),
      cargo: version("cargo", ["--version"]),
      wasmBindgen: bindgenVersion,
      optimized: false,
    },
    null,
    2,
  )}\n`,
);
console.log(`vodozemac wrapper: ${digest}`);
