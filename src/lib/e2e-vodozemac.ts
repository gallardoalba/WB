/**
 * Backend vodozemac del contrato común del ratchet.
 *
 * Traduce los nombres del wrapper WASM (camelCase) al contrato de
 * `e2e-ratchet.ts`. La sesión entrante ya devuelve el plaintext del pre-key:
 * vodozemac consume la OTK y no se puede volver a descifrar el mismo sobre.
 */
import {
  RatchetError,
  ratchetError,
  type DeviceBundle,
  type Envelope,
  type RatchetAccount,
  type RatchetBackend,
  type RatchetInbound,
  type RatchetOneTimeKey,
  type RatchetSession,
} from "./e2e-ratchet";
import {
  initVodozemac,
  type VodAccountHandle,
  type VodInboundHandle,
  type VodozemacModule,
  type VodSessionHandle,
} from "./vodozemac-runtime";

function assertAccount(account: RatchetAccount): VodozemacAccount {
  if (!(account instanceof VodozemacAccount)) {
    throw new RatchetError("La cuenta no pertenece al backend vodozemac.", "invalid-input");
  }
  return account;
}

class VodozemacAccount implements RatchetAccount {
  readonly lib = "vodozemac" as const;
  private freed = false;

  constructor(readonly handle: VodAccountHandle) {}

  private alive(): VodAccountHandle {
    if (this.freed) throw new RatchetError("La cuenta vodozemac ya fue liberada.", "session-state");
    return this.handle;
  }

  identityKeys(): { identityKey: string; signingKey: string } {
    try {
      const keys = JSON.parse(this.alive().identityKeys()) as {
        curve25519: string;
        ed25519: string;
      };
      return { identityKey: keys.curve25519, signingKey: keys.ed25519 };
    } catch (error) {
      throw ratchetError(error, "internal");
    }
  }

  sign(message: string): string {
    try {
      return this.alive().sign(message);
    } catch (error) {
      throw ratchetError(error, "internal");
    }
  }

  oneTimeKeys(): RatchetOneTimeKey[] {
    try {
      const parsed = JSON.parse(this.alive().oneTimeKeys()) as Record<string, string>;
      return Object.entries(parsed).map(([keyId, key]) => ({ keyId, key }));
    } catch (error) {
      throw ratchetError(error, "internal");
    }
  }

  generateOneTimeKeys(count: number): void {
    try {
      this.alive().generateOneTimeKeys(count);
    } catch (error) {
      throw ratchetError(error, "invalid-input");
    }
  }

  markKeysAsPublished(): void {
    try {
      this.alive().markKeysAsPublished();
    } catch (error) {
      throw ratchetError(error, "internal");
    }
  }

  removeOneTimeKeys(): void {
    // vodozemac consume la OTK dentro de createInboundSession.
  }

  pickle(key: string): string {
    try {
      return this.alive().pickle(key);
    } catch (error) {
      throw ratchetError(error, "invalid-input");
    }
  }

  free(): void {
    if (this.freed) return;
    this.freed = true;
    this.handle.free();
  }
}

class VodozemacSession implements RatchetSession {
  readonly lib = "vodozemac" as const;
  private freed = false;

  constructor(readonly handle: VodSessionHandle) {}

  private alive(): VodSessionHandle {
    if (this.freed) {
      throw new RatchetError("La sesión vodozemac ya fue liberada.", "session-state");
    }
    return this.handle;
  }

  encrypt(plaintext: string): Envelope {
    try {
      return JSON.parse(this.alive().encrypt(plaintext)) as Envelope;
    } catch (error) {
      throw ratchetError(error, "session-state");
    }
  }

  decrypt(type: number, body: string): string {
    try {
      return this.alive().decrypt(type, body);
    } catch (error) {
      throw ratchetError(error, "session-state");
    }
  }

  sessionId(): string {
    try {
      return this.alive().sessionId();
    } catch (error) {
      throw ratchetError(error, "internal");
    }
  }

  pickle(key: string): string {
    try {
      return this.alive().pickle(key);
    } catch (error) {
      throw ratchetError(error, "invalid-input");
    }
  }

  free(): void {
    if (this.freed) return;
    this.freed = true;
    this.handle.free();
  }
}

async function module(): Promise<VodozemacModule> {
  return initVodozemac();
}

/** Importa una cuenta libolm existente conservando identidad y OTK. */
export async function importLibolmAccount(
  pickle: string,
  key: string,
): Promise<RatchetAccount> {
  try {
    const loaded = await module();
    return new VodozemacAccount(loaded.VodAccount.fromLibolmPickle(pickle, key));
  } catch (error) {
    throw ratchetError(error, "invalid-input");
  }
}

/** Importa una sesión libolm; si no se puede, el llamador la deja legacy. */
export async function importLibolmSession(
  pickle: string,
  key: string,
): Promise<RatchetSession> {
  try {
    const loaded = await module();
    return new VodozemacSession(loaded.VodSession.fromLibolmPickle(pickle, key));
  } catch (error) {
    throw ratchetError(error, "invalid-input");
  }
}

export const vodozemacBackend: RatchetBackend = {
  lib: "vodozemac",

  async createAccount(oneTimeKeys: number): Promise<RatchetAccount> {
    try {
      const loaded = await module();
      const account = new loaded.VodAccount();
      try {
        account.generateOneTimeKeys(oneTimeKeys);
        return new VodozemacAccount(account);
      } catch (error) {
        account.free();
        throw error;
      }
    } catch (error) {
      throw ratchetError(error, "wasm");
    }
  },

  async unpickleAccount(pickle: string, key: string): Promise<RatchetAccount> {
    try {
      const loaded = await module();
      return new VodozemacAccount(loaded.VodAccount.fromPickle(pickle, key));
    } catch (error) {
      throw ratchetError(error, "invalid-input");
    }
  },

  async startOutbound(account: RatchetAccount, bundle: DeviceBundle): Promise<RatchetSession> {
    try {
      return new VodozemacSession(
        assertAccount(account).handle.createOutboundSession(
          bundle.identityKey,
          bundle.oneTimeKey.key,
        ),
      );
    } catch (error) {
      throw ratchetError(error, "session-state");
    }
  },

  async startInbound(
    account: RatchetAccount,
    senderIdentityKey: string,
    prekey: Envelope,
  ): Promise<RatchetInbound> {
    if (prekey.type !== 0) {
      throw new RatchetError("Un mensaje de pre-clave debe ser de tipo 0.", "invalid-input");
    }
    let inbound: VodInboundHandle | null = null;
    try {
      inbound = assertAccount(account).handle.createInboundSession(
        senderIdentityKey,
        prekey.body,
      );
      const session = new VodozemacSession(inbound.session());
      const plaintext = inbound.takePlaintext();
      return { session, plaintext };
    } catch (error) {
      throw ratchetError(error, "session-state");
    } finally {
      inbound?.free();
    }
  },

  async unpickleSession(pickle: string, key: string): Promise<RatchetSession> {
    try {
      const loaded = await module();
      return new VodozemacSession(loaded.VodSession.fromPickle(pickle, key));
    } catch (error) {
      throw ratchetError(error, "invalid-input");
    }
  },

  async oneTimeKeyCapacity(): Promise<number> {
    try {
      const loaded = await module();
      const account = new loaded.VodAccount();
      try {
        return account.maxOneTimeKeys();
      } finally {
        account.free();
      }
    } catch (error) {
      throw ratchetError(error, "wasm");
    }
  },

  async verify(message: string, signature: string, signingKey: string): Promise<boolean> {
    try {
      return (await module()).verifySignature(signingKey, message, signature);
    } catch (error) {
      throw ratchetError(error, "invalid-input");
    }
  },
};
