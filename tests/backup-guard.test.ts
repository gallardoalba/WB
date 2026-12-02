import assert from "node:assert/strict";
import { test } from "node:test";

import { assertBackupKeyConfigured } from "../scripts/backup.ts";

test("en producción no se permite una copia sin cifrar", () => {
  assert.throws(
    () => assertBackupKeyConfigured({ NODE_ENV: "production" }),
    /WANDERBIBLIOTHEK_BACKUP_KEY es obligatoria/,
  );
  assert.throws(
    () => assertBackupKeyConfigured({ NODE_ENV: "production", WANDERBIBLIOTHEK_BACKUP_KEY: "" }),
    /WANDERBIBLIOTHEK_BACKUP_KEY es obligatoria/,
  );
});

test("con clave en producción y sin exigencia en desarrollo se permite", () => {
  assert.doesNotThrow(() =>
    assertBackupKeyConfigured({
      NODE_ENV: "production",
      WANDERBIBLIOTHEK_BACKUP_KEY: "ab".repeat(32),
    }),
  );
  assert.doesNotThrow(() => assertBackupKeyConfigured({ NODE_ENV: "development" }));
});
