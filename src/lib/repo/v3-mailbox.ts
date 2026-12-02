/**
 * Almacenamiento de buzones opacos del protocolo v3.
 *
 * Estas funciones son deliberadamente internas: no hay ruta HTTP que las
 * exponga todavía. La autenticación de lectura, los tokens de un solo uso y el
 * transporte anónimo son fases posteriores; sin ellos, un endpoint de buzón
 * sería un identificador-capacidad sin control de abuso.
 *
 * Lo que fija esta capa:
 *
 * - El servidor guarda un id de buzón y sobres cifrados, nada más.
 * - No hay `user_id`, `sender_id`, `recipient_id` ni `device_id` en las tablas.
 * - El cliente deriva el id con `deriveV3MailboxId()`; el servidor solo valida
 *   su forma y su tamaño.
 */
import { randomUUID } from "node:crypto";
import { getDb } from "../db";
import { ApiError } from "../errors";
import { isV3MailboxId } from "../e2e-v3-mailbox";

export const V3_MAILBOX_TTL_MS = 30 * 24 * 60 * 60 * 1000;
export const V3_ENVELOPE_MAX_BYTES = 64 * 1024;
export const V3_ENVELOPE_IV_BYTES = 12;
export const V3_MAILBOX_MAX_FETCH = 100;

export type V3MailboxEnvelope = {
  id: string;
  /** Posición de inserción; sirve de desempate estable para el cursor. */
  seq: number;
  mailboxId: string;
  ciphertext: Buffer;
  iv: Buffer;
  size: number;
  createdAt: string;
  expiresAt: string;
};

export type AppendV3EnvelopeInput = {
  mailboxId: string;
  epoch: number;
  ciphertext: Uint8Array;
  iv: Uint8Array;
  now?: Date;
  ttlMs?: number;
};

function bad(message: string): never {
  throw new ApiError(400, message);
}

function assertMailboxId(mailboxId: string): void {
  if (!isV3MailboxId(mailboxId)) bad("El identificador de buzón no es válido.");
}

function assertEpoch(epoch: number): void {
  if (!Number.isSafeInteger(epoch) || epoch < 0) bad("La época del buzón no es válida.");
}

function expiry(now: Date, ttlMs: number): string {
  if (!Number.isSafeInteger(ttlMs) || ttlMs <= 0) bad("La caducidad del buzón no es válida.");
  return new Date(now.getTime() + ttlMs).toISOString();
}

/**
 * Crea el buzón o renueva su caducidad. No hay propietario: el id es la
 * capacidad que el cliente mantiene en su estado local.
 */
export function ensureV3Mailbox(
  mailboxId: string,
  epoch: number,
  options: { now?: Date; ttlMs?: number } = {},
): void {
  assertMailboxId(mailboxId);
  assertEpoch(epoch);
  const now = options.now ?? new Date();
  const expiresAt = expiry(now, options.ttlMs ?? V3_MAILBOX_TTL_MS);
  getDb()
    .prepare(
      `INSERT INTO v3_mailboxes (id, epoch, created_at, expires_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET expires_at = excluded.expires_at`,
    )
    .run(mailboxId, epoch, now.toISOString(), expiresAt);
}

/**
 * Añade un sobre a un buzón. El contenido ya viene cifrado por el cliente; el
 * servidor no intenta interpretarlo ni conoce a sus participantes.
 */
export function appendV3Envelope(input: AppendV3EnvelopeInput): V3MailboxEnvelope {
  const now = input.now ?? new Date();
  const ciphertext = Buffer.from(input.ciphertext);
  const iv = Buffer.from(input.iv);
  if (ciphertext.length === 0 || ciphertext.length > V3_ENVELOPE_MAX_BYTES) {
    bad("El sobre supera el tamaño permitido.");
  }
  if (iv.length !== V3_ENVELOPE_IV_BYTES) bad("El vector de inicialización no es válido.");

  const db = getDb();
  const id = randomUUID();
  const createdAt = now.toISOString();
  const expiresAt = expiry(now, input.ttlMs ?? V3_MAILBOX_TTL_MS);

  let seq = 0;
  db.transaction(() => {
    ensureV3Mailbox(input.mailboxId, input.epoch, { now, ttlMs: input.ttlMs });
    const result = db
      .prepare(
        `INSERT INTO v3_mailbox_envelopes
           (id, mailbox_id, ciphertext, iv, size, created_at, expires_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(id, input.mailboxId, ciphertext, iv, ciphertext.length, createdAt, expiresAt);
    seq = Number(result.lastInsertRowid);
  })();

  return {
    id,
    seq,
    mailboxId: input.mailboxId,
    ciphertext,
    iv,
    size: ciphertext.length,
    createdAt,
    expiresAt,
  };
}

/** Devuelve los sobres vigentes de un buzón, en orden de llegada. */
export function listV3Envelopes(
  mailboxId: string,
  options: { after?: { createdAt: string; seq: number }; limit?: number; now?: Date } = {},
): V3MailboxEnvelope[] {
  assertMailboxId(mailboxId);
  const now = options.now ?? new Date();
  const limit = Math.max(1, Math.min(V3_MAILBOX_MAX_FETCH, options.limit ?? V3_MAILBOX_MAX_FETCH));
  const after = options.after ?? null;
  const rows = getDb()
    .prepare(
      `SELECT rowid AS seq, id, mailbox_id, ciphertext, iv, size, created_at, expires_at
         FROM v3_mailbox_envelopes
        WHERE mailbox_id = ? AND expires_at > ?
          AND (? IS NULL OR created_at > ? OR (created_at = ? AND rowid > ?))
        ORDER BY created_at ASC, rowid ASC
        LIMIT ?`,
    )
    .all(
      mailboxId,
      now.toISOString(),
      after?.createdAt ?? null,
      after?.createdAt ?? null,
      after?.createdAt ?? null,
      after?.seq ?? null,
      limit,
    ) as {
    seq: number;
    id: string;
    mailbox_id: string;
    ciphertext: Buffer;
    iv: Buffer;
    size: number;
    created_at: string;
    expires_at: string;
  }[];

  return rows.map((row) => ({
    id: row.id,
    seq: row.seq,
    mailboxId: row.mailbox_id,
    ciphertext: row.ciphertext,
    iv: row.iv,
    size: row.size,
    createdAt: row.created_at,
    expiresAt: row.expires_at,
  }));
}

/** Borra un sobre de su buzón. No toca sobres de otros buzones. */
export function deleteV3Envelope(mailboxId: string, envelopeId: string): boolean {
  assertMailboxId(mailboxId);
  return (
    getDb()
      .prepare("DELETE FROM v3_mailbox_envelopes WHERE mailbox_id = ? AND id = ?")
      .run(mailboxId, envelopeId).changes > 0
  );
}

/** Purga buzones caducados; los sobres caen por la clave foránea. */
export function purgeExpiredV3Mailboxes(now: Date = new Date()): number {
  return getDb()
    .prepare("DELETE FROM v3_mailboxes WHERE expires_at <= ?")
    .run(now.toISOString()).changes;
}
