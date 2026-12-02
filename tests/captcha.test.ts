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
