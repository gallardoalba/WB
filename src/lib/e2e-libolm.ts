/**
 * Backend libolm del contrato común del ratchet.
 *
 * Es una capa fina sobre las primitivas que ya usa `e2e-v2.ts`: no cambia el
 * formato, las firmas ni los pickles. Sirve para que la política v2 pueda
 * elegir biblioteca sin conocer las diferencias de API.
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
import * as v2 from "./e2e-v2";

function assertAccount(account: RatchetAccount): LibolmAccount {
  if (!(account instanceof LibolmAccount)) {
    throw new RatchetError("La cuenta no pertenece al backend libolm.", "invalid-input");
  }
  return account;
}

function assertSession(session: RatchetSession): LibolmSession {
  if (!(session instanceof LibolmSession)) {
    throw new RatchetError("La sesión no pertenece al backend libolm.", "invalid-input");
  }
  return session;
}

class LibolmAccount implements RatchetAccount {
  readonly lib = "libolm" as const;
  private freed = false;

  constructor(private readonly handle: v2.OlmAccount) {}

  private alive(): v2.OlmAccount {
    if (this.freed) throw new RatchetError("La cuenta libolm ya fue liberada.", "session-state");
    return this.handle;
  }

  identityKeys(): { identityKey: string; signingKey: string } {
    try {
      return v2.identityKeys(this.alive());
    } catch (error) {
      throw ratchetError(error, "internal");
    }
  }

  sign(message: string): string {
    try {
      return v2.sign(this.alive(), message);
    } catch (error) {
      throw ratchetError(error, "internal");
    }
  }

  oneTimeKeys(): RatchetOneTimeKey[] {
    try {
      const parsed = JSON.parse(this.alive().one_time_keys()) as {
        curve25519?: Record<string, string>;
      };
      return Object.entries(parsed.curve25519 ?? {}).map(([keyId, key]) => ({ keyId, key }));
    } catch (error) {
      throw ratchetError(error, "internal");
    }
  }

  generateOneTimeKeys(count: number): void {
    try {
      this.alive().generate_one_time_keys(count);
    } catch (error) {
      throw ratchetError(error, "invalid-input");
    }
  }

  markKeysAsPublished(): void {
    try {
      this.alive().mark_keys_as_published();
    } catch (error) {
      throw ratchetError(error, "internal");
    }
  }

  removeOneTimeKeys(session: RatchetSession): void {
    try {
      this.alive().remove_one_time_keys(assertSession(session).handle);
    } catch (error) {
      throw ratchetError(error, "session-state");
    }
  }

  pickle(key: string): string {
    try {
      return v2.pickleAccount(this.alive(), key);
    } catch (error) {
      throw ratchetError(error, "invalid-input");
    }
  }

  free(): void {
    if (this.freed) return;
    this.freed = true;
    this.handle.free();
  }

  /** Solo para el backend; no forma parte del contrato público. */
  raw(): v2.OlmAccount {
    return this.alive();
  }
}

class LibolmSession implements RatchetSession {
  readonly lib = "libolm" as const;
  private freed = false;

  constructor(readonly handle: v2.OlmSession) {}

  private alive(): v2.OlmSession {
    if (this.freed) throw new RatchetError("La sesión libolm ya fue liberada.", "session-state");
    return this.handle;
  }

  encrypt(plaintext: string): Envelope {
    try {
      return this.alive().encrypt(plaintext);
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
      return this.alive().session_id();
    } catch (error) {
      throw ratchetError(error, "internal");
    }
  }

  pickle(key: string): string {
    try {
      return v2.pickleSession(this.alive(), key);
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

export const libolmBackend: RatchetBackend = {
  lib: "libolm",

  async createAccount(oneTimeKeys: number): Promise<RatchetAccount> {
    try {
      return new LibolmAccount(await v2.createAccount(oneTimeKeys));
    } catch (error) {
      throw ratchetError(error, "wasm");
    }
  },

  async unpickleAccount(pickle: string, key: string): Promise<RatchetAccount> {
    try {
      return new LibolmAccount(await v2.unpickleAccount(pickle, key));
    } catch (error) {
      throw ratchetError(error, "invalid-input");
    }
  },

  async startOutbound(account: RatchetAccount, bundle: DeviceBundle): Promise<RatchetSession> {
    try {
      return new LibolmSession(await v2.startSession(assertAccount(account).raw(), bundle));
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
    let session: v2.OlmSession | null = null;
    try {
      session = await v2.acceptSession(assertAccount(account).raw(), senderIdentityKey, prekey);
      const plaintext = session.decrypt(prekey.type, prekey.body);
      return { session: new LibolmSession(session), plaintext };
    } catch (error) {
      session?.free();
      throw ratchetError(error, "session-state");
    }
  },

  async unpickleSession(pickle: string, key: string): Promise<RatchetSession> {
    try {
      return new LibolmSession(await v2.unpickleSession(pickle, key));
    } catch (error) {
      throw ratchetError(error, "invalid-input");
    }
  },

  async oneTimeKeyCapacity(): Promise<number> {
    try {
      return await v2.oneTimeKeyCapacity();
    } catch (error) {
      throw ratchetError(error, "wasm");
    }
  },

  async verify(message: string, signature: string, signingKey: string): Promise<boolean> {
    return v2.verifySignature(signingKey, message, signature);
  },
};
