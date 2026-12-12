/**
 * Humo de navegador para el artefacto `web` de la envoltura vodozemac.
 *
 * Sirve `pkg-web` en localhost (contexto seguro), verifica el SHA-256 del WASM
 * contra `integrity.json`, y hace un establecimiento Olm completo en los
 * motores indicados por `VODOZEMAC_BROWSERS` (por defecto Chromium, Firefox y
 * WebKit). Así se comprueba `crypto.getRandomValues`, el MIME del `.wasm` y los
 * pickles fuera de Node.
 */
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { createServer, type ServerResponse } from "node:http";
import path from "node:path";

import { chromium, firefox, webkit, type BrowserType } from "@playwright/test";

const root = path.join(process.cwd(), "src", "lib", "vodozemac", "pkg-web");
if (!existsSync(path.join(root, "vodozemac_wrapper.js"))) {
  throw new Error("Falta pkg-web; ejecuta antes npm run vodozemac:build.");
}

const engines = { chromium, firefox, webkit } as const;
type Engine = keyof typeof engines;
const requested = (process.env.VODOZEMAC_BROWSERS ?? "chromium,firefox,webkit")
  .split(",")
  .map((name) => name.trim())
  .filter(Boolean) as Engine[];
if (requested.length === 0) throw new Error("VODOZEMAC_BROWSERS no contiene ningún motor.");
for (const name of requested) {
  if (!(name in engines)) throw new Error(`Motor desconocido en VODOZEMAC_BROWSERS: ${name}`);
}

const mime = new Map([
  [".html", "text/html; charset=utf-8"],
  [".js", "text/javascript; charset=utf-8"],
  [".wasm", "application/wasm"],
  [".json", "application/json; charset=utf-8"],
]);

/**
 * Presupuestos de regresión (A23), no objetivos de servicio.
 *
 * Son deliberadamente amplios: atrapan una caída catastrófica de rendimiento o
 * una página que no inicializa, sin fallar por la variabilidad del runner. El
 * p95 se mide sobre 20 mensajes por motor.
 */
const BUDGETS: Record<string, number> = {
  initMs: 2_000,
  encryptP95Ms: 200,
  decryptP95Ms: 200,
};

const html = `<!doctype html>
<meta charset="utf-8">
<title>vodozemac C1 smoke</title>
<script type="module">
  try {
    const sha256 = async (bytes) => {
      const digest = await crypto.subtle.digest("SHA-256", bytes);
      return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
    };
    const manifest = await (await fetch("/integrity.json")).json();
    const wasm = await (await fetch("/vodozemac_wrapper_bg.wasm")).arrayBuffer();
    const jsText = await (await fetch("/vodozemac_wrapper.js")).text();
    if ((await sha256(wasm)) !== manifest.files["vodozemac_wrapper_bg.wasm"].sha256) {
      throw new Error("integridad del WASM");
    }
    if ((await sha256(new TextEncoder().encode(jsText))) !== manifest.files["vodozemac_wrapper.js"].sha256) {
      throw new Error("integridad del JS");
    }
    const moduleUrl = URL.createObjectURL(new Blob([jsText], { type: "text/javascript" }));
    const module = await import(moduleUrl);
    URL.revokeObjectURL(moduleUrl);
    const init = module.default;
    const VodAccount = module.VodAccount;
    const verifySignature = module.verifySignature;
    const timings = {};
    const t0 = performance.now();
    await init(wasm);
    timings.initMs = performance.now() - t0;
    const alice = new VodAccount();
    const bob = new VodAccount();
    bob.generateOneTimeKeys(1);
    const aliceKeys = JSON.parse(alice.identityKeys());
    const bobKeys = JSON.parse(bob.identityKeys());
    const otk = Object.values(JSON.parse(bob.oneTimeKeys()))[0];
    if (!verifySignature(aliceKeys.ed25519, "browser", alice.sign("browser"))) {
      throw new Error("firma Ed25519");
    }
    try {
      alice.generateOneTimeKeys(51);
      throw new Error("se aceptó un número de OTK fuera de límite");
    } catch (error) {
      if (error.code !== "resource-limit") throw error;
    }
    const session = alice.createOutboundSession(bobKeys.curve25519, otk);
    const tEncrypt = performance.now();
    const first = JSON.parse(session.encrypt("hola"));
    timings.encryptMs = performance.now() - tEncrypt;
    if (first.type !== 0) throw new Error("pre-key esperado");
    const inbound = bob.createInboundSession(aliceKeys.curve25519, first.body);
    if (inbound.takePlaintext() !== "hola") throw new Error("plaintext");
    const bobSession = inbound.session();
    const reply = JSON.parse(bobSession.encrypt("respuesta"));
    const tDecrypt = performance.now();
    if (session.decrypt(reply.type, reply.body) !== "respuesta") throw new Error("respuesta");
    timings.decryptMs = performance.now() - tDecrypt;
    const encryptSamples = [];
    const decryptSamples = [];
    for (let i = 0; i < 20; i += 1) {
      const startEncrypt = performance.now();
      const normal = JSON.parse(session.encrypt("m" + i));
      encryptSamples.push(performance.now() - startEncrypt);
      const startDecrypt = performance.now();
      if (bobSession.decrypt(normal.type, normal.body) !== "m" + i) throw new Error("normal");
      decryptSamples.push(performance.now() - startDecrypt);
    }
    const p95 = (values) => {
      const sorted = [...values].sort((a, b) => a - b);
      return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))];
    };
    timings.encryptP95Ms = p95(encryptSamples);
    timings.decryptP95Ms = p95(decryptSamples);
    const pickle = alice.pickle("00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff");
    const restored = VodAccount.fromPickle(
      pickle,
      "00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff",
    );
    if (restored.identityKeys() !== alice.identityKeys()) throw new Error("pickle");
    globalThis.__vodozemacSmoke = { ok: true, timings };
  } catch (error) {
    globalThis.__vodozemacSmoke = { ok: false, error: String(error) };
  }
</script>`;

async function smoke(name: Engine, browserType: BrowserType, url: string): Promise<void> {
  const browser = await browserType.launch({ headless: true });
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
    const result = (await handle.jsonValue()) as {
      ok: boolean;
      error?: string;
      timings?: Record<string, number>;
    };
    if (!result.ok) throw new Error(`${name}: ${result.error ?? "humo falló"}`);
    if (result.timings) {
      for (const [metric, budget] of Object.entries(BUDGETS)) {
        const value = result.timings[metric];
        if (typeof value !== "number" || value > budget) {
          throw new Error(`${name}: ${metric}=${String(value)} supera el presupuesto ${budget} ms`);
        }
      }
      console.log(`ok - timings ${name}`, result.timings);
    }
  } finally {
    await browser.close();
  }
}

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

  try {
    for (const name of requested) {
      await smoke(name, engines[name], url);
      console.log(`ok - vodozemac browser smoke ${name} (${url})`);
    }
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
