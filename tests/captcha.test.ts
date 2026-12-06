import assert from "node:assert/strict";
import { test } from "node:test";

import {
  assertHuman,
  issueHumanChallenge,
  verifyHumanChallenge,
} from "../src/lib/captcha.ts";

test("el reto de tiempo va firmado y rechaza una marca manipulada", () => {
  const issued = issueHumanChallenge(1_700_000_000_000);
  assert.equal(verifyHumanChallenge(issued), 1_700_000_000_000);

  const [ts] = issued.split(".");
  const manipulado = `${Number(ts) - 60_000}.${issued.split(".")[1]}`;
  assert.equal(verifyHumanChallenge(manipulado), null);

  assert.equal(verifyHumanChallenge("no-es-un-reto"), null);
});

test("el registro acepta un reto firmado con la espera cumplida", async () => {
  await assertHuman({ challenge: issueHumanChallenge(Date.now() - 5_000) });
});

test("el registro rechaza un reto instantáneo o manipulado", async () => {
  await assert.rejects(
    () => assertHuman({ challenge: issueHumanChallenge(Date.now()) }),
    /Espera un momento/,
  );
  await assert.rejects(
    () => assertHuman({ challenge: "1700000000000.firma-falsa" }),
    /Vuelve a enviar/,
  );
});

test("Turnstile no recibe la IP del cliente", async () => {
  const previousSecret = process.env.TURNSTILE_SECRET;
  const previousUrl = process.env.NEXT_PUBLIC_SITE_URL;
  process.env.TURNSTILE_SECRET = "secreto-de-prueba";
  process.env.NEXT_PUBLIC_SITE_URL = "https://wanderbibliothek.test";
  const originalFetch = globalThis.fetch;
  let body = "";
  globalThis.fetch = (async (_input, init) => {
    body = init?.body ? String(init.body) : "";
    return new Response(JSON.stringify({ success: true, hostname: "wanderbibliothek.test" }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  }) as typeof fetch;
  try {
    await assertHuman({ token: "token-de-turnstile" });
    assert.equal(body.includes("remoteip"), false, "no se envía la IP a Cloudflare");
    assert.match(body, /response=token-de-turnstile/);
  } finally {
    globalThis.fetch = originalFetch;
    if (previousSecret === undefined) delete process.env.TURNSTILE_SECRET;
    else process.env.TURNSTILE_SECRET = previousSecret;
    if (previousUrl === undefined) delete process.env.NEXT_PUBLIC_SITE_URL;
    else process.env.NEXT_PUBLIC_SITE_URL = previousUrl;
  }
});
