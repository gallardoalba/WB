/**
 * Contrato común de los backends del ratchet Olm.
 *
 * El protocolo v2 (sobre, relleno, firmas de bundle y política de sesión) es
 * independiente de la biblioteca criptográfica. Este módulo fija solo el
 * contrato que deben cumplir libolm y vodozemac para que el resto del cliente
 * no sepa cuál está debajo.
 *
 * Contrato:
 * - Las cuentas y sesiones son handles opacos; solo se usan a través del
 *   backend que las creó.
 * - Una operación fallida no garantiza dejar el handle intacto. Para descifrar
 *   y persistir hay que trabajar sobre una copia (`pickle`/`unpickle`).
 * - `free()` invalida el handle; usarlo después es un error.
 * - No hay concurrencia interna: el llamador serializa con el lock del estado.
 * - Solo se persiste después de una operación correcta.
 */

export type RatchetLib = "libolm" | "vodozemac";

export type SignedOneTimeKey = {
  keyId: string;
  key: string;
  signature: string;
};

export type DeviceKeys = {
  deviceId: string;
  identityKey: string;
  signingKey: string;
  /** Firma Ed25519 del paquete con la clave del propio dispositivo. */
  signature: string;
};

export type DeviceBundle = DeviceKeys & {
  oneTimeKey: SignedOneTimeKey;
};

/** Sobre Olm: `type` 0 es pre-key y 1 es mensaje normal. */
export type Envelope = { type: number; body: string };

/** Clave de un solo uso sin firmar; el protocolo v2 la firma al publicarla. */
export type RatchetOneTimeKey = { keyId: string; key: string };

export type RatchetErrorKind =
  | "invalid-input"
  | "session-state"
  | "integrity"
  | "wasm"
  | "persistence"
  | "internal";

export class RatchetError extends Error {
  readonly kind: RatchetErrorKind;
  readonly recoverable: boolean;

  constructor(message: string, kind: RatchetErrorKind, recoverable = false) {
    super(message);
    this.name = "RatchetError";
    this.kind = kind;
    this.recoverable = recoverable;
  }
}

/** Convierte errores de la biblioteca en el vocabulario estable del contrato. */
export function ratchetError(
  error: unknown,
  kind: RatchetErrorKind = "internal",
): RatchetError {
  if (error instanceof RatchetError) return error;
  const candidate = error as { code?: unknown; recoverable?: unknown; message?: unknown };
  const code = typeof candidate?.code === "string" ? candidate.code : null;
  const mapped: Record<string, RatchetErrorKind> = {
    "invalid-key": "invalid-input",
    "invalid-pickle": "invalid-input",
    "invalid-message": "invalid-input",
    "invalid-signature": "invalid-input",
    "invalid-plaintext": "invalid-input",
    "resource-limit": "session-state",
    "session-error": "session-state",
  };
  const message =
    typeof candidate?.message === "string" && candidate.message
      ? candidate.message
      : "Error criptográfico interno.";
  return new RatchetError(
    message,
    (code && mapped[code]) || kind,
    candidate?.recoverable === true,
  );
}

export type RatchetAccount = {
  readonly lib: RatchetLib;
  free(): void;
  identityKeys(): { identityKey: string; signingKey: string };
  sign(message: string): string;
  oneTimeKeys(): RatchetOneTimeKey[];
  generateOneTimeKeys(count: number): void;
  markKeysAsPublished(): void;
  removeOneTimeKeys(session: RatchetSession): void;
  pickle(key: string): string;
};

export type RatchetSession = {
  readonly lib: RatchetLib;
  encrypt(plaintext: string): Envelope;
  decrypt(type: number, body: string): string;
  sessionId(): string;
  pickle(key: string): string;
  free(): void;
};

/** Resultado de aceptar un pre-key: la sesión ya descifró ese primer sobre. */
export type RatchetInbound = {
  session: RatchetSession;
  plaintext: string;
};

export type RatchetBackend = {
  readonly lib: RatchetLib;
  createAccount(oneTimeKeys: number): Promise<RatchetAccount>;
  unpickleAccount(pickle: string, key: string): Promise<RatchetAccount>;
  startOutbound(account: RatchetAccount, bundle: DeviceBundle): Promise<RatchetSession>;
  startInbound(
    account: RatchetAccount,
    senderIdentityKey: string,
    prekey: Envelope,
  ): Promise<RatchetInbound>;
  unpickleSession(pickle: string, key: string): Promise<RatchetSession>;
  oneTimeKeyCapacity(): Promise<number>;
  verify(message: string, signature: string, signingKey: string): Promise<boolean>;
};
