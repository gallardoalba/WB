import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";

const source = (file: string) => readFileSync(path.join(process.cwd(), file), "utf8");

test("los scripts de despliegue tienen sintaxis válida", () => {
  for (const file of [
    "deploy/bootstrap.sh",
    "deploy/deploy.sh",
    "deploy/deploy-image.sh",
    "deploy/run-container.sh",
    "deploy/watchdog.sh",
    "deploy/backup-pull.sh",
    "deploy/restrict-egress.sh",
  ]) {
    assert.doesNotThrow(() => execFileSync("bash", ["-n", file], { stdio: "ignore" }), file);
  }
});

test("el contenedor arranca con rootfs de solo lectura, CPU limitada y backups ro", () => {
  const code = source("deploy/run-container.sh");
  assert.match(code, /--read-only/);
  assert.match(code, /--cpus "\$CPUS"/);
  assert.match(code, /-e HOME=\/tmp/);
  assert.match(code, /-v "\$BACKUP_DIR:\/backups:ro"/);
  assert.match(code, /CPUS="\$\{WANDERBIBLIOTHEK_CPUS:-1\.5\}"/);
  const compose = source("docker-compose.yml");
  assert.match(compose, /read_only: true/);
  assert.match(compose, /wanderbibliothek-backups:\/backups:ro/);
  assert.match(compose, /cpus: \$\{WANDERBIBLIOTHEK_CPUS:-1\.5\}/);
});

test("el despliegue por imagen hace copia antes de reescribir image.env y reiniciar", () => {
  const code = source("deploy/deploy-image.sh");
  const backup = code.indexOf("wanderbibliothek-backup.service");
  assert.ok(backup >= 0);
  assert.ok(backup < code.indexOf('log "Fijar la imagen'));
  assert.ok(backup < code.indexOf('log "Reiniciar $SERVICE"'));
});

test("el despliegue por imagen acepta la etiqueta con o sin prefijo v", () => {
  const code = source("deploy/deploy-image.sh");
  assert.match(code, /candidates=\("\$REF"\)/);
  assert.match(code, /REF#v/);
});

test("el job publish hace checkout antes de crear la release", () => {
  const workflow = source(".github/workflows/release.yml");
  const publish = workflow.indexOf("  publish:");
  assert.ok(publish >= 0, "falta el job publish");
  const checkout = workflow.indexOf("actions/checkout@", publish);
  const release = workflow.indexOf('gh release create "${GITHUB_REF_NAME}"', publish);
  assert.ok(checkout >= 0, "publish necesita un checkout: gh release create --verify-tag usa git");
  assert.ok(release >= 0, "falta gh release create");
  assert.ok(checkout < release, "el checkout tiene que ir antes de crear la release");
});

test("el wrapper instalado se identifica y se actualiza desde el checkout", () => {
  const code = source("deploy/deploy-image.sh");
  assert.match(code, /SCRIPT_VERSION="\d{4}-\d{2}-\d{2}"/);
  assert.match(code, /--version\)/);
  assert.match(code, /update_installed_copy/);
  assert.match(code, /wanderbibliothek-deploy-image/);
});

test("los scripts recogen las guardas de seguridad del PR", () => {
  const deploy = source("deploy/deploy.sh");
  assert.match(deploy, /AS_APP=/);
  assert.match(deploy, /\.failed/);
  const bootstrap = source("deploy/bootstrap.sh");
  assert.match(bootstrap, /sites-enabled\/default/);
  assert.match(bootstrap, /wanderbibliothek-ai\.conf/);
  assert.match(bootstrap, /wanderbibliothek-hardening\.conf/);
  const pull = source("deploy/backup-pull.sh");
  assert.match(pull, /copias sin cifrar/);
  const bench = source("scripts/bench-sqlite.ts");
  assert.match(bench, /BENCH_DB debe apuntar/);
  const e2e = source("e2e/global-setup.ts");
  assert.match(e2e, /E2E_ALLOW_DB_WRITE/);
});
