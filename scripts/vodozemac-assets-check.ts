/**
 * Comprueba que un build con el rollout de vodozemac activado lleva los assets.
 *
 * `predev`/`prebuild` la ejecutan. Con el rollout en `off` no hace nada: el
 * proyecto normal no necesita Rust. Si se activa, exige que `public/vodozemac`
 * exista y que su `integrity.json` corresponda a los ficheros servidos; así un
 * despliegue no publica un cliente que luego falla al cargar el WASM.
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

const mode = (process.env.NEXT_PUBLIC_E2E_VODOZEMAC_ROLLOUT ?? "off").trim().toLowerCase();
if (mode !== "canary" && mode !== "all") {
  process.exit(0);
}

const root = path.join(process.cwd(), "public", "vodozemac");
const wasm = path.join(root, "vodozemac_wrapper_bg.wasm");
const script = path.join(root, "vodozemac_wrapper.js");
const manifestPath = path.join(root, "integrity.json");
if (!existsSync(wasm) || !existsSync(script) || !existsSync(manifestPath)) {
  throw new Error(
    "El rollout de vodozemac está activado pero faltan assets en public/vodozemac. " +
      "Ejecuta `npm run vodozemac:build && npm run vodozemac:assets` en un entorno con Rust " +
      "antes de compilar o despliega una imagen que los incluya.",
  );
}

const sha256 = (file: string): string =>
  createHash("sha256").update(readFileSync(file)).digest("hex");
const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as {
  files?: Record<string, { sha256?: string }>;
};
if (
  manifest.files?.["vodozemac_wrapper_bg.wasm"]?.sha256 !== sha256(wasm) ||
  manifest.files?.["vodozemac_wrapper.js"]?.sha256 !== sha256(script)
) {
  throw new Error("public/vodozemac/integrity.json no coincide con los assets servidos.");
}
console.log("ok - assets de vodozemac presentes y verificados");
