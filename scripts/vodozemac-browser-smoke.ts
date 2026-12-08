/**
 * Humo de navegador para el artefacto `web` de la envoltura vodozemac.
 *
 * Sirve `pkg-web` en localhost (contexto seguro), carga el módulo ESM en
 * Chromium y hace un establecimiento Olm completo. Así se comprueba que el
 * `getrandom` de WASM usa `crypto.getRandomValues`, que el `.wasm` se sirve con
 * el MIME correcto y que los pickles funcionan fuera de Node.
 */
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { createServer, type ServerResponse } from "node:http";
import path from "node:path";

import { chromium } from "@playwright/test";

const root = path.join(process.cwd(), "src", "lib", "vodozemac", "pkg-web");
if (!existsSync(path.join(root, "vodozemac_wrapper.js"))) {
  throw new Error("Falta pkg-web; ejecuta antes npm run vodozemac:build.");
}

const mime = new Map([
  [".html", "text/html; charset=utf-8"],
  [".js", "text/javascript; charset=utf-8"],
  [".wasm", "application/wasm"],
  [".json", "application/json; charset=utf-8"],
]);

const html = `<!doctype html>
<meta charset="utf-8">
<title>vodozemac C1 smoke</title>
<script type="module">
  import init, { VodAccount, verifySignature } from "/vodozemac_wrapper.js";
  globalThis.__vodozemacSmoke = { ok: false, error: "sin ejecutar" };
  try {
    await init();
    const alice = new VodAccount();
    const bob = new VodAccount();
    bob.generateOneTimeKeys(1);
    const aliceKeys = JSON.parse(alice.identityKeys());
    const bobKeys = JSON.parse(bob.identityKeys());
    const otk = Object.values(JSON.parse(bob.oneTimeKeys()))[0];
    if (!verifySignature(aliceKeys.ed25519, "browser", alice.sign("browser"))) {
      throw new Error("firma Ed25519");
    }
    const session = alice.createOutboundSession(bobKeys.curve25519, otk);
    const first = JSON.parse(session.encrypt("hola"));
    if (first.type !== 0) throw new Error("pre-key esperado");
    const inbound = bob.createInboundSession(aliceKeys.curve25519, first.body);
    if (inbound.plaintext() !== "hola") throw new Error("plaintext");
    const reply = JSON.parse(inbound.session().encrypt("respuesta"));
    if (session.decrypt(reply.type, reply.body) !== "respuesta") throw new Error("respuesta");
    const pickle = alice.pickle("browser-pickle-key");
    const restored = VodAccount.fromPickle(pickle, "browser-pickle-key");
    if (restored.identityKeys() !== alice.identityKeys()) throw new Error("pickle");
    globalThis.__vodozemacSmoke = { ok: true };
  } catch (error) {
    globalThis.__vodozemacSmoke = { ok: false, error: String(error) };
  }
</script>`;

async function main(): Promise<void> {
  const server = createServer(async (request, response: ServerResponse) => {
    const url = new URL(request.url ?? "/", "http://127.0.0.1");
    if (url.pathname === "/") {
      response.writeHead(200, { "content-type": mime.get(".html")! });
      response.end(html);
      return;
    }
    const file = path.join(root, path.normalize(url.pathname).replace(/^[/\\]+/, ""));
    if (!file.startsWith(root) || !existsSync(file)) {
      response.writeHead(404);
      response.end("not found");
      return;
    }
    response.writeHead(200, {
      "content-type": mime.get(path.extname(file)) ?? "application/octet-stream",
    });
    response.end(await readFile(file));
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve());
  });
  const address = server.address();
  if (!address || typeof address === "string") {
    server.close();
    throw new Error("El servidor no tomó un puerto.");
  }
  const url = `http://127.0.0.1:${address.port}/`;

  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage();
    await page.goto(url);
    const handle = await page.waitForFunction(
      () =>
        (
          globalThis as unknown as {
            __vodozemacSmoke?: { ok: boolean; error?: string };
          }
        ).__vodozemacSmoke,
    );
    const result = (await handle.jsonValue()) as { ok: boolean; error?: string };
    if (!result.ok) throw new Error(result.error ?? "humo del navegador falló");
    console.log(`ok - vodozemac browser smoke (${url})`);
  } finally {
    await browser.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
