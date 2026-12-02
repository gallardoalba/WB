/**
 * Remitente sellado de v3.
 *
 * El contenido va cifrado con la sesión de libolm que ya existe entre los dos
 * dispositivos. Dentro del ciphertext se incluye la identidad del remitente y
 * una firma Ed25519 sobre el buzón, la época, el contador, la conversación y el
 * texto. El servidor no puede leer nada de eso ni atribuir el depósito a una
 * cuenta.
 *
 * Esto sigue siendo una capa de cliente: no hay ruta HTTP que publique estos
 * sobres y `E2E_V3` está apagado. La entrega anónima necesita además tokens no
 * vinculables y OHTTP/Tor.
 */
import {
  identityKeys,
  sign,
  verifySignature,
  type OlmAccount,
  type OlmSession,
} from "./e2e-v2";
import {
  buildV3SealedPayload,
  encodeV3Envelope,
  decodeV3Envelope,
  padV3Plaintext,
  parseV3SealedPayload,
  v3SealedSenderMessage,
  V3_ENVELOPE_MAX_BYTES,
  type V3CiphertextEnvelope,
  type V3SenderIdentity,
  V3ReplayWindow,
} from "./e2e-v3-format";
import { isV3MailboxId } from "./e2e-v3-mailbox";

/** Margen de libolm (cabecera, MAC y base64) para rechazar antes de cifrar. */
const OLM_BODY_OVERHEAD = 1024;

export type SealV3MessageInput = {
  account: OlmAccount;
  session: OlmSession;
  deviceId: string;
  mailboxId: string;
  epoch: number;
  counter: number;
  conversation: string;
  text: string;
};

export type SealedV3Message = {
  /** Bytes que se guardan en `v3_mailbox_envelopes.ciphertext`. */
  ciphertext: Uint8Array;
  type: number;
  body: string;
  sender: V3SenderIdentity;
  counter: number;
};

export type OpenV3MessageInput = {
  session: OlmSession;
  ciphertext: Uint8Array;
  mailboxId: string;
  epoch: number;
  conversation: string;
  /** Clave fijada por TOFU; si se pasa, el remitente tiene que coincidir. */
  pinned?: { identityKey: string; signingKey: string };
  /** Ventana del par; se actualiza solo después de verificar la firma. */
  replay?: V3ReplayWindow;
};

export type OpenedV3Message = {
  text: string;
  sender: V3SenderIdentity;
  counter: number;
};

/**
 * Cifra y firma un mensaje v3. La firma se calcula antes de tocar el ratchet:
 * si el sobre no cabe, no se gasta una clave de la sesión.
 */
export function sealV3Message(input: SealV3MessageInput): SealedV3Message {
  if (!isV3MailboxId(input.mailboxId)) throw new Error("El identificador de buzón no es válido.");
  const sender: V3SenderIdentity = {
    deviceId: input.deviceId,
    ...identityKeys(input.account),
  };
  const sealedInput = {
    mailboxId: input.mailboxId,
    epoch: input.epoch,
    counter: input.counter,
    conversation: input.conversation,
    sender,
    text: input.text,
  };
  // `v3SealedSenderMessage` mide el mensaje ya escapado antes de que llegue a
  // libolm. El relleno se comprueba con una firma de la misma longitud real,
  // así que ningún rechazo por tamaño consume una clave del ratchet.
  const canonical = v3SealedSenderMessage(sealedInput);
  const placeholder = buildV3SealedPayload({
    ...sealedInput,
    signature: "A".repeat(86),
  });
  const estimated =
    Math.ceil(new TextEncoder().encode(padV3Plaintext(JSON.stringify(placeholder))).length / 3) *
      4 +
    OLM_BODY_OVERHEAD;
  if (estimated > V3_ENVELOPE_MAX_BYTES) {
    throw new Error("El mensaje es demasiado largo para un sobre v3.");
  }

  const signature = sign(input.account, canonical);
  const payload = buildV3SealedPayload({ ...sealedInput, signature });
  const padded = padV3Plaintext(JSON.stringify(payload));
  const encrypted = input.session.encrypt(padded);
  const ciphertext = encodeV3Envelope(encrypted);
  return {
    ciphertext,
    type: encrypted.type,
    body: encrypted.body,
    sender,
    counter: input.counter,
  };
}

/**
 * Descifra y verifica un sobre v3.
 *
 * Orden deliberado: primero libolm, después la forma del contenido, después la
 * firma contra la clave fijada y solo al final el contador. Un sobre manipulado
 * o de otro remitente no actualiza la ventana anti-replay.
 */
export async function openV3Message(input: OpenV3MessageInput): Promise<OpenedV3Message> {
  if (!isV3MailboxId(input.mailboxId)) throw new Error("El identificador de buzón no es válido.");
  const envelope = decodeV3Envelope(input.ciphertext);
  const plaintext = input.session.decrypt(envelope.type, envelope.body);
  const payload = parseV3SealedPayload(plaintext);
  if (payload.mailboxId !== input.mailboxId) {
    throw new Error("El sobre pertenece a otro buzón.");
  }
  if (payload.epoch !== input.epoch) {
    throw new Error("El sobre pertenece a otra época.");
  }
  if (payload.conversation !== input.conversation) {
    throw new Error("El sobre pertenece a otra conversación.");
  }
  if (
    input.pinned &&
    (payload.sender.identityKey !== input.pinned.identityKey ||
      payload.sender.signingKey !== input.pinned.signingKey)
  ) {
    throw new Error("La clave del remitente no es la que se conocía.");
  }
  const trustedKey = input.pinned?.signingKey ?? payload.sender.signingKey;
  const valid = await verifySignature(
    trustedKey,
    v3SealedSenderMessage(payload),
    payload.signature,
  );
  if (!valid) throw new Error("La firma del remitente no es válida.");
  if (input.replay && !input.replay.accept(payload.counter)) {
    throw new Error("El mensaje v3 está repetido o fuera de la ventana.");
  }
  return { text: payload.text, sender: payload.sender, counter: payload.counter };
}

/** Vuelve a leer un sobre ya codificado sin descifrarlo. */
export function inspectV3Envelope(ciphertext: Uint8Array): V3CiphertextEnvelope {
  return decodeV3Envelope(ciphertext);
}
