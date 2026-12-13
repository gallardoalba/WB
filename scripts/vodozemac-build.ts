/**
 * Compila la envoltura Rust de vodozemac y genera los paquetes WASM.
 *
 * El artefacto del navegador se genera en `pkg-web`; el de Node, que usan las
 * pruebas de interoperabilidad, en `pkg-node`. Los dos se derivan del mismo
 * `.wasm` y no se versionan. El build no usa un optimizador opcional y
 * normaliza las rutas de Cargo/workspace: así el hash depende de la toolchain
 * fijada en `rust-toolchain.toml`, la dependencia y el código, no del home.
 */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import os from "node:os";
import path from "node:path";

const crate = path.join(process.cwd(), "src", "lib", "vodozemac");
const target = "wasm32-unknown-unknown";
const wasm = path.join(crate, "target", target, "release", "vodozemac_wrapper.wasm");
const bindgen = process.env.WASM_BINDGEN ?? "wasm-bindgen";

function run(command: string, args: string[], env?: Record<string, string | undefined>): void {
  execFileSync(command, args, {
    cwd: crate,
    stdio: "inherit",
    env: env ? { ...process.env, ...env } : process.env,
  });
}

/**
 * Rutas fijas para que el hash no dependa del home ni del workspace.
 *
 * Sin esto, el WASM de CI y el local embeben rutas absolutas distintas (vistas
 * en el artefacto de producción) y `wasm.sha256` no se puede comprobar.
 */
const cargoHome = process.env.CARGO_HOME ?? path.join(os.homedir(), ".cargo");
const remap = [
  `--remap-path-prefix=${path.join(cargoHome, "registry")}=/cargo/registry`,
  `--remap-path-prefix=${process.cwd()}=/workspace`,
].join(" ");
const rustflags = process.env.RUSTFLAGS?.trim()
  ? `${process.env.RUSTFLAGS.trim()} ${remap}`
  : remap;

function version(command: string, args: string[]): string {
  return execFileSync(command, args, { cwd: crate, encoding: "utf8" }).trim();
}

const bindgenVersion = version(bindgen, ["--version"]);
if (!bindgenVersion.includes("0.2.130")) {
  throw new Error(`wasm-bindgen debe ser 0.2.130, no: ${bindgenVersion}`);
}

run("cargo", ["build", "--release", "--target", target], { RUSTFLAGS: rustflags });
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
const referencePath = path.join(crate, "reference.json");
const wasmReferencePath = path.join(crate, "wasm.sha256");
const reference = { wasm: digest, script: scriptDigest };
if (process.env.VODOZEMAC_UPDATE_REFERENCE === "1") {
  writeFileSync(referencePath, `${JSON.stringify(reference, null, 2)}\n`);
  writeFileSync(wasmReferencePath, `${digest}  vodozemac_wrapper_bg.wasm\n`);
} else {
  const current = JSON.parse(readFileSync(referencePath, "utf8")) as Partial<typeof reference>;
  if (current.wasm !== digest || current.script !== scriptDigest) {
    throw new Error(
      "src/lib/vodozemac/reference.json no coincide con el artefacto generado. " +
        "Ejecuta VODOZEMAC_UPDATE_REFERENCE=1 npm run vodozemac:build y versiona reference.json y wasm.sha256.",
    );
  }
}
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
