/**
 * Genera el corpus público de vectores C1 con libolm.
 *
 * El corpus no contiene claves privadas: solo claves públicas, mensajes
 * canónicos y firmas. La prueba `tests/vodozemac-vectors.test.ts` lo valida en
 * CI con libolm; `scripts/vodozemac-interop.ts` comprueba que la envoltura
 * vodozemac acepta las mismas firmas.
 *
 * No se ejecuta en cada test: se regenera a mano cuando cambia el formato v2.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

import Olm from "@matrix-org/olm";

import { bundleMessage, oneTimeKeyMessage } from "../src/lib/e2e-v2-format.ts";

Olm.init().then(() => {
  const account = new Olm.Account();
  try {
    account.create();
    account.generate_one_time_keys(1);

    const keys = JSON.parse(account.identity_keys()) as {
      curve25519: string;
      ed25519: string;
    };
    const oneTimeKeys = JSON.parse(account.one_time_keys()) as {
      curve25519: Record<string, string>;
    };
    const [keyId, key] = Object.entries(oneTimeKeys.curve25519)[0] ?? [];
    if (!keyId || !key) throw new Error("libolm no generó una clave de un solo uso");

    const deviceId = "c1-vector-device";
    const bundle = bundleMessage(deviceId, keys.curve25519, keys.ed25519);
    const oneTime = oneTimeKeyMessage(deviceId, keyId, key);

    const vectors = {
      version: 1,
      source: `libolm ${Olm.get_library_version().join(".")} (@matrix-org/olm)`,
      note: "Vectores públicos de formato; no contienen claves privadas.",
      bundle: {
        deviceId,
        identityKey: keys.curve25519,
        signingKey: keys.ed25519,
        message: bundle,
        signature: account.sign(bundle),
      },
      oneTimeKey: {
        deviceId,
        keyId,
        key,
        message: oneTime,
        signature: account.sign(oneTime),
      },
    };

    const file = path.join(process.cwd(), "tests", "fixtures", "vodozemac-vectors.json");
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, `${JSON.stringify(vectors, null, 2)}\n`);
    console.log(`Vectores escritos en ${file}`);
  } finally {
    account.free();
  }
}).catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
