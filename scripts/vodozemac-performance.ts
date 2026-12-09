/**
 * Medición interna de latencias del wrapper (Node).
 *
 * No sustituye a los presupuestos de navegador de A23; deja una referencia
 * reproducible para detectar regresiones mientras C2.6 no tenga la medición
 * p95 en los motores mínimos.
 */
import assert from "node:assert/strict";
import { createRequire } from "node:module";

import { setVodozemac, type VodozemacModule } from "../src/lib/vodozemac-runtime.ts";

const require = createRequire(import.meta.url);
const wrapper = require("../src/lib/vodozemac/pkg-node/vodozemac_wrapper.js") as VodozemacModule;
setVodozemac(wrapper);

function p95(values: number[]): number {
  const sorted = [...values].sort((left, right) => left - right);
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))] ?? 0;
}

const start = performance.now();
const alice = new wrapper.VodAccount();
const bob = new wrapper.VodAccount();
bob.generateOneTimeKeys(1);
const aliceKeys = JSON.parse(alice.identityKeys()) as { curve25519: string; ed25519: string };
const bobKeys = JSON.parse(bob.identityKeys()) as { curve25519: string; ed25519: string };
const otk = Object.values(JSON.parse(bob.oneTimeKeys()) as Record<string, string>)[0]!;
const session = alice.createOutboundSession(bobKeys.curve25519, otk);
const first = JSON.parse(session.encrypt("inicio")) as { type: number; body: string };
const inbound = bob.createInboundSession(aliceKeys.curve25519, first.body);
inbound.takePlaintext();
const bobSession = inbound.session();
const setup = performance.now() - start;

const encrypt: number[] = [];
const decrypt: number[] = [];
for (let index = 0; index < 100; index += 1) {
  const before = performance.now();
  const message = JSON.parse(session.encrypt(`m${index}`)) as { type: number; body: string };
  encrypt.push(performance.now() - before);
  const beforeDecrypt = performance.now();
  const text = bobSession.decrypt(message.type, message.body);
  decrypt.push(performance.now() - beforeDecrypt);
  assert.equal(text, `m${index}`);
}

alice.free();
bob.free();
session.free();
bobSession.free();
console.log(
  JSON.stringify(
    {
      setupMs: Number(setup.toFixed(3)),
      encryptP95Ms: Number(p95(encrypt).toFixed(3)),
      decryptP95Ms: Number(p95(decrypt).toFixed(3)),
      samples: encrypt.length,
    },
    null,
    2,
  ),
);
