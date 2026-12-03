import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";

const V1 = Buffer.from("B2PBK1");
const V2_PREFIX = "B2PBK2:";
const KEY_ID_MAX = 64;

type Key = { id: string; key: Buffer };

function parseKey(raw: string, variable: string): Buffer {
  const value = raw.trim();
  const key = /^[a-f0-9]{64}$/i.test(value) ? Buffer.from(value, "hex") : Buffer.from(value, "base64");
  if (key.length !== 32) throw new Error(`${variable} debe tener 32 bytes.`);
  return key;
}

const KEY_ID = /^[A-Za-z0-9._-]{1,64}$/;

function derivedId(key: Buffer): string {
  return createHash("sha256").update(key).digest("hex").slice(0, 12);
}

function assertKeyId(id: string, variable: string): string {
  if (!KEY_ID.test(id)) throw new Error(`${variable} debe ser un id de 1-64 caracteres [A-Za-z0-9._-].`);
  return id;
}

function activeKey(): Key {
  const raw = process.env.WANDERBIBLIOTHEK_BACKUP_KEY?.trim();
  if (!raw) throw new Error("Falta WANDERBIBLIOTHEK_BACKUP_KEY.");
  const key = parseKey(raw, "WANDERBIBLIOTHEK_BACKUP_KEY");
  const explicit = process.env.WANDERBIBLIOTHEK_BACKUP_KEY_ID?.trim();
  return { id: explicit ? assertKeyId(explicit, "WANDERBIBLIOTHEK_BACKUP_KEY_ID") : derivedId(key), key };
}

function oldKeys(): Key[] {
  const raw = process.env.WANDERBIBLIOTHEK_BACKUP_OLD_KEYS?.trim();
  if (!raw) return [];
  return raw
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean)
    .map((entry) => {
      const separator = entry.indexOf(":");
      const explicit = separator > 0 ? entry.slice(0, separator) : "";
      const key = parseKey(separator > 0 ? entry.slice(separator + 1) : entry, "WANDERBIBLIOTHEK_BACKUP_OLD_KEYS");
      return { id: explicit ? assertKeyId(explicit, "WANDERBIBLIOTHEK_BACKUP_KEY_ID") : derivedId(key), key };
    });
}

/** Valida la clave activa (y las antiguas, si existen) antes de crear la copia. */
export function validateBackupKey(): void {
  activeKey();
  oldKeys();
}

/**
 * Cifra una copia con AES-256-GCM.
 *
 * Formato actual: `B2PBK2:<keyId>:` + iv(12) + tag(16) + ciphertext.
 * El id permite rotar la clave sin perder las copias anteriores: la clave nueva
 * cifra las nuevas y `WANDERBIBLIOTHEK_BACKUP_OLD_KEYS` permite leer las viejas.
 */
export function encryptBackup(source: string, destination: string): void {
  const active = activeKey();
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", active.key, iv);
  const plaintext = readFileSync(source);
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const header = Buffer.from(`${V2_PREFIX}${active.id}:`, "utf8");
  writeFileSync(
    destination,
    Buffer.concat([header, iv, cipher.getAuthTag(), ciphertext]),
    { mode: 0o600 },
  );
}

function decryptWith(key: Buffer, iv: Buffer, tag: Buffer, data: Buffer): Buffer {
  const decipher = createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(data), decipher.final()]);
}

export function decryptBackup(source: string, destination: string): void {
  const payload = readFileSync(source);

  if (payload.subarray(0, V2_PREFIX.length).toString("ascii") === V2_PREFIX) {
    const headerEnd = payload.indexOf(0x3a, V2_PREFIX.length);
    if (headerEnd < 0 || headerEnd - V2_PREFIX.length > KEY_ID_MAX) {
      throw new Error("El fichero no es una copia cifrada de Wanderbibliothek.");
    }
    const id = payload.subarray(V2_PREFIX.length, headerEnd).toString("utf8");
    const key = [activeKey(), ...oldKeys()].find((candidate) => candidate.id === id);
    if (!key) {
      throw new Error(
        `No se puede descifrar: falta la clave de backup con id ${id} en WANDERBIBLIOTHEK_BACKUP_OLD_KEYS.`,
      );
    }
    const start = headerEnd + 1;
    const iv = payload.subarray(start, start + 12);
    const tag = payload.subarray(start + 12, start + 28);
    const data = payload.subarray(start + 28);
    writeFileSync(destination, decryptWith(key.key, iv, tag, data), { mode: 0o600 });
    return;
  }

  if (!payload.subarray(0, V1.length).equals(V1)) {
    throw new Error("El fichero no es una copia cifrada de Wanderbibliothek.");
  }
  const iv = payload.subarray(V1.length, V1.length + 12);
  const tag = payload.subarray(V1.length + 12, V1.length + 28);
  const data = payload.subarray(V1.length + 28);
  // Formato antiguo sin id: se prueba la activa y después las antiguas.
  let lastError: unknown;
  for (const candidate of [activeKey(), ...oldKeys()]) {
    try {
      writeFileSync(destination, decryptWith(candidate.key, iv, tag, data), { mode: 0o600 });
      return;
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError ?? new Error("No se pudo descifrar la copia.");
}
