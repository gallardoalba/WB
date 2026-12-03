/**
 * Validador por impacto de Wanderbibliothek.
 *
 * Reutiliza los comandos reales del repositorio (lint, typecheck, tests,
 * snapshot) y añade e2e solo cuando el cambio lo justifica o se pide con
 * `--e2e`. No reimplementa reglas: es un orquestador de lo que ya existe.
 *
 * Uso:
 *   npm run validate
 *   npm run validate -- --e2e
 *   npm run validate -- --full
 */
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { changedFiles, impactFor, type ImpactReport } from "./impact.ts";

export type PlannedCommand = {
  label: string;
  command: string;
  args: string[];
};

export type ValidationPlan = {
  commands: PlannedCommand[];
  notes: string[];
  schema: boolean;
  e2ePending: boolean;
};

/** Traduce un informe de impacto en comandos ejecutables. */
export function validationPlan(
  report: ImpactReport,
  options: { e2e?: boolean; full?: boolean } = {},
): ValidationPlan {
  const notes = [...report.notes];
  const commands: PlannedCommand[] = [
    { label: "lint", command: "npm", args: ["run", "lint"] },
    { label: "typecheck", command: "npm", args: ["run", "typecheck"] },
  ];

  const targeted = !options.full && !report.runFullTests && report.testFiles.length <= 10;
  if (targeted && report.testFiles.length > 0) {
    commands.push({
      label: `tests (${report.testFiles.length} ficheros)`,
      command: process.execPath,
      args: ["--enable-source-maps", "--import", "tsx", "--test", ...report.testFiles],
    });
  } else {
    commands.push({ label: "tests (suite completa)", command: "npm", args: ["test"] });
  }

  if (report.schema) {
    commands.push({
      label: "snapshot del esquema",
      command: "npm",
      args: ["run", "db:schema-snapshot"],
    });
  }

  let e2ePending = false;
  if (report.e2e && options.e2e) {
    commands.push({ label: "e2e", command: "npm", args: ["run", "test:e2e"] });
  } else if (report.e2e) {
    e2ePending = true;
    notes.push("Hay impacto E2E: ejecuta `npm run validate -- --e2e` para incluirlo.");
  }

  if (report.docs) {
    notes.push("Revisa los recuentos de documentación antes de dar el cambio por terminado.");
  }

  return { commands, notes, schema: report.schema, e2ePending };
}

function run(command: PlannedCommand): boolean {
  process.stdout.write(`\n▶ ${command.label}\n`);
  const result = spawnSync(command.command, command.args, { stdio: "inherit" });
  if (result.error) {
    console.error(`No se pudo ejecutar ${command.label}:`, result.error.message);
    return false;
  }
  return result.status === 0;
}

function schemaIsCurrent(): boolean {
  const result = spawnSync("git", ["diff", "--quiet", "--", "tests/fixtures/schema.sql"], {
    stdio: "ignore",
  });
  return result.status === 0;
}

function main(): void {
  const args = process.argv.slice(2);
  const report = impactFor(changedFiles());
  const plan = validationPlan(report, {
    e2e: args.includes("--e2e"),
    full: args.includes("--full"),
  });

  process.stdout.write("WB VALIDATE\n");
  process.stdout.write(`Archivos: ${report.files.length === 0 ? "(ninguno)" : report.files.join(", ")}\n`);
  process.stdout.write(`Tests: ${report.runFullTests ? "suite completa" : report.testFiles.join(", ") || "suite completa"}\n`);

  for (const command of plan.commands) {
    if (!run(command)) {
      console.error(`\n✗ Falló: ${command.label}`);
      process.exit(1);
    }
    if (command.label === "snapshot del esquema" && !schemaIsCurrent()) {
      console.error(
        "\n✗ La instantánea del esquema cambió. Revisa tests/fixtures/schema.sql y vuelve a ejecutar.",
      );
      process.exit(1);
    }
  }

  if (plan.notes.length > 0) {
    process.stdout.write("\nNotas:\n");
    for (const note of plan.notes) process.stdout.write(`  - ${note}\n`);
  }
  process.stdout.write("\n✓ Validación completada.\n");
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
