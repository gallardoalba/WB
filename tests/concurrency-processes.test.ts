import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import Database from "better-sqlite3";

import { migrate } from "../src/lib/db/migrations.ts";

const dir = mkdtempSync(path.join(tmpdir(), "wanderbibliothek-concurrency-"));
const file = path.join(dir, "wb.db");
const now = "2026-12-05T00:00:00.000Z";

before(() => {
  const db = new Database(file);
  migrate(db);
  db.prepare(
    `INSERT INTO users (id, name, email, password_hash, city, bio, created_at)
     VALUES ('usr_race', 'Race', 'race@example.test', 'x', 'Freiburg', '', ?),
            ('usr_admin', 'Admin', 'admin-race@example.test', 'x', 'Freiburg', '', ?)`,
  ).run(now, now);
  db.prepare(
    `INSERT INTO books (id, title, title_key, author, category, created_at)
     VALUES ('bok_race', 'Race', 'race', 'Autora', 'Concurrencia', ?)`,
  ).run(now);
  db.prepare(
    `INSERT INTO metadata_reports (id, book_id, reporter_id, reason, details, status, created_at)
     VALUES ('mdr_race', 'bok_race', NULL, 'title', '', 'open', ?)`,
  ).run(now);
  for (let index = 0; index < 19; index += 1) {
    db.prepare(
      `INSERT INTO saved_searches (id, user_id, name, query_json, last_run_at, created_at)
       VALUES (?, 'usr_race', ?, '{}', ?, ?)`,
    ).run(`srch_race_${index}`, `Race ${index}`, now, now);
  }
  db.close();
});

after(() => rmSync(dir, { recursive: true, force: true }));

type Result = { code: number | null; stdout: string; stderr: string };

function run(action: string, ...args: string[]): Promise<Result> {
  return new Promise((resolve) => {
    const child = spawn(
      process.execPath,
      ["--import", "tsx", "tests/fixtures/process-action.ts", action, ...args],
      {
        cwd: path.resolve(import.meta.dirname, ".."),
        env: {
          ...process.env,
          NODE_ENV: "test",
          WANDERBIBLIOTHEK_DB: file,
          NEXT_PUBLIC_SITE_URL: "http://localhost:3100",
        },
        stdio: ["ignore", "pipe", "pipe"],
      },
    );
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk: Buffer) => (stdout += chunk.toString()));
    child.stderr.on("data", (chunk: Buffer) => (stderr += chunk.toString()));
    child.on("close", (code) => resolve({ code, stdout, stderr }));
  });
}

test("dos altas simultáneas del mismo correo dejan una sola suscripción", async () => {
  const results = await Promise.all([
    run("newsletter-subscribe", "concurrent@example.test"),
    run("newsletter-subscribe", "concurrent@example.test"),
  ]);
  assert.deepEqual(results.map((result) => result.code), [0, 0], JSON.stringify(results));
  const db = new Database(file, { readonly: true });
  try {
    const row = db
      .prepare("SELECT COUNT(*) AS n FROM newsletter_subscriptions WHERE email = 'concurrent@example.test'")
      .get() as { n: number };
    assert.equal(row.n, 1);
  } finally {
    db.close();
  }
});

test("dos administradores no resuelven dos veces el mismo informe", async () => {
  const results = await Promise.all([
    run("metadata-resolve", "mdr_race", "usr_admin"),
    run("metadata-resolve", "mdr_race", "usr_admin"),
  ]);
  assert.deepEqual(results.map((result) => result.code).sort(), [0, 2], JSON.stringify(results));
  const db = new Database(file, { readonly: true });
  try {
    const audit = db
      .prepare("SELECT COUNT(*) AS n FROM admin_audit WHERE action = 'resolve_metadata_report'")
      .get() as { n: number };
    assert.equal(audit.n, 1);
  } finally {
    db.close();
  }
});

test("dos altas simultáneas no superan el límite de búsquedas", async () => {
  const results = await Promise.all([
    run("saved-search-create", "usr_race", "Race A"),
    run("saved-search-create", "usr_race", "Race B"),
  ]);
  assert.deepEqual(results.map((result) => result.code).sort(), [0, 2], JSON.stringify(results));
  const db = new Database(file, { readonly: true });
  try {
    const row = db
      .prepare("SELECT COUNT(*) AS n FROM saved_searches WHERE user_id = 'usr_race'")
      .get() as { n: number };
    assert.equal(row.n, 20);
  } finally {
    db.close();
  }
});
