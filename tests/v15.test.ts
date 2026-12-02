import assert from "node:assert/strict";
import { before, test } from "node:test";

process.env.WANDERBIBLIOTHEK_DB = ":memory:";
// El secreto TOTP se guarda cifrado: sin clave no se puede guardar nada.
process.env.APP_ENCRYPTION_KEY = "fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210";

type RepoModule = typeof import("../src/lib/repo.ts");
type TotpModule = typeof import("../src/lib/totp.ts");
type DbModule = typeof import("../src/lib/db/index.ts");

let repo: RepoModule;
let totp: TotpModule;
let dbModule: DbModule;

before(async () => {
  repo = await import("../src/lib/repo.ts");
  totp = await import("../src/lib/totp.ts");
  dbModule = await import("../src/lib/db/index.ts");
});

test("el algoritmo TOTP coincide con el vector de la RFC 6238", () => {
  const secret = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ";
  assert.equal(totp.totpStep(59_000), 1);
  assert.equal(totp.totpCode(secret, 1), "287082");
  assert.equal(totp.verifyTotp(secret, "287082", { at: 59_000 }), 1);
  // Ventana de un paso: el código anterior sigue valiendo durante 30 s.
  assert.equal(totp.verifyTotp(secret, "287082", { at: 89_000 }), 1);
  // Un paso consumido no se puede reutilizar.
  assert.equal(totp.verifyTotp(secret, "287082", { at: 89_000, afterStep: 1 }), null);
});

test("la base migra a la versión actual con 2FA y privacidad", () => {
  const db = dbModule.getDb();
  assert.equal(db.pragma("user_version", { simple: true }), dbModule.SCHEMA_VERSION);
  const columns = (db.pragma("table_info(users)") as { name: string }[]).map((c) => c.name);
  for (const column of [
    "totp_secret",
    "totp_enabled_at",
    "totp_last_step",
    "public_key",
    "public_key_at",
  ]) {
    assert.ok(columns.includes(column), `falta ${column}`);
  }
});

test("activar, verificar y desactivar la verificación en dos pasos", () => {
  assert.deepEqual(repo.getTotpState("usr_ana"), {
    enabled: false,
    pending: false,
    recoveryRemaining: 0,
  });

  const setup = repo.startTotpSetup("usr_ana");
  assert.match(setup.secret, /^[A-Z2-7]+$/);
  assert.match(setup.otpauthUrl, /^otpauth:\/\/totp\//);
  assert.deepEqual(repo.getTotpState("usr_ana"), {
    enabled: false,
    pending: true,
    recoveryRemaining: 0,
  });

  const code = totp.totpCode(setup.secret, totp.totpStep());
  assert.throws(() => repo.enableTotp("usr_ana", "000000"), /no es válido/);
  // Activar entrega los códigos de recuperación en claro (solo esa vez).
  const recoveryCodes = repo.enableTotp("usr_ana", code);
  assert.equal(recoveryCodes.length, 10);
  assert.deepEqual(repo.getTotpState("usr_ana"), {
    enabled: true,
    pending: false,
    recoveryRemaining: 10,
  });

  // El código recién usado ya no vale (anti-replay).
  assert.equal(repo.verifyUserTotp("usr_ana", code), false);
  // Sin 2FA, la verificación no bloquea.
  assert.equal(repo.verifyUserTotp("usr_clara", "000000"), true);

  repo.disableTotp("usr_ana");
  assert.deepEqual(repo.getTotpState("usr_ana"), {
    enabled: false,
    pending: false,
    recoveryRemaining: 0,
  });
});

test("no se puede activar sin generar el secreto", () => {
  assert.throws(() => repo.enableTotp("usr_diego", "123456"), /Genera primero/);
});

test("cambiar la clave de cifrado exige el segundo factor si está activo", async () => {
  const { hashPasswordSync } = await import("../src/lib/password.ts");
  const user = repo.createUser({
    name: "Claves Dos Pasos",
    email: "claves-dos-pasos@wanderbibliothek.test",
    passwordHash: hashPasswordSync("clave-larga-123"),
    city: "Stuttgart",
  });
  const jwk = (seed: string) => ({
    kty: "EC" as const,
    crv: "P-256" as const,
    x: seed.repeat(43).slice(0, 43),
    y: seed.repeat(43).slice(0, 43).replace(/a/g, "b").slice(0, 43),
  });

  await repo.changePublicKey(user.id, jwk("a"));
  const setup = repo.startTotpSetup(user.id);
  repo.enableTotp(user.id, totp.totpCode(setup.secret, totp.totpStep()));

  await assert.rejects(
    () => repo.changePublicKey(user.id, jwk("b"), { password: "clave-larga-123" }),
    (error: unknown) =>
      error instanceof Error &&
      "status" in error &&
      (error as { status: number }).status === 428 &&
      (error as { details?: { totpRequired?: boolean } }).details?.totpRequired === true,
  );

  const code = totp.totpCode(setup.secret, totp.totpStep() + 1);
  const changed = await repo.changePublicKey(user.id, jwk("b"), {
    password: "clave-larga-123",
    code,
  });
  assert.equal(changed.changed, true);
});
