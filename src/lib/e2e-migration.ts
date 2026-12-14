/**
 * Migración de una cuenta/sesiones libolm a vodozemac y semántica de confianza.
 *
 * Esta etapa es pura respecto de IndexedDB: recibe un `DeviceState` v1 y
 * devuelve el estado v2 sólo si la cuenta se importó y la identidad coincide.
 * La persistencia atómica, el lock y la recuperación de identidad son C2.3.
 *
 * Reglas:
 * - La cuenta libolm se conserva en `accounts.libolm` para el historial.
 * - Cada sesión se clasifica; una importada sólo es `imported-validated` si el
 *   arnés demuestra continuación bidireccional. Si no, queda `imported-unverified`.
 * - Una sesión que no se puede importar queda en `legacySessions` como
 *   receive-only; nunca se usa para cifrar.
 * - Un fallo de importación de la cuenta no crea una identidad nueva aquí: C2.3
 *   decide la recuperación.
 */
import {
  RatchetError,
  type RatchetAccount,
  type RatchetBackend,
  type RatchetSession,
} from "./e2e-ratchet";
import type { PinnedDevice } from "./e2e-v2";
import type { VerifiedDevice } from "./e2e-v2-device";

/** Estado libolm actual, congelado para que C2.3 no cambie la entrada. */
export type DeviceStateV1 = {
  userId: string;
  deviceId: string;
  account: string;
  sessions: Record<string, string>;
  pins: Record<string, PinnedDevice>;
  knownDevices?: Record<string, true>;
  pickleKey: string;
  directoryKey?: string | null;
  verified?: Record<string, VerifiedDevice>;
  lastSnapshot?: { id: string; createdAt: string; root: string; itemCount: number };
  published?: boolean;
  decrypted?: Record<string, string>;
  decryptedMeta?: Record<string, { senderId: string; senderDeviceId?: string | null }>;
};

export type PendingOperation = {
  id: string;
  kind: "publish-device" | "revoke-device" | "publish-otk" | "migrate" | "recovery";
  payload: string;
  idempotencyKey: string;
  status: "pending" | "sent" | "confirmed" | "failed";
  attempts: number;
  lastError?: string;
  createdAt: string;
};

export type RecoveryState = {
  state: "pending" | "identity-generated" | "published" | "revoking-old" | "completed" | "blocked";
  oldDeviceId: string;
  newDeviceId: string;
  startedAt: string;
  lastError?: string;
};

export type PeerCapabilities = {
  protocols: number[];
  snapshotId: string;
  checkedAt: string;
};

export type SessionImportStatus =
  | "imported-validated"
  | "imported-unverified"
  | "receive-only"
  | "history-only";

export type SessionRecord = {
  lib: "libolm" | "vodozemac";
  protocol: 2 | 3;
  pickle: string;
};

export type MigrationNotice = {
  kind: "receive-only" | "sessions-unverified" | "otk-pending" | "recovery-needed";
  message: string;
};

export type DeviceStateV2 = Omit<DeviceStateV1, "account" | "sessions"> & {
  stateVersion: 2;
  stateGeneration: number;
  accounts: {
    libolm?: string;
    vodozemac?: string;
  };
  sessions: Record<string, SessionRecord>;
  legacySessions?: Record<string, string>;
  sessionStatus?: Record<string, SessionImportStatus>;
  notices?: MigrationNotice[];
  peerCapabilities?: Record<string, PeerCapabilities>;
  pendingOps?: PendingOperation[];
  recovery?: RecoveryState;
  lastServerDeviceAt?: string | null;
};

export type MigrationBackends = {
  libolm: RatchetBackend;
  vodozemac: {
    importAccount(pickle: string, key: string): Promise<RatchetAccount>;
    importSession(pickle: string, key: string): Promise<RatchetSession>;
    unpickleAccount(pickle: string, key: string): Promise<RatchetAccount>;
    unpickleSession(pickle: string, key: string): Promise<RatchetSession>;
  };
};

/** Prueba de continuación; debe mutar la sesión sólo si devuelve true. */
export type ContinuityProbe = (session: RatchetSession, peerKey: string) => Promise<boolean>;

export type MigrationReport = {
  accountImported: true;
  validated: number;
  unverified: number;
  receiveOnly: number;
  sessions: Record<string, SessionImportStatus>;
};

export type MigrationOutcome =
  | { ok: true; state: DeviceStateV2; report: MigrationReport }
  | {
      ok: false;
      reason: "account-import-failed" | "identity-mismatch";
      error?: string;
    };

function message(error: unknown): string {
  return error instanceof Error ? error.message : "Error de importación.";
}

async function classifySession(
  pickle: string,
  key: string,
  peerKey: string,
  backends: MigrationBackends,
  continuity?: ContinuityProbe,
): Promise<{ status: SessionImportStatus; session?: RatchetSession }> {
  let imported: RatchetSession;
  try {
    imported = await backends.vodozemac.importSession(pickle, key);
  } catch {
    return { status: "receive-only" };
  }

  // Comprobación local de continuidad: el id de sesión debe ser el mismo antes
  // y después de importar. No sustituye al probe bidireccional con el peer,
  // pero descarta una importación que no corresponde a la sesión original.
  try {
    const original = await backends.libolm.unpickleSession(pickle, key);
    try {
      if (original.sessionId() !== imported.sessionId()) {
        imported.free();
        return { status: "receive-only" };
      }
    } finally {
      original.free();
    }
  } catch {
    imported.free();
    return { status: "receive-only" };
  }

  let chosen = imported;
  let status: SessionImportStatus = "imported-unverified";
  if (continuity) {
    let working: RatchetSession | null = null;
    try {
      working = await backends.vodozemac.unpickleSession(imported.pickle(key), key);
      if (await continuity(working, peerKey)) {
        imported.free();
        chosen = working;
        working = null;
        status = "imported-validated";
      }
    } catch {
      // La prueba falló: se conserva la sesión importada sin mutaciones.
    } finally {
      working?.free();
    }
  }
  return { status, session: chosen };
}

/**
 * Migra el estado v1 o devuelve el motivo por el que C2.3 debe iniciar la
 * recuperación. No escribe en IndexedDB ni crea una identidad nueva.
 */
export async function migrateDeviceState(input: {
  state: DeviceStateV1;
  backends: MigrationBackends;
  continuity?: ContinuityProbe;
}): Promise<MigrationOutcome> {
  const { state, backends } = input;
  const key = state.pickleKey;
  let libolmAccount: RatchetAccount | null = null;
  let importedAccount: RatchetAccount | null = null;

  try {
    try {
      libolmAccount = await backends.libolm.unpickleAccount(state.account, key);
    } catch (error) {
      return { ok: false, reason: "account-import-failed", error: message(error) };
    }

    const expected = libolmAccount.identityKeys();
    try {
      importedAccount = await backends.vodozemac.importAccount(state.account, key);
    } catch (error) {
      return { ok: false, reason: "account-import-failed", error: message(error) };
    }
    const actual = importedAccount.identityKeys();
    if (
      actual.identityKey !== expected.identityKey ||
      actual.signingKey !== expected.signingKey
    ) {
      return { ok: false, reason: "identity-mismatch" };
    }

    const vodozemac = importedAccount.pickle(key);
    const sessions: Record<string, SessionRecord> = {};
    const legacySessions: Record<string, string> = {};
    const statuses: Record<string, SessionImportStatus> = {};
    const report: MigrationReport = {
      accountImported: true,
      validated: 0,
      unverified: 0,
      receiveOnly: 0,
      sessions: statuses,
    };

    for (const [peerKey, sessionPickle] of Object.entries(state.sessions)) {
      const classified = await classifySession(
        sessionPickle,
        key,
        peerKey,
        backends,
        input.continuity,
      );
      statuses[peerKey] = classified.status;
      if (classified.status === "receive-only") {
        legacySessions[peerKey] = sessionPickle;
        report.receiveOnly += 1;
        continue;
      }
      if (!classified.session) {
        statuses[peerKey] = "history-only";
        continue;
      }
      sessions[peerKey] = {
        lib: "vodozemac",
        protocol: 2,
        pickle: classified.session.pickle(key),
      };
      classified.session.free();
      if (classified.status === "imported-validated") {
        report.validated += 1;
      } else {
        // Sin evidencia de continuación se conserva también la sesión libolm
        // como receive-only: es el fallback si la primera prueba falla.
        legacySessions[peerKey] = sessionPickle;
        report.unverified += 1;
      }
    }

    const { account: legacyAccount, sessions: legacyV1, ...rest } = state;
    void legacyV1;
    const next: DeviceStateV2 = {
      ...rest,
      stateVersion: 2,
      stateGeneration: 1,
      accounts: { libolm: legacyAccount, vodozemac },
      sessions,
      sessionStatus: statuses,
      ...(Object.keys(legacySessions).length > 0 ? { legacySessions } : {}),
    };
    return { ok: true, state: next, report };
  } finally {
    importedAccount?.free();
    libolmAccount?.free();
  }
}

/**
 * Guarda capacidades observadas sin permitir que un peer oculte una ya vista.
 *
 * Una retirada legítima de protocolo exige un reset explícito de confianza; no
 * se acepta como una simple actualización de snapshot.
 */
export function recordPeerCapabilities(
  state: Pick<DeviceStateV2, "peerCapabilities">,
  peerKey: string,
  next: PeerCapabilities,
): void {
  if (
    !peerKey ||
    !next.snapshotId ||
    !next.checkedAt ||
    !Array.isArray(next.protocols) ||
    next.protocols.some((protocol) => !Number.isInteger(protocol) || protocol < 1)
  ) {
    throw new RatchetError("Capacidades del peer inválidas.", "invalid-input");
  }
  const previous = state.peerCapabilities?.[peerKey];
  if (previous) {
    const hidden = previous.protocols.filter((protocol) => !next.protocols.includes(protocol));
    if (hidden.length > 0) {
      throw new RatchetError(
        `El peer ocultó protocolos ya observados: ${hidden.join(", ")}.`,
        "invalid-input",
      );
    }
  }
  (state.peerCapabilities ??= {})[peerKey] = {
    protocols: [...new Set(next.protocols)].sort((left, right) => left - right),
    snapshotId: next.snapshotId,
    checkedAt: next.checkedAt,
  };
}
