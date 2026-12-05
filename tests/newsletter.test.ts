import assert from "node:assert/strict";
import { before, test } from "node:test";

process.env.WANDERBIBLIOTHEK_DB = ":memory:";
process.env.SEED_DEMO = "0";
process.env.NEXT_PUBLIC_SITE_URL = "https://wanderbibliothek.org";

let dbModule: typeof import("../src/lib/db/index.ts");
let repo: typeof import("../src/lib/repo/newsletter.ts");

before(async () => {
  dbModule = await import("../src/lib/db/index.ts");
  repo = await import("../src/lib/repo/newsletter.ts");
});

function lastToken(needle: string): string {
  const db = dbModule.getDb();
  const rows = db
    .prepare("SELECT payload FROM jobs WHERE kind = 'mail' ORDER BY rowid DESC")
    .all() as { payload: string }[];
  for (const row of rows) {
    const text = (JSON.parse(row.payload) as { text: string }).text;
    const match = new RegExp(`${needle}\\?token=([^\\s]+)`).exec(text);
    if (match) return decodeURIComponent(match[1]!);
  }
  throw new Error(`No se encontró token de ${needle}`);
}

test("suscripción con doble opt-in, confirmación y baja", () => {
  assert.equal(repo.subscribeNewsletter("Lectora@Example.test"), "pending");
  assert.equal(repo.subscribeNewsletter("lectora@example.test"), "pending");
  assert.deepEqual(repo.newsletterStats(), { pending: 1, confirmed: 0, unsubscribed: 0 });

  const confirmToken = lastToken("/newsletter/confirmar");
  assert.equal(repo.confirmNewsletter(confirmToken), true);
  assert.deepEqual(repo.newsletterStats(), { pending: 0, confirmed: 1, unsubscribed: 0 });
  assert.equal(repo.subscribeNewsletter("lectora@example.test"), "pending");

  const unsubscribeToken = lastToken("/newsletter/baja");
  assert.equal(repo.unsubscribeNewsletter(unsubscribeToken), true);
  assert.deepEqual(repo.newsletterStats(), { pending: 0, confirmed: 0, unsubscribed: 1 });
});

test("un token inválido no confirma ni da de baja", () => {
  assert.equal(repo.confirmNewsletter("token-invalido"), false);
  assert.equal(repo.unsubscribeNewsletter("token-invalido"), false);
});

test("un token de confirmación solo se canjea una vez", () => {
  assert.equal(repo.subscribeNewsletter("unica@example.test"), "pending");
  const confirmation = lastToken("/newsletter/confirmar");
  assert.equal(repo.confirmNewsletter(confirmation), true);
  assert.equal(repo.confirmNewsletter(confirmation), false);
  assert.equal(repo.newsletterStats().confirmed, 1);
});

test("un token caducado no confirma", () => {
  assert.equal(repo.subscribeNewsletter("caducada@example.test"), "pending");
  const confirmation = lastToken("/newsletter/confirmar");
  const db = dbModule.getDb();
  db.prepare(
    "UPDATE newsletter_subscriptions SET token_expires_at = '2000-01-01T00:00:00.000Z' WHERE email = 'caducada@example.test'",
  ).run();
  assert.equal(repo.confirmNewsletter(confirmation), false);
});

test("el token de confirmación no se reutiliza después de la baja", () => {
  assert.equal(repo.subscribeNewsletter("baja@example.test"), "pending");
  const confirmation = lastToken("/newsletter/confirmar");
  assert.equal(repo.confirmNewsletter(confirmation), true);
  const unsubscribe = lastToken("/newsletter/baja");
  assert.equal(repo.unsubscribeNewsletter(unsubscribe), true);
  assert.equal(repo.confirmNewsletter(confirmation), false);
  assert.equal(repo.unsubscribeNewsletter(unsubscribe), false);
});

test("la purga borra bajas antiguas y altas no confirmadas", () => {
  assert.equal(repo.subscribeNewsletter("purga-baja@example.test"), "pending");
  const confirmation = lastToken("/newsletter/confirmar");
  assert.equal(repo.confirmNewsletter(confirmation), true);
  const unsubscribe = lastToken("/newsletter/baja");
  assert.equal(repo.unsubscribeNewsletter(unsubscribe), true);
  assert.equal(repo.subscribeNewsletter("purga-pendiente@example.test"), "pending");
  const db = dbModule.getDb();
  db.prepare(
    "UPDATE newsletter_subscriptions SET unsubscribed_at = '2000-01-01T00:00:00.000Z' WHERE email = 'purga-baja@example.test'",
  ).run();
  db.prepare(
    "UPDATE newsletter_subscriptions SET created_at = '2000-01-01T00:00:00.000Z', token_expires_at = '2000-01-01T00:00:00.000Z' WHERE email = 'purga-pendiente@example.test'",
  ).run();
  const purged = repo.purgeNewsletterSubscriptions();
  assert.ok(purged.unsubscribed >= 1);
  assert.ok(purged.pending >= 1);
  const rows = db
    .prepare("SELECT COUNT(*) AS n FROM newsletter_subscriptions WHERE email IN ('purga-baja@example.test','purga-pendiente@example.test')")
    .get() as { n: number };
  assert.equal(rows.n, 0);
});

test("una alta pendiente con token renovado no se purga por su fecha antigua", () => {
  assert.equal(repo.subscribeNewsletter("renovada@example.test"), "pending");
  const db = dbModule.getDb();
  db.prepare(
    "UPDATE newsletter_subscriptions SET created_at = '2000-01-01T00:00:00.000Z', token_expires_at = '2999-01-01T00:00:00.000Z' WHERE email = 'renovada@example.test'",
  ).run();
  const purged = repo.purgeNewsletterSubscriptions();
  const row = db
    .prepare("SELECT COUNT(*) AS n FROM newsletter_subscriptions WHERE email = 'renovada@example.test'")
    .get() as { n: number };
  assert.equal(purged.pending, 0);
  assert.equal(row.n, 1);
});
