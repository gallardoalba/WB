/**
 * Contrato del backend libolm.
 *
 * El mismo contrato se ejecuta contra vodozemac en `scripts/vodozemac-contract.ts`
 * porque ese artefacto necesita Rust/WASM y no debe bloquear `npm test`.
 */
import "./olm-setup.ts";

import assert from "node:assert/strict";
import { test } from "node:test";

import { libolmBackend } from "../src/lib/e2e-libolm.ts";
import { runRatchetContract } from "../scripts/ratchet-contract.ts";

test("el backend libolm cumple el contrato del ratchet", async () => {
  const checks = await runRatchetContract(libolmBackend);
  if (checks < 15) throw new Error(`El contrato ejecutó solo ${checks} comprobaciones`);
});

test("el backend libolm expone la retirada de OTK de una sesión aceptada", async () => {
  const alice = await libolmBackend.createAccount(2);
  const bob = await libolmBackend.createAccount(2);
  try {
    const bobKeys = bob.identityKeys();
    const oneTimeKey = bob.oneTimeKeys()[0]!;
    const outbound = await libolmBackend.startOutbound(alice, {
      deviceId: "dispositivo",
      identityKey: bobKeys.identityKey,
      signingKey: bobKeys.signingKey,
      signature: "",
      oneTimeKey: { ...oneTimeKey, signature: "" },
    });
    try {
      const first = outbound.encrypt("hola");
      const inbound = await libolmBackend.startInbound(
        bob,
        alice.identityKeys().identityKey,
        first,
      );
      // `startInbound` ya consumió la OTK; una segunda retirada es un error
      // controlado del adaptador, no un fallo silencioso.
      assert.throws(
        () => bob.removeOneTimeKeys(inbound.session),
        (error: unknown) =>
          error instanceof Error && /BAD_MESSAGE_KEY_ID/.test(error.message),
      );
      inbound.session.free();
    } finally {
      outbound.free();
    }
  } finally {
    alice.free();
    bob.free();
  }
});
