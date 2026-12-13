/**
 * Carga única del artefacto vodozemac y verificación de su integridad.
 *
 * En el navegador se sirve `/vodozemac/vodozemac_wrapper.js` (lo prepara
 * `scripts/vodozemac-assets.ts`). Antes de inicializar el WASM se comprueba su
 * SHA-256 contra `integrity.json`; si no coincide, no se carga.
 *
 * En las pruebas de Node se inyecta el módulo generado con `setVodozemac`.
 */
import reference from "./vodozemac/reference.json";
import { RatchetError, ratchetError } from "./e2e-ratchet";

export type VodKeyPair = { curve25519: string; ed25519: string };

export type VodAccountHandle = {
  free(): void;
  identityKeys(): string;
  sign(message: string): string;
  generateOneTimeKeys(count: number): void;
  oneTimeKeys(): string;
  markKeysAsPublished(): void;
  maxOneTimeKeys(): number;
  storedOneTimeKeyCount(): number;
  pickle(key: string): string;
  createOutboundSession(identityKey: string, oneTimeKey: string): VodSessionHandle;
  createInboundSession(identityKey: string, preKey: string): VodInboundHandle;
};

export type VodSessionHandle = {
  free(): void;
  sessionId(): string;
  encrypt(plaintext: string): string;
  decrypt(type: number, body: string): string;
  pickle(key: string): string;
};

export type VodInboundHandle = {
  free(): void;
  session(): VodSessionHandle;
  takePlaintext(): string;
};

export type VodAccountConstructor = {
  new (): VodAccountHandle;
  fromPickle(pickle: string, key: string): VodAccountHandle;
  fromLibolmPickle(pickle: string, key: string): VodAccountHandle;
};

export type VodSessionConstructor = {
  fromPickle(pickle: string, key: string): VodSessionHandle;
  fromLibolmPickle(pickle: string, key: string): VodSessionHandle;
};

export type VodozemacModule = {
  default?: (moduleOrPath?: BufferSource | WebAssembly.Module) => Promise<unknown>;
  VodAccount: VodAccountConstructor;
  VodSession: VodSessionConstructor;
  verifySignature(signingKey: string, message: string, signature: string): boolean;
};

const ASSET_BASE = "/vodozemac";
const WASM_FILE = "vodozemac_wrapper_bg.wasm";
const JS_FILE = "vodozemac_wrapper.js";
type IntegrityReference = { wasm: string; script: string };

let injected: VodozemacModule | null = null;
let ready: Promise<VodozemacModule> | null = null;
/** Hashes fijados en el bundle, además del manifiesto del mismo origen. */
let pinnedReference: IntegrityReference = reference;

/** Solo para pruebas: sustituye o restaura la referencia fijada. */
export function setVodozemacReference(next: IntegrityReference | null): void {
  pinnedReference = next ?? reference;
}

/** Inyecta el módulo generado en pruebas de Node o en un cargador propio. */
export function setVodozemac(candidate: VodozemacModule | null): void {
  injected = candidate;
  ready = null;
}

async function sha256Hex(bytes: BufferSource): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function loadBrowser(): Promise<VodozemacModule> {
  if (typeof document === "undefined") {
    throw new RatchetError(
      "vodozemac no está inyectado en este entorno; usa setVodozemac en las pruebas.",
      "wasm",
    );
  }
  let manifest: { files?: Record<string, { sha256?: string }> };
  let wasm: ArrayBuffer;
  let script: string;
  try {
    const integrity = await fetch(`${ASSET_BASE}/integrity.json`, { cache: "no-cache" });
    if (!integrity.ok) throw new Error(`integrity.json: ${integrity.status}`);
    manifest = (await integrity.json()) as typeof manifest;
    const [wasmResponse, scriptResponse] = await Promise.all([
      fetch(`${ASSET_BASE}/${WASM_FILE}`, { cache: "no-cache" }),
      fetch(`${ASSET_BASE}/${JS_FILE}`, { cache: "no-cache" }),
    ]);
    if (!wasmResponse.ok) throw new Error(`${WASM_FILE}: ${wasmResponse.status}`);
    if (!scriptResponse.ok) throw new Error(`${JS_FILE}: ${scriptResponse.status}`);
    wasm = await wasmResponse.arrayBuffer();
    script = await scriptResponse.text();
  } catch (error) {
    throw ratchetError(error, "integrity");
  }
  let wasmHash: string;
  let scriptHash: string;
  try {
    [wasmHash, scriptHash] = await Promise.all([
      sha256Hex(wasm),
      sha256Hex(new TextEncoder().encode(script)),
    ]);
  } catch (error) {
    throw ratchetError(error, "integrity");
  }
  if (
    manifest.files?.[WASM_FILE]?.sha256 !== wasmHash ||
    manifest.files?.[JS_FILE]?.sha256 !== scriptHash ||
    wasmHash !== pinnedReference.wasm ||
    scriptHash !== pinnedReference.script
  ) {
    throw new RatchetError(
      "El artefacto de vodozemac no coincide con integrity.json o con la referencia fijada.",
      "integrity",
    );
  }
  let loadedModule: VodozemacModule;
  try {
    // La CSP de producción no permite `blob:` en script-src. Se verifica el
    // contenido y se importa la URL del mismo origen con cache-buster.
    loadedModule = (await import(
      /* webpackIgnore: true */ `${ASSET_BASE}/${JS_FILE}?sha256=${scriptHash}`
    )) as VodozemacModule;
  } catch (error) {
    throw ratchetError(error, "wasm");
  }
  if (typeof loadedModule.default !== "function") {
    throw new RatchetError("El módulo vodozemac no expone init().", "wasm");
  }
  try {
    await loadedModule.default(wasm);
  } catch (error) {
    throw ratchetError(error, "wasm");
  }
  return loadedModule;
}

/** Devuelve el módulo cargado una sola vez. */
export async function initVodozemac(): Promise<VodozemacModule> {
  ready ??= (async () => {
    if (injected) {
      await injected.default?.();
      return injected;
    }
    return loadBrowser();
  })();
  try {
    return await ready;
  } catch (error) {
    ready = null;
    throw error;
  }
}
