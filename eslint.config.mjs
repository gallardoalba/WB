import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    // libolm compilado: lo copia `scripts/olm-assets.ts` y no es nuestro.
    "public/olm/**",
    // vodozemac compilado: lo copia `scripts/vodozemac-assets.ts`.
    "public/vodozemac/**",
    // Artefactos generados por `npm run vodozemac:build`.
    "src/lib/vodozemac/pkg-web/**",
    "src/lib/vodozemac/pkg-node/**",
  ]),
]);

export default eslintConfig;
