/**
 * Copia el artefacto web de vodozemac a `public/vodozemac` para servirlo.
 *
 * No se ejecuta en `predev`/`prebuild`: la aplicación todavía no usa el backend
 * vodozemac. Cuando C2.4 lo active, el pipeline deberá ejecutarlo antes del
 * build y publicar el hash de `integrity.json`.
 */
import { cpSync, existsSync, mkdirSync } from "node:fs";
import path from "node:path";

const origin = path.join(process.cwd(), "src", "lib", "vodozemac", "pkg-web");
const target = path.join(process.cwd(), "public", "vodozemac");
if (!existsSync(path.join(origin, "vodozemac_wrapper.js"))) {
  throw new Error("Falta pkg-web; ejecuta antes npm run vodozemac:build.");
}
mkdirSync(target, { recursive: true });
cpSync(origin, target, { recursive: true });
console.log(`vodozemac assets copiados a ${target}`);
