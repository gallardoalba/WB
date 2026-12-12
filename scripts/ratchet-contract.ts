/**
 * Contrato compartido de los backends del ratchet.
 *
 * No es una prueba por sí mismo: lo ejecutan `tests/e2e-ratchet.test.ts` con
 * libolm y `scripts/vodozemac-contract.ts` con el WASM de vodozemac.
 */
import assert from "node:assert/strict";

import type {
  DeviceBundle,
  RatchetAccount,
  RatchetBackend,
  RatchetOneTimeKey,
  RatchetSession,
} from "../src/lib/e2e-ratchet.ts";
import { RatchetError } from "../src/lib/e2e-ratchet.ts";

const PICKLE_KEY = "00112233445566778899aabbccddeeff".repeat(2);

function bundle(identityKey: string, signingKey: string, key: RatchetOneTimeKey): DeviceBundle {
  return {
    deviceId: "contract-device",
    identityKey,
    signingKey,
    signature: "",
    oneTimeKey: { ...key, signature: "" },
  };
}

export async function runRatchetContract(backend: RatchetBackend): Promise<number> {
  let checks = 0;
  const ok = (condition: unknown, message: string): void => {
    assert.ok(condition, message);
    checks += 1;
  };
  const equal = <T>(actual: T, expected: T, message: string): void => {
    assert.equal(actual, expected, message);
    checks += 1;
  };
  const throws = (fn: () => unknown, message: string): void => {
    assert.throws(fn, message);
    checks += 1;
  };

  const alice = await backend.createAccount(5);
  const bob = await backend.createAccount(5);
  let aliceSession: RatchetSession | null = null;
  let bobSession: RatchetSession | null = null;
  let restoredAccount: RatchetAccount | null = null;
  let restoredSession: RatchetSession | null = null;
  try {
    const aliceKeys = alice.identityKeys();
    const bobKeys = bob.identityKeys();
    const aliceMessage = "wanderbibliothek:contract:alice";
    equal(
      await backend.verify(aliceMessage, alice.sign(aliceMessage), aliceKeys.signingKey),
      true,
      "la firma del backend se verifica",
    );
    equal(
      await backend.verify(`${aliceMessage}!`, alice.sign(aliceMessage), aliceKeys.signingKey),
      false,
      "una firma alterada no se acepta",
    );
    ok((await backend.oneTimeKeyCapacity()) > 0, "el backend declara capacidad de OTK");
    ok(alice.oneTimeKeys().length > 0, "la cuenta genera OTK");

    const bobOtk = bob.oneTimeKeys()[0]!;
    aliceSession = await backend.startOutbound(alice, bundle(bobKeys.identityKey, bobKeys.signingKey, bobOtk));
    const first = aliceSession.encrypt("hola");
    equal(first.type, 0, "el primer mensaje es pre-key");
    const inbound = await backend.startInbound(bob, aliceKeys.identityKey, first);
    bobSession = inbound.session;
    equal(inbound.plaintext, "hola", "el inicio entrante devuelve el plaintext");
    equal(bobSession.sessionId(), aliceSession.sessionId(), "las dos partes ven el mismo id");

    const reply = bobSession.encrypt("respuesta");
    equal(aliceSession.decrypt(reply.type, reply.body), "respuesta", "la respuesta descifra");

    const second = aliceSession.encrypt("dos ñandú");
    const third = aliceSession.encrypt("tres");
    equal(bobSession.decrypt(third.type, third.body), "tres", "fuera de orden: tercero");
    equal(bobSession.decrypt(second.type, second.body), "dos ñandú", "fuera de orden: segundo");
    throws(() => bobSession!.decrypt(second.type, second.body), "el replay se rechaza");

    const pickle = aliceSession.pickle(PICKLE_KEY);
    restoredSession = await backend.unpickleSession(pickle, PICKLE_KEY);
    const next = bobSession.encrypt("posterior");
    equal(
      restoredSession.decrypt(next.type, next.body),
      "posterior",
      "la sesión restaurada continúa",
    );
    throws(
      () => restoredSession!.decrypt(next.type, next.body),
      "el replay tras restaurar se rechaza",
    );

    const accountPickle = alice.pickle(PICKLE_KEY);
    restoredAccount = await backend.unpickleAccount(accountPickle, PICKLE_KEY);
    equal(restoredAccount.identityKeys().identityKey, aliceKeys.identityKey, "pickle de identidad");
    equal(restoredAccount.sign("mismo"), alice.sign("mismo"), "pickle de firma");

    await assert.rejects(
      () => backend.unpickleAccount("pickle-invalido", PICKLE_KEY),
      (error: unknown) => error instanceof RatchetError && error.kind === "invalid-input",
    );
    checks += 1;

    const dead = await backend.createAccount(1);
    dead.free();
    throws(() => dead.identityKeys(), "usar una cuenta liberada falla");
    dead.free();
    checks += 1;

    for (let index = 0; index < 25; index += 1) {
      const account = await backend.createAccount(1);
      account.free();
    }
    checks += 1;
  } finally {
    restoredSession?.free();
    restoredAccount?.free();
    bobSession?.free();
    aliceSession?.free();
    bob.free();
    alice.free();
  }
  return checks;
}
