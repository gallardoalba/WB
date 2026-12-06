import assert from "node:assert/strict";
import { test } from "node:test";

import {
  MAIL_DELAY_MINUTES,
  mailHealth,
  serviceVerdict,
} from "../src/lib/service-status.ts";

test("el estado del correo separa normal, retrasado y con fallos", () => {
  assert.equal(mailHealth({ failedJobs: 0, overdueMinutes: 0 }), "normal");
  assert.equal(mailHealth({ failedJobs: 0, overdueMinutes: MAIL_DELAY_MINUTES - 1 }), "normal");
  assert.equal(mailHealth({ failedJobs: 0, overdueMinutes: MAIL_DELAY_MINUTES }), "delayed");
  // Un fallo pesa más que un retraso: el correo no está saliendo.
  assert.equal(mailHealth({ failedJobs: 1, overdueMinutes: 0 }), "failing");
});

test("el veredicto público no dice «correcto» si algo falla", () => {
  assert.equal(serviceVerdict({ database: true, mail: "normal" }), "ok");
  assert.equal(serviceVerdict({ database: true, mail: "delayed" }), "warning");
  assert.equal(serviceVerdict({ database: true, mail: "failing" }), "warning");
  assert.equal(serviceVerdict({ database: false, mail: "normal" }), "error");
  // Sin base de datos el estado no puede mejorar por tener el correo al día.
  assert.equal(serviceVerdict({ database: false, mail: "failing" }), "error");
});
