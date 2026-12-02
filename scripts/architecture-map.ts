/**
 * Genera `docs/architecture-map.md` a partir del código real.
 *
 * El mapa es un índice de consulta, no una fuente de verdad: si el código
 * cambia, se regenera con `npm run docs:map` y el test de frescura falla hasta
 * que el archivo generado se actualice.
 */
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = process.cwd();
const OUTPUT = path.join(ROOT, "docs", "architecture-map.md");

function walk(dir: string, filter: (file: string) => boolean): string[] {
  if (!existsSync(dir)) return [];
  const found: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) found.push(...walk(full, filter));
    else if (filter(full)) found.push(full);
  }
  return found;
}

function rel(file: string): string {
  return path.relative(ROOT, file).replaceAll(path.sep, "/");
}

function routePath(file: string): string {
  return rel(file)
    .replace(/^src\/app/, "")
    .replace(/\/route\.(ts|tsx)$/, "")
    .replace(/\[([^\]]+)\]/g, ":$1") || "/";
}

function methodsOf(file: string): string[] {
  const source = readFileSync(file, "utf8");
  return [...source.matchAll(/export const (GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\b/g)]
    .map((match) => match[1]!)
    .sort();
}

function schemaVersion(): string {
  const source = readFileSync(path.join(ROOT, "src/lib/db/schema.ts"), "utf8");
  return /export const SCHEMA_VERSION = (\d+);/.exec(source)?.[1] ?? "?";
}

function tables(): string[] {
  const file = path.join(ROOT, "tests/fixtures/schema.sql");
  if (!existsSync(file)) return [];
  return [...readFileSync(file, "utf8").matchAll(/^table (\w+) ::/gm)]
    .map((match) => match[1]!)
    .sort();
}

function list(dir: string, suffix: string): string[] {
  const full = path.join(ROOT, dir);
  if (!existsSync(full)) return [];
  return readdirSync(full)
    .filter((name) => name.endsWith(suffix) && statSync(path.join(full, name)).isFile())
    .sort();
}

export function buildArchitectureMap(): string {
  const routes = walk(path.join(ROOT, "src/app/api"), (file) => /\/route\.(ts|tsx)$/.test(file))
    .map((file) => ({
      path: routePath(file),
      methods: methodsOf(file),
      file: rel(file),
      kind: file.endsWith(".tsx") ? "OG" : "JSON",
    }))
    .sort((a, b) => a.path.localeCompare(b.path));
  const repoModules = list("src/lib/repo", ".ts").map((name) => name.replace(/\.ts$/, ""));
  const unitTests = list("tests", ".test.ts");
  const e2eTests = list("e2e", ".spec.ts");
  const allTables = tables();
  const internalTables = allTables.filter((name) => name.includes("_fts_") || name.endsWith("_fts"));
  const domainTables = allTables.filter((name) => !internalTables.includes(name));

  const lines = [
    "# Mapa de arquitectura de Wanderbibliothek",
    "",
    "> Generado por `npm run docs:map`. No editar a mano.",
    `> Esquema actual: v${schemaVersion()}.`,
    "",
    "## Rutas API",
    "",
    "| Ruta | Métodos | Tipo | Archivo |",
    "| --- | --- | --- | --- |",
    ...routes.map(
      (route) =>
        `| \`${route.path}\` | ${route.methods.join(", ") || "?"} | ${route.kind} | \`${route.file}\` |`,
    ),
    "",
    "## Tablas SQLite",
    "",
    `${domainTables.length} tablas de dominio en la instantánea del esquema.`,
    "",
    "```",
    ...domainTables,
    "```",
    "",
    `Tablas internas de FTS (no forman parte del modelo de dominio): ${internalTables.join(", ") || "ninguna"}.`,
    "",
    "## Módulos de repositorio",
    "",
    "```",
    ...repoModules.map((name) => `src/lib/repo/${name}.ts`),
    "```",
    "",
    "## Tests",
    "",
    `- Unitarios/integración: ${unitTests.length} ficheros en \`tests/\`.`,
    `- Navegador: ${e2eTests.length} ficheros en \`e2e/\`.`,
    "",
    "### Unitarios",
    "",
    "```",
    ...unitTests.map((name) => `tests/${name}`),
    "```",
    "",
    "### Navegador",
    "",
    "```",
    ...e2eTests.map((name) => `e2e/${name}`),
    "```",
    "",
    "## Verificación",
    "",
    "```bash",
    "npm test",
    "npm run lint",
    "npm run typecheck",
    "npm run test:e2e   # workers: 1",
    "npm run db:schema-snapshot",
    "npm run impact",
    "npm run validate",
    "npm run docs:map:check",
    "```",
    "",
    "## Límites conocidos",
    "",
    "- SQLite se despliega en una sola instancia; no hay coordinación multi-proceso.",
    "- v1 no tiene forward secrecy, post-compromise security ni anti-replay; v2 usa un Double Ratchet y los aporta, con TOFU inicial y sin protección post-cuántica.",
    "- El servidor guarda sobres cifrados, nunca mensajes E2E en claro.",
    "",
  ];

  return lines.join("\n");
}

function main(): void {
  const target = process.argv.includes("--check") ? null : OUTPUT;
  const content = buildArchitectureMap();
  if (target) {
    writeFileSync(target, content);
    process.stdout.write(`Mapa de arquitectura escrito en ${rel(target)}\n`);
    return;
  }
  const current = existsSync(OUTPUT) ? readFileSync(OUTPUT, "utf8") : "";
  if (current !== content) {
    process.stderr.write("docs/architecture-map.md está desactualizado: ejecuta `npm run docs:map`.\n");
    process.exit(1);
  }
  process.stdout.write("docs/architecture-map.md está al día.\n");
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
