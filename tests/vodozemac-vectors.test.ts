/**
 * Corpus C1 de vectores públicos generado con libolm.
 *
 * No prueba la envoltura (eso lo hace `npm run vodozemac:interop`), sino que el
 * formato canónico y las firmas de referencia no cambian sin que nadie lo vea.
 * Al no contener claves privadas, puede revisarse y usarse en CI.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";

import Olm from "@matrix-org/olm";

import { bundleMessage, oneTimeKeyMessage } from "../src/lib/e2e-v2-format.ts";

type Vector = {
  version: number;
  source: string;
  note: string;
  bundle: {
    deviceId: string;
    identityKey: string;
    signingKey: string;
    message: string;
    signature: string;
  };
  oneTimeKey: {
    deviceId: string;
    keyId: string;
    key: string;
    message: string;
    signature: string;
  };
};

const vectors = JSON.parse(
  readFileSync(path.join(process.cwd(), "tests", "fixtures", "vodozemac-vectors.json"), "utf8"),
) as Vector;

test("el corpus público no contiene claves privadas ni material de pickle", () => {
  assert.equal(vectors.version, 1);
  assert.match(vectors.source, /^libolm /);
  assert.match(vectors.note, /públicos/i);
  const serialized = JSON.stringify(vectors);
  assert.doesNotMatch(serialized, /private|secret|pickle|unpickle/i);

  for (const key of [
    vectors.bundle.identityKey,
    vectors.bundle.signingKey,
    vectors.oneTimeKey.key,
  ]) {
    assert.match(key, /^[A-Za-z0-9+/]{43}$/, "las claves van en base64 sin relleno");
  }
});

test("el formato canónico coincide byte a byte con el corpus", () => {
  assert.equal(
    vectors.bundle.message,
    bundleMessage(
      vectors.bundle.deviceId,
      vectors.bundle.identityKey,
      vectors.bundle.signingKey,
    ),
  );
  assert.equal(
    vectors.oneTimeKey.message,
    oneTimeKeyMessage(
      vectors.oneTimeKey.deviceId,
      vectors.oneTimeKey.keyId,
      vectors.oneTimeKey.key,
    ),
  );
});

test("libolm verifica las firmas del corpus y rechaza una manipulación", async () => {
  await Olm.init();
  const utility = new Olm.Utility();
  try {
    utility.ed25519_verify(
      vectors.bundle.signingKey,
      vectors.bundle.message,
      vectors.bundle.signature,
    );
    utility.ed25519_verify(
      vectors.bundle.signingKey,
      vectors.oneTimeKey.message,
      vectors.oneTimeKey.signature,
    );
    assert.throws(() =>
      utility.ed25519_verify(
        vectors.bundle.signingKey,
        `${vectors.bundle.message}|alterado`,
        vectors.bundle.signature,
      ),
    );
    assert.throws(() =>
      utility.ed25519_verify(
        vectors.bundle.signingKey,
        vectors.bundle.message,
        vectors.oneTimeKey.signature,
      ),
    );
  } finally {
    utility.free();
  }
});
