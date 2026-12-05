/**
 * Simulacro local de restauración y arranque.
 *
 *   npm run simulacro:restauracion
 *   npm run simulacro:restauracion -- --source /tmp/wb-e2e.db --keep
 *
 * Hace el recorrido completo sin Docker:
 *   1. copia consistente de una base,
 *   2. la restaura en un directorio vacío y aplica las migraciones actuales,
 *   3. arranca `next start` contra esa base restaurada,
 *   4. comprueba salud, versión, catálogo público y exportación,
 *   5. escribe un informe con el RTO medido.
 *
 * No toca la base de origen: la copia se hace con la API de SQLite en modo
 * lectura. Si hay `WANDERBIBLIOTHEK_BACKUP_KEY`, prueba también el camino
 * cifrado.
 */
import Database from "better-sqlite3";
import { spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";

import { encryptBackup } from "./backup-crypto";
import { runRestoreDrill, type RestoreReport } from "./restore-drill";

type DrillCheck = { name: string; ok: boolean; detail: string };

type DrillReport = {
  startedAt: string;
  source: string;
  backup: string;
  encrypted: boolean;
  restoredTo: string;
  schemaBefore: number;
  schemaAfter: number;
  expectedSchema: number;
  rows: RestoreReport["rows"];
  /** Tiempo total del simulacro: copia, restauración, migración y arranque. */
  rtoMs: number;
  backupRestoreMs: number;
  bootMs: number;
  checks: DrillCheck[];
  versionStatus: number | null;
  reportPath?: string;
};

function argument(name: string, argv: string[]): string | undefined {
  const index = argv.indexOf(name);
  if (index === -1) return undefined;
  const value = argv[index + 1];
  if (!value) throw new Error(`${name} necesita un valor.`);
  return value;
}

async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve());
  });
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : 0;
  await new Promise<void>((resolve) => server.close(() => resolve()));
  if (!port) throw new Error("no se pudo reservar un puerto libre.");
  return port;
}

async function backupSource(source: string, target: string): Promise<void> {
  const db = new Database(source, { readonly: true });
  try {
    await db.backup(target);
  } finally {
    db.close();
  }
}

async function waitForHealth(
  baseUrl: string,
  child: ChildProcess,
  timeoutMs: number,
  logs: () => string,
): Promise<string> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      throw new Error(`el servidor terminó antes de responder.\n${logs()}`);
    }
    try {
      const response = await fetch(`${baseUrl}/api/health`, {
        signal: AbortSignal.timeout(2_000),
      });
      if (response.ok) return await response.text();
    } catch {
      // Aún arrancando.
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error(`sin respuesta de /api/health en ${timeoutMs} ms.\n${logs()}`);
}

async function check(
  checks: DrillCheck[],
  name: string,
  url: string,
  validate: (response: Response) => Promise<string | null>,
): Promise<void> {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(5_000) });
    const detail = await validate(response);
    checks.push({ name, ok: response.ok && detail === null, detail: detail ?? `HTTP ${response.status}` });
  } catch (error) {
    checks.push({ name, ok: false, detail: error instanceof Error ? error.message : String(error) });
  }
}

async function stop(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null) return;
  child.kill("SIGTERM");
  await Promise.race([once(child, "exit"), new Promise((resolve) => setTimeout(resolve, 5_000))]);
  if (child.exitCode === null) child.kill("SIGKILL");
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  if (argv.includes("--help") || argv.includes("-h")) {
    console.log("uso: simulacro:restauracion [--source RUTA_DB] [--timeout MS] [--keep]");
    return;
  }
  const startedAtDate = Date.now();
  const startedAt = new Date(startedAtDate).toISOString();
  const source = path.resolve(
    argument("--source", argv) ??
      process.env.WANDERBIBLIOTHEK_DB ??
      path.join(process.cwd(), ".data", "wanderbibliothek.db"),
  );
  const keep = argv.includes("--keep") || process.env.WANDERBIBLIOTHEK_KEEP_DRILL === "1";
  const timeoutMs = Number(argument("--timeout", argv) ?? 60_000);
  if (!existsSync(source)) throw new Error(`no existe la base de origen: ${source}`);
  if (!existsSync(path.join(process.cwd(), ".next", "BUILD_ID"))) {
    throw new Error("falta el build de producción; ejecuta `npm run build` antes del simulacro.");
  }

  const root = mkdtempSync(path.join(tmpdir(), "wanderbibliothek-simulacro-"));
  const backup = path.join(root, "copia.db");
  const restoredDir = path.join(root, "restaurada");
  const logs: string[] = [];
  const appendLog = (chunk: Buffer) => {
    logs.push(chunk.toString());
    if (logs.length > 80) logs.splice(0, logs.length - 80);
  };
  let child: ChildProcess | undefined;

  try {
    console.log(`1. Copia consistente de ${source}...`);
    const backupStarted = Date.now();
    await backupSource(source, backup);
    let backupFile = backup;
    let encrypted = false;
    if (process.env.WANDERBIBLIOTHEK_BACKUP_KEY) {
      backupFile = `${backup}.enc`;
      encryptBackup(backup, backupFile);
      unlinkSync(backup);
      encrypted = true;
    }

    console.log("2. Restauración en un directorio vacío y migraciones...");
    const restore = runRestoreDrill({ backup: backupFile, targetDir: restoredDir });
    const backupRestoreMs = Date.now() - backupStarted;
    console.log(
      `   Integridad ${restore.integrity}; esquema v${restore.schemaBefore} → v${restore.schemaAfter}; ${restore.tables} tablas.`,
    );

    const port = await freePort();
    const baseUrl = `http://127.0.0.1:${port}`;
    const nextBin = path.join(process.cwd(), "node_modules", "next", "dist", "bin", "next");
    if (!existsSync(nextBin)) throw new Error("no se encuentra el binario de Next en node_modules.");
    console.log(`3. Arranque de la instalación restaurada en ${baseUrl}...`);
    const serverStart = Date.now();
    child = spawn(process.execPath, [nextBin, "start", "-p", String(port)], {
      cwd: process.cwd(),
      env: {
        ...process.env,
        NODE_ENV: "production",
        WANDERBIBLIOTHEK_SKIP_ENV_CHECK: "1",
        WANDERBIBLIOTHEK_DB: restore.restoredTo,
        WANDERBIBLIOTHEK_COVER_CACHE: path.join(restoredDir, "covers"),
        WANDERBIBLIOTHEK_OG_CACHE: path.join(restoredDir, "og"),
        NEXT_PUBLIC_SITE_URL: baseUrl,
        SEED_DEMO: "0",
        PORT: String(port),
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    child.stdout?.on("data", appendLog);
    child.stderr?.on("data", appendLog);

    const health = await waitForHealth(baseUrl, child, timeoutMs, () => logs.join(""));
    const bootMs = Date.now() - serverStart;
    const rtoMs = Date.now() - startedAtDate;
    console.log(`   /api/health respondió en ${bootMs} ms; simulacro completo en ${rtoMs} ms.`);

    const checks: DrillCheck[] = [];
    // No se vuelca el cuerpo de /api/version (dato de red) en el informe: basta
    // con el estado HTTP. Así el fichero solo contiene datos locales y
    // controlados.
    let versionStatus: number | null = null;
    try {
      const versionResponse = await fetch(`${baseUrl}/api/version`, {
        signal: AbortSignal.timeout(5_000),
      });
      versionStatus = versionResponse.status;
    } catch {
      versionStatus = null;
    }
    await check(checks, "health", `${baseUrl}/api/health`, async (response) => {
      const body = (await response.json()) as { status?: string };
      return body.status === "ok" ? null : "status distinto de ok";
    });
    await check(checks, "version", `${baseUrl}/api/version`, async (response) =>
      response.status === 200 ? null : `HTTP ${response.status}`,
    );
    await check(checks, "catálogo público", `${baseUrl}/api/public/works?limit=5`, async (response) => {
      const body = (await response.json()) as { works?: unknown[]; total?: number };
      return Array.isArray(body.works) && typeof body.total === "number"
        ? null
        : "respuesta sin works/total";
    });
    await check(
      checks,
      "exportación pública",
      `${baseUrl}/api/public/export?format=json&limit=5`,
      async (response) => {
        const body = (await response.json()) as { works?: unknown[] };
        return Array.isArray(body.works) ? null : "respuesta sin works";
      },
    );
    await check(checks, "portada", `${baseUrl}/`, async (response) =>
      response.status === 200 ? null : `HTTP ${response.status}`,
    );

    const failed = checks.filter((item) => !item.ok);
    const report: DrillReport = {
      startedAt,
      source,
      backup: backupFile,
      encrypted,
      restoredTo: restore.restoredTo,
      schemaBefore: restore.schemaBefore,
      schemaAfter: restore.schemaAfter,
      expectedSchema: restore.expectedSchema,
      rows: restore.rows,
      rtoMs,
      backupRestoreMs,
      bootMs,
      checks,
      versionStatus,
    };

    const reportDir = path.join(process.cwd(), ".data", "reports");
    mkdirSync(reportDir, { recursive: true });
    const stamp = startedAt.replace(/[:.]/g, "-");
    const reportPath = path.join(reportDir, `restauracion-${stamp}.json`);
    report.source = path.basename(source);
    report.backup = path.basename(backupFile);
    report.restoredTo = path.basename(restore.restoredTo);
    report.reportPath = path.relative(process.cwd(), reportPath) || "report.json";
    writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600 });
    console.log(`4. Informe: ${report.reportPath}`);
    console.log(`   Comprobaciones: ${checks.length - failed.length}/${checks.length} correctas.`);
    console.log(`SIMULACRO_RESULT=${JSON.stringify({ rtoMs, backupRestoreMs, bootMs, checks: checks.length, failed: failed.length, reportPath: report.reportPath })}`);

    if (failed.length > 0) {
      throw new Error(
        `fallaron comprobaciones: ${failed.map((item) => `${item.name} (${item.detail})`).join("; ")}`,
      );
    }
    console.log("La copia restaurada arranca y responde como una instalación nueva.");
    void health;
  } finally {
    if (child) await stop(child);
    if (keep) {
      console.log(`Directorio conservado: ${root}`);
    } else {
      rmSync(root, { recursive: true, force: true });
    }
  }
}

if (process.argv[1]?.endsWith("simulacro-restauracion.ts")) {
  main().catch((error: unknown) => {
    console.error(`Simulacro fallido: ${error instanceof Error ? error.message : error}`);
    process.exit(1);
  });
}
