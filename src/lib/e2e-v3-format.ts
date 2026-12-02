/**
 * Formato canónico del sobre v3 y del remitente sellado.
 *
 * Este módulo no cifra ni firma: define exactamente lo que se firma, cómo se
 * codifica el sobre opaco y qué se acepta al leerlo. Lo usan el cliente y las
 * pruebas; el servidor solo mueve bytes y nunca interpreta este contenido.
 *
 * El remitente va **dentro** del ciphertext. El servidor no recibe un
 * `sender_id`, una clave de dispositivo ni el hilo: solo el buzón, el tamaño y
 * la fecha de depósito.
 */
import { isV3MailboxId } from "./e2e-v3-mailbox";

export const V3_ENVELOPE_VERSION = 3;
export const V3_ENVELOPE_MAX_BYTES = 64 * 1024;
/** Tope del texto antes de firmar; deja margen para base64 y libolm. */
export const V3_TEXT_MAX_BYTES = 32 * 1024;
/** Tope del mensaje canónico que recibe libolm; su verificador falla cerca de 64 KiB. */
export const V3_SIGNED_MESSAGE_MAX_BYTES = 32 * 1024;
export const V3_CONVERSATION_MAX_BYTES = 1024;
export const V3_DEVICE_MAX_BYTES = 256;
export const V3_KEY_MAX_BYTES = 256;
export const V3_SIGNATURE_MAX_BYTES = 512;
export const V3_PADDING_BLOCK = 256;
export const V3_REPLAY_WINDOW = 256;
export const V3_SEALED_SENDER_PREFIX = "wanderbibliothek:v3:sealed";

/** Identidad pública que el remitente pone dentro del sobre. */
export type V3SenderIdentity = {
  deviceId: string;
  identityKey: string;
  signingKey: string;
};

/** Contenido ya descifrado de un sobre v3. */
export type V3SealedPayload = {
  v: typeof V3_ENVELOPE_VERSION;
  mailboxId: string;
  epoch: number;
  counter: number;
  conversation: string;
  sender: V3SenderIdentity;
  signature: string;
  text: string;
};

/** Sobre cifrado tal como lo guarda el servidor, sin metadatos de identidad. */
export type V3CiphertextEnvelope = {
  type: number;
  body: string;
};

export type V3SealedSenderInput = {
  mailboxId: string;
  epoch: number;
  counter: number;
  conversation: string;
  sender: V3SenderIdentity;
  text: string;
};

function assertString(value: unknown, label: string): asserts value is string {
  if (typeof value !== "string" || value.length === 0) {
    throw new Error(`${label} no es válido.`);
  }
}

function assertAtMost(value: string, max: number, label: string): void {
  if (new TextEncoder().encode(value).length > max) {
    throw new Error(`${label} es demasiado largo.`);
  }
}

function assertEpoch(epoch: unknown): asserts epoch is number {
  if (!Number.isSafeInteger(epoch) || (epoch as number) < 0) {
    throw new Error("La época del sobre v3 no es válida.");
  }
}

function assertCounter(counter: unknown): asserts counter is number {
  if (!Number.isSafeInteger(counter) || (counter as number) < 0) {
    throw new Error("El contador del sobre v3 no es válido.");
  }
}

function assertSender(sender: V3SenderIdentity): void {
  assertString(sender.deviceId, "El dispositivo del remitente");
  assertString(sender.identityKey, "La clave de identidad del remitente");
  assertString(sender.signingKey, "La clave de firma del remitente");
  assertAtMost(sender.deviceId, V3_DEVICE_MAX_BYTES, "El dispositivo del remitente");
  assertAtMost(sender.identityKey, V3_KEY_MAX_BYTES, "La clave de identidad del remitente");
  assertAtMost(sender.signingKey, V3_KEY_MAX_BYTES, "La clave de firma del remitente");
  if (sender.deviceId.includes("\0")) {
    throw new Error("El dispositivo del remitente no es válido.");
  }
}

/**
 * Cadena exacta que firma el remitente. Se serializa como un array JSON para
 * que un NUL o una comilla dentro del texto no puedan mover los campos.
 */
export function v3SealedSenderMessage(input: V3SealedSenderInput): string {
  if (!isV3MailboxId(input.mailboxId)) throw new Error("El identificador de buzón no es válido.");
  assertEpoch(input.epoch);
  assertCounter(input.counter);
  assertString(input.conversation, "La conversación");
  assertAtMost(input.conversation, V3_CONVERSATION_MAX_BYTES, "La conversación");
  assertString(input.text, "El texto");
  assertAtMost(input.text, V3_TEXT_MAX_BYTES, "El texto del sobre v3");
  assertSender(input.sender);
  const message = `${V3_SEALED_SENDER_PREFIX}\0${JSON.stringify([
    V3_ENVELOPE_VERSION,
    input.mailboxId,
    input.epoch,
    input.counter,
    input.conversation,
    input.sender.deviceId,
    input.sender.identityKey,
    input.sender.signingKey,
    input.text,
  ])}`;
  // Se mide el mensaje serializado, no solo el texto: comillas y caracteres de
  // control crecen hasta 6× al escapar y libolm no firma con fiabilidad cerca
  // de 64 KiB.
  if (new TextEncoder().encode(message).length > V3_SIGNED_MESSAGE_MAX_BYTES) {
    throw new Error("El mensaje v3 es demasiado largo para firmar.");
  }
  return message;
}

/** Construye y valida el contenido que se cifra dentro del sobre. */
export function buildV3SealedPayload(
  input: V3SealedSenderInput & { signature: string },
): V3SealedPayload {
  v3SealedSenderMessage(input);
  assertString(input.signature, "La firma del remitente");
  assertAtMost(input.signature, V3_SIGNATURE_MAX_BYTES, "La firma del remitente");
  return {
    v: V3_ENVELOPE_VERSION,
    mailboxId: input.mailboxId,
    epoch: input.epoch,
    counter: input.counter,
    conversation: input.conversation,
    sender: { ...input.sender },
    signature: input.signature,
    text: input.text,
  };
}

/** Rellena el JSON a bloques de 256 bytes; el tamaño deja de revelar el texto. */
export function padV3Plaintext(json: string): string {
  assertString(json, "El contenido del sobre v3");
  const bytes = new TextEncoder().encode(json).length;
  const size = Math.ceil((bytes + 1) / V3_PADDING_BLOCK) * V3_PADDING_BLOCK;
  return json + " ".repeat(size - bytes);
}

/** Valida el JSON descifrado. No hay ningún camino que devuelva un campo a medias. */
export function parseV3SealedPayload(raw: string): V3SealedPayload {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error("El sobre v3 no tiene el formato esperado.");
  }
  if (!parsed || typeof parsed !== "object") {
    throw new Error("El sobre v3 no tiene el formato esperado.");
  }
  const value = parsed as Record<string, unknown>;
  if (value.v !== V3_ENVELOPE_VERSION) {
    throw new Error("El sobre v3 no tiene la versión esperada.");
  }
  if (typeof value.mailboxId !== "string" || !isV3MailboxId(value.mailboxId)) {
    throw new Error("El identificador de buzón del sobre no es válido.");
  }
  assertEpoch(value.epoch);
  assertCounter(value.counter);
  assertString(value.conversation, "La conversación");
  assertAtMost(value.conversation, V3_CONVERSATION_MAX_BYTES, "La conversación");
  assertString(value.text, "El texto");
  assertAtMost(value.text, V3_TEXT_MAX_BYTES, "El texto del sobre v3");
  assertString(value.signature, "La firma del remitente");
  assertAtMost(value.signature, V3_SIGNATURE_MAX_BYTES, "La firma del remitente");
  if (!value.sender || typeof value.sender !== "object") {
    throw new Error("El remitente del sobre no es válido.");
  }
  const sender = value.sender as Record<string, unknown>;
  if (
    typeof sender.deviceId !== "string" ||
    typeof sender.identityKey !== "string" ||
    typeof sender.signingKey !== "string"
  ) {
    throw new Error("El remitente del sobre no es válido.");
  }
  assertSender(sender as V3SenderIdentity);
  return {
    v: V3_ENVELOPE_VERSION,
    mailboxId: value.mailboxId,
    epoch: value.epoch,
    counter: value.counter,
    conversation: value.conversation,
    sender: {
      deviceId: sender.deviceId,
      identityKey: sender.identityKey,
      signingKey: sender.signingKey,
    },
    signature: value.signature,
    text: value.text,
  };
}

/**
 * Codifica el sobre para almacenarlo: un byte de tipo (pre-clave o ratchet) y
 * el cuerpo de libolm en UTF-8. El servidor no necesita nada más.
 */
export function encodeV3Envelope(envelope: V3CiphertextEnvelope): Uint8Array {
  if (envelope.type !== 0 && envelope.type !== 1) {
    throw new Error("El tipo de sobre v3 no es válido.");
  }
  assertString(envelope.body, "El cuerpo del sobre v3");
  const body = new TextEncoder().encode(envelope.body);
  if (body.length + 1 > V3_ENVELOPE_MAX_BYTES) {
    throw new Error("El sobre v3 supera el tamaño permitido.");
  }
  const out = new Uint8Array(body.length + 1);
  out[0] = envelope.type;
  out.set(body, 1);
  return out;
}

/** Lee un sobre almacenado sin interpretar su contenido. */
export function decodeV3Envelope(bytes: Uint8Array): V3CiphertextEnvelope {
  if (!(bytes instanceof Uint8Array) || bytes.length < 2) {
    throw new Error("El sobre v3 está vacío o truncado.");
  }
  if (bytes.length > V3_ENVELOPE_MAX_BYTES) {
    throw new Error("El sobre v3 supera el tamaño permitido.");
  }
  const type = bytes[0];
  if (type !== 0 && type !== 1) {
    throw new Error("El tipo de sobre v3 no es válido.");
  }
  let body: string;
  try {
    body = new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(1));
  } catch {
    throw new Error("El cuerpo del sobre v3 no es texto válido.");
  }
  assertString(body, "El cuerpo del sobre v3");
  return { type, body };
}

/**
 * Ventana deslizante de contadores por remitente y conversación.
 *
 * libolm ya rechaza un mensaje repetido, pero el cliente necesita una barrera
 * propia antes de mostrar nada: un contador repetido, negativo o demasiado
 * antiguo no se acepta aunque el ciphertext abra.
 */
export class V3ReplayWindow {
  private highest = -1;
  private readonly seen = new Set<number>();
  readonly size: number;

  constructor(size: number = V3_REPLAY_WINDOW) {
    if (!Number.isSafeInteger(size) || size < 1 || size > 4096) {
      throw new Error("La ventana anti-replay no es válida.");
    }
    this.size = size;
  }

  /** `true` si el contador es nuevo y está dentro de la ventana. */
  accept(counter: number): boolean {
    assertCounter(counter);
    if (this.highest === -1) {
      this.highest = counter;
      this.seen.add(counter);
      return true;
    }
    if (counter > this.highest) {
      this.highest = counter;
      this.seen.add(counter);
      const floor = this.highest - this.size;
      for (const value of this.seen) if (value <= floor) this.seen.delete(value);
      return true;
    }
    if (this.seen.has(counter)) return false;
    if (counter <= this.highest - this.size) return false;
    this.seen.add(counter);
    return true;
  }

  snapshot(): { highest: number; seen: number[] } {
    return { highest: this.highest, seen: [...this.seen].sort((a, b) => a - b) };
  }

  static fromSnapshot(
    snapshot: { highest: number; seen: number[] },
    size: number = V3_REPLAY_WINDOW,
  ): V3ReplayWindow {
    const window = new V3ReplayWindow(size);
    if (
      !Number.isSafeInteger(snapshot.highest) ||
      snapshot.highest < -1 ||
      !Array.isArray(snapshot.seen) ||
      snapshot.seen.length > size
    ) {
      throw new Error("El estado anti-replay no es válido.");
    }
    window.highest = snapshot.highest;
    for (const counter of snapshot.seen) {
      assertCounter(counter);
      if (counter > snapshot.highest) throw new Error("El estado anti-replay no es válido.");
      if (counter > snapshot.highest - window.size) window.seen.add(counter);
    }
    if (snapshot.highest >= 0 && !window.seen.has(snapshot.highest)) {
      throw new Error("El estado anti-replay no es válido.");
    }
    return window;
  }
}
