/**
 * Analizador de impacto de cambios de Wanderbibliothek.
 *
 * Traduce los archivos tocados a dominios afectados, tests relevantes y
 * comprobaciones adicionales. Es deliberadamente heurístico y conservador: si
 * no reconoce un cambio, pide la suite completa en vez de quedarse corto.
 *
 * Uso:
 *   npm run impact            # usa git (rama, staged y sin seguimiento)
 *   npm run impact -- a.ts b.ts
 *   npm run impact -- --json
 */
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export type ImpactReport = {
  files: string[];
  domains: string[];
  testFiles: string[];
  commands: string[];
  runFullTests: boolean;
  e2e: boolean;
  schema: boolean;
  docs: boolean;
  notes: string[];
};

type Rule = {
  name: string;
  matches: (file: string) => boolean;
  domains: string[];
  tests?: string[];
  e2e?: boolean;
  schema?: boolean;
  docs?: boolean;
  note?: string;
};

const TESTS = (names: string[]) => names.map((name) => `tests/${name}.test.ts`);

const RULES: Rule[] = [
  {
    name: "database",
    matches: (file) =>
      file.startsWith("src/lib/db/") ||
      file === "src/lib/db/schema.ts" ||
      file === "src/lib/db/migrations.ts" ||
      file === "tests/fixtures/schema.sql",
    domains: ["database"],
    tests: TESTS([
      "schema",
      "schema-snapshot",
      "migrations-data",
      "legacy-upgrade",
      "db-concurrency",
      "db-file",
    ]),
    schema: true,
    note: "Cambio de esquema: regenera la instantánea y revisa el diff.",
  },
  {
    name: "api",
    matches: (file) => file.startsWith("src/app/api/"),
    domains: ["api", "security"],
    tests: TESTS(["route", "contracts", "authorization", "security"]),
    e2e: true,
  },
  {
    name: "auth-security",
    matches: (file) =>
      [
        "src/lib/auth.ts",
        "src/lib/session-store.ts",
        "src/lib/password.ts",
        "src/lib/secret-box.ts",
        "src/lib/totp.ts",
        "src/lib/captcha.ts",
        "src/lib/throttle.ts",
        "src/lib/ops-auth.ts",
        "src/lib/route.ts",
        "src/proxy.ts",
        "src/lib/repo/totp.ts",
        "src/lib/repo/totp-recovery.ts",
        "src/lib/repo/users.ts",
        "src/lib/repo/devices.ts",
      ].includes(file) ||
      file.startsWith("src/app/api/account/") ||
      file.startsWith("src/app/api/auth/"),
    domains: ["security", "auth"],
    tests: TESTS([
      "authentication",
      "authorization",
      "security",
      "session-lifecycle",
      "sessions",
      "v15",
      "v16",
      "totp-recovery",
      "devices",
      "privacy",
    ]),
    e2e: true,
  },
  {
    name: "e2e",
    matches: (file) =>
      file.startsWith("src/lib/e2e") ||
      file === "src/lib/key-directory-format.ts" ||
      file === "src/lib/key-id.ts" ||
      file === "src/lib/ed25519.ts" ||
      file.startsWith("docs/e2e-protocol"),
    domains: ["e2e", "security"],
    tests: TESTS([
      "e2e-v2",
      "e2e-v2-chat",
      "e2e-v2-chat-store",
      "e2e-v2-device",
      "e2e-v2-directory",
      "e2e-v2-idb",
      "e2e-v2-locks",
      "e2e-v2-safety",
      "e2e-identity",
      "e2e-property",
      "message-v2",
      "message-encryption",
      "key-transparency",
      "olm-integrity",
    ]),
    e2e: true,
    note: "Cambio E2E: exige pruebas negativas y de compatibilidad.",
  },
  {
    name: "exchanges",
    matches: (file) =>
      [
        "src/lib/repo/requests.ts",
        "src/lib/repo/moderation.ts",
        "src/lib/repo/moderation-report.ts",
        "src/lib/repo/appeals.ts",
        "src/lib/repo/maintenance.ts",
        "src/lib/request-flow.ts",
        "src/lib/request-limits.ts",
        "src/lib/listing-status.ts",
      ].includes(file),
    domains: ["exchanges", "moderation"],
    tests: TESTS([
      "exchange-audit",
      "request-flow",
      "request-archive",
      "governance",
      "site-maintenance",
      "cron-maintenance",
    ]),
  },
  {
    name: "direct",
    matches: (file) =>
      file === "src/lib/repo/direct.ts" ||
      file.startsWith("src/app/api/direct/") ||
      file === "src/components/direct-message-dialog.tsx",
    domains: ["messaging"],
    tests: TESTS(["v39", "message-v2"]),
    e2e: true,
  },
  {
    name: "account",
    matches: (file) =>
      file === "src/lib/repo/account.ts" ||
      file.startsWith("src/app/api/account/") ||
      file === "src/lib/account-tokens.ts",
    domains: ["account", "privacy"],
    tests: TESTS(["v16", "privacy", "privacy-settings", "account-email"]),
    e2e: true,
  },
  {
    name: "catalog",
    matches: (file) =>
      [
        "src/lib/text.ts",
        "src/lib/work.ts",
        "src/lib/repo/catalog.ts",
        "src/lib/repo/shared.ts",
        "src/lib/repo/wants.ts",
        "src/lib/repo/alerts.ts",
        "src/lib/repo/stats.ts",
        "src/lib/repo/public-works.ts",
      ].includes(file),
    domains: ["catalog"],
    tests: TESTS(["text", "v36", "catalog-search", "repo"]),
  },
  {
    name: "i18n",
    matches: (file) =>
      file === "src/lib/i18n.ts" ||
      file.startsWith("src/lib/notification-locale") ||
      file === "src/lib/i18n-server.ts" ||
      file === "src/lib/locale.ts",
    domains: ["i18n"],
    tests: TESTS(["i18n", "formatting"]),
    e2e: true,
  },
  {
    name: "frontend",
    matches: (file) =>
      file.startsWith("src/components/") ||
      (file.startsWith("src/app/") && !file.startsWith("src/app/api/")),
    domains: ["frontend"],
    tests: TESTS(["type-scale", "contracts"]),
    e2e: true,
  },
  {
    name: "docs",
    matches: (file) =>
      ["DOCUMENTATION.md", "CONTRIBUTING.md", "README.md", "SECURITY.md"].includes(file) ||
      file.startsWith("docs/") ||
      file.startsWith("src/lib/technical"),
    domains: ["documentation"],
    tests: TESTS(["contracts", "docs-version", "legal-documents"]),
    docs: true,
  },
  {
    name: "tests",
    matches: (file) => file.startsWith("tests/") || file.startsWith("e2e/"),
    domains: ["tests"],
    e2e: true,
  },
  {
    name: "scripts",
    matches: (file) => file.startsWith("scripts/"),
    domains: ["tooling"],
    tests: TESTS([
      "audit-dev",
      "backup-guard",
      "backup-hook",
      "backup-verify",
      "restore-drill",
      "works-report",
      "watchdog",
      "impact",
      "architecture-map",
    ]),
  },
  {
    name: "tooling",
    matches: (file) =>
      [
        "package.json",
        "package-lock.json",
        "tsconfig.json",
        "eslint.config.mjs",
        "next.config.ts",
        "playwright.config.ts",
        "Dockerfile",
        "docker-compose.yml",
        ".nvmrc",
      ].includes(file) ||
      file.startsWith(".github/") ||
      file.startsWith("deploy/") ||
      file.startsWith("public/"),
    domains: ["tooling", "deploy"],
    tests: TESTS(["contracts", "nginx", "build-info"]),
  },
];

/** Archivos cambiados: rama frente a origin/main, working tree y sin seguimiento. */
export function changedFiles(): string[] {
  const git = (args: string[]): string[] => {
    try {
      return execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] })
        .split("\n")
        .map((line) => line.trim())
        .filter(Boolean);
    } catch {
      return [];
    }
  };

  const files = new Set<string>([
    ...git(["diff", "--name-only", "--diff-filter=ACMRTUXB", "origin/main...HEAD"]),
    ...git(["diff", "--name-only", "--diff-filter=ACMRTUXB", "HEAD"]),
    ...git(["ls-files", "--others", "--exclude-standard"]),
  ]);
  return [...files].filter((file) => !file.startsWith(".opencode/") && file !== "opencode.json").sort();
}

/** Traduce una lista de archivos a un informe de impacto determinista. */
export function impactFor(files: string[]): ImpactReport {
  const input = [...new Set(files.map((file) => file.replaceAll("\\", "/")))].sort();
  const domains = new Set<string>();
  const testFiles = new Set<string>();
  const notes = new Set<string>();
  let e2e = false;
  let schema = false;
  let docs = false;
  let recognized = false;

  for (const file of input) {
    const rules = RULES.filter((rule) => rule.matches(file));
    if (rules.length === 0) continue;
    recognized = true;
    for (const rule of rules) {
      for (const domain of rule.domains) domains.add(domain);
      for (const test of rule.tests ?? []) {
        if (existsSync(path.join(process.cwd(), test))) testFiles.add(test);
      }
      if (rule.e2e) e2e = true;
      if (rule.schema) schema = true;
      if (rule.docs) docs = true;
      if (rule.note) notes.add(rule.note);
    }
  }

  // Un cambio no reconocido o estructural obliga a la suite completa.
  const runFullTests =
    input.length === 0 ||
    !recognized ||
    input.some((file) =>
      [
        "package.json",
        "package-lock.json",
        "tsconfig.json",
        "next.config.ts",
        "playwright.config.ts",
        "eslint.config.mjs",
      ].includes(file),
    ) ||
    input.length > 25;

  if (schema) notes.add("Ejecuta `npm run db:schema-snapshot` y revisa el diff.");
  if (docs) notes.add("Actualiza los recuentos que verifican contracts/docs-version.");
  if (e2e) notes.add("Considera `npm run test:e2e` (workers: 1).");
  if (runFullTests) notes.add("El alcance es amplio o desconocido: toca la suite completa.");

  return {
    files: input,
    domains: [...domains].sort(),
    testFiles: [...testFiles].sort(),
    commands: ["npm run lint", "npm run typecheck", ...(schema ? ["npm run db:schema-snapshot"] : [])],
    runFullTests,
    e2e,
    schema,
    docs,
    notes: [...notes],
  };
}

function format(report: ImpactReport): string {
  const lines = [
    "WB CHANGE IMPACT",
    "",
    `Archivos: ${report.files.length === 0 ? "(ninguno)" : report.files.join(", ")}`,
    `Dominios: ${report.domains.length === 0 ? "(desconocido)" : report.domains.join(", ")}`,
    `Tests: ${report.runFullTests ? "suite completa" : report.testFiles.length === 0 ? "ninguno específico" : report.testFiles.join(", ")}`,
    `E2E: ${report.e2e ? "sí" : "no"}`,
    `Esquema: ${report.schema ? "sí" : "no"}`,
    `Documentación: ${report.docs ? "sí" : "no"}`,
    "",
    "Comandos base:",
    ...report.commands.map((command) => `  - ${command}`),
  ];
  if (report.notes.length > 0) {
    lines.push("", "Notas:", ...report.notes.map((note) => `  - ${note}`));
  }
  return `${lines.join("\n")}\n`;
}

function main(): void {
  const args = process.argv.slice(2);
  const json = args.includes("--json");
  const explicit = args.filter((arg) => !arg.startsWith("--"));
  const files = explicit.length > 0 ? explicit : changedFiles();
  const report = impactFor(files);
  if (json) {
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  } else {
    process.stdout.write(format(report));
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}

/** Solo para pruebas: evita leer el sistema de archivos al comprobar reglas. */
export function knownTestFiles(): string[] {
  const dir = path.join(process.cwd(), "tests");
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((name) => name.endsWith(".test.ts"))
    .map((name) => `tests/${name}`)
    .sort();
}
