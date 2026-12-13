/**
 * Carga del artefacto vodozemac en el navegador: la verificación de integridad
 * debe fallar cerrada. Se simula `document` y `fetch` para probar el camino de
 * `loadBrowser` sin un navegador real.
 */
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";

import { RatchetError } from "../src/lib/e2e-ratchet.ts";
import {
  initVodozemac,
  setVodozemac,
  setVodozemacReference,
  type VodozemacModule,
} from "../src/lib/vodozemac-runtime.ts";

const originalDocument = Object.getOwnPropertyDescriptor(globalThis, "document");
const originalFetch = globalThis.fetch;

afterEach(() => {
  setVodozemac(null);
  setVodozemacReference(null);
  if (originalDocument) Object.defineProperty(globalThis, "document", originalDocument);
  else delete (globalThis as { document?: unknown }).document;
  globalThis.fetch = originalFetch;
});

async function sha256(bytes: Uint8Array<ArrayBuffer>): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function browser(): void {
  Object.defineProperty(globalThis, "document", { value: {}, configurable: true });
}

const WASM = new Uint8Array([1, 2, 3, 4]);
const SCRIPT = 'export default function init(){ return Promise.resolve(); }';

async function serve(overrides: { wasmHash?: string; scriptHash?: string } = {}): Promise<void> {
  setVodozemacReference({
    wasm: await sha256(WASM),
    script: await sha256(new TextEncoder().encode(SCRIPT)),
  });
  globalThis.fetch = (async (input: string | URL | Request) => {
    const url = String(input);
    if (url.endsWith("/integrity.json")) {
      const wasmHash = overrides.wasmHash ?? (await sha256(WASM));
      const scriptHash =
        overrides.scriptHash ?? (await sha256(new TextEncoder().encode(SCRIPT)));
      return new Response(
        JSON.stringify({
          files: {
            "vodozemac_wrapper_bg.wasm": { sha256: wasmHash },
            "vodozemac_wrapper.js": { sha256: scriptHash },
          },
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }
    if (url.endsWith(".wasm")) return new Response(WASM);
    return new Response(SCRIPT, {
      status: 200,
      headers: { "content-type": "text/javascript" },
    });
  }) as typeof fetch;
}

test("un JS alterado no se carga aunque el WASM coincida", async () => {
  browser();
  setVodozemac(null);
  await serve({ scriptHash: "0".repeat(64) });

  await assert.rejects(
    () => initVodozemac(),
    (error: unknown) => error instanceof RatchetError && error.kind === "integrity",
  );
});

test("un WASM alterado no se carga", async () => {
  browser();
  setVodozemac(null);
  await serve({ wasmHash: "f".repeat(64) });

  await assert.rejects(
    () => initVodozemac(),
    (error: unknown) => error instanceof RatchetError && error.kind === "integrity",
  );
});

test("un artefacto válido para el manifiesto pero distinto de la referencia fijada no carga", async () => {
  browser();
  setVodozemac(null);
  await serve();
  setVodozemacReference({ wasm: "0".repeat(64), script: "0".repeat(64) });

  await assert.rejects(
    () => initVodozemac(),
    (error: unknown) => error instanceof RatchetError && error.kind === "integrity",
  );
});

test("si falta el manifiesto o falla la red, no se inventa el artefacto", async () => {
  browser();
  setVodozemac(null);
  globalThis.fetch = (async () => {
    throw new Error("sin red");
  }) as typeof fetch;

  await assert.rejects(
    () => initVodozemac(),
    (error: unknown) => error instanceof RatchetError && error.kind === "integrity",
  );
});


test("un módulo inyectado se inicializa sin navegador", async () => {
  let initialized = false;
  const injected = {
    async default() {
      initialized = true;
    },
    VodAccount: class {},
    VodSession: class {},
    verifySignature: () => true,
  } as unknown as VodozemacModule;
  setVodozemac(injected);

  const loaded = await initVodozemac();
  assert.equal(initialized, true);
  assert.equal(loaded, injected);
});

test("sin navegador ni módulo inyectado falla cerrado", async () => {
  setVodozemac(null);
  delete (globalThis as { document?: unknown }).document;
  await assert.rejects(
    () => initVodozemac(),
    (error: unknown) => error instanceof RatchetError && error.kind === "wasm",
  );
});
