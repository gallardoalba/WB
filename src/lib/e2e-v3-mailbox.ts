/**
 * Derivación de buzones opacos del protocolo v3.
 *
 * El servidor no deriva buzones ni conoce a sus participantes: esta función se
 * ejecuta en el cliente con el secreto compartido del par de dispositivos. El
 * resultado es una capacidad de 32 bytes en hexadecimal; el servidor solo
 * valida su forma.
 *
 * La derivación usa Web Crypto (`HKDF-SHA-256`), disponible en navegador y en
 * Node 22+. No se reutiliza el ratchet de v2: v3 es un protocolo nuevo y sus
 * identificadores deben poder rotar por época sin tocar el estado de libolm.
 */

export const V3_MAILBOX_ID_BYTES = 32;
export const V3_MAILBOX_ID_HEX_LENGTH = V3_MAILBOX_ID_BYTES * 2;
export const V3_MAILBOX_INFO_PREFIX = "wanderbibliothek:v3:mailbox";
const V3_MAILBOX_SALT = new TextEncoder().encode("wanderbibliothek:v3:mailbox-salt");

export type V3MailboxDirection = "first-to-second" | "second-to-first";

export type V3MailboxDerivation = {
  /** Secreto compartido del par de dispositivos; nunca se envía al servidor. */
  sharedSecret: Uint8Array;
  /** Identificador local del dispositivo que envía. */
  fromDevice: string;
  /** Identificador local del dispositivo que recibe. */
  toDevice: string;
  /** Época de rotación; los clientes deben avanzar ambas direcciones a la vez. */
  epoch: number;
};

function assertDevice(value: string, label: string): void {
  if (typeof value !== "string" || value.length === 0 || value.includes("\0")) {
    throw new Error(`${label} no es un identificador de dispositivo válido.`);
  }
}

function assertEpoch(epoch: number): void {
  if (!Number.isSafeInteger(epoch) || epoch < 0) {
    throw new Error("La época del buzón no es válida.");
  }
}

function toHex(bytes: Uint8Array): string {
  let out = "";
  for (const byte of bytes) out += byte.toString(16).padStart(2, "0");
  return out;
}

/**
 * Deriva el buzón direccional del par. Los dispositivos se ordenan de forma
 * canónica y la dirección se expresa respecto a ese orden, así que ambos
 * clientes obtienen el mismo par de identificadores sin compartir un `user_id`.
 */
export async function deriveV3MailboxId(input: V3MailboxDerivation): Promise<string> {
  assertDevice(input.fromDevice, "fromDevice");
  assertDevice(input.toDevice, "toDevice");
  if (input.fromDevice === input.toDevice) {
    throw new Error("Un dispositivo no puede ser su propio par.");
  }
  assertEpoch(input.epoch);
  if (input.sharedSecret.length < 32) {
    throw new Error("El secreto compartido debe tener al menos 32 bytes.");
  }

  const first = input.fromDevice < input.toDevice ? input.fromDevice : input.toDevice;
  const second = input.fromDevice < input.toDevice ? input.toDevice : input.fromDevice;
  const direction: V3MailboxDirection =
    input.fromDevice === first ? "first-to-second" : "second-to-first";

  const info = new TextEncoder().encode(
    [V3_MAILBOX_INFO_PREFIX, first, second, direction, String(input.epoch)].join("\0"),
  );
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) throw new Error("Web Crypto no está disponible para derivar el buzón v3.");

  const secret = new Uint8Array(input.sharedSecret).buffer as ArrayBuffer;
  const key = await subtle.importKey("raw", secret, "HKDF", false, ["deriveBits"]);
  const bits = await subtle.deriveBits(
    { name: "HKDF", hash: "SHA-256", salt: V3_MAILBOX_SALT, info },
    key,
    V3_MAILBOX_ID_BYTES * 8,
  );
  return toHex(new Uint8Array(bits));
}

/** Valida la forma de un id de buzón sin revelar nada sobre su origen. */
export function isV3MailboxId(value: string): boolean {
  return typeof value === "string" && /^[0-9a-f]{64}$/.test(value);
}
