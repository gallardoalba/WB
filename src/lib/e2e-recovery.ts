/**
 * Recuperación de identidad y operaciones pendientes (C2.3).
 *
 * La máquina de estados es pura respecto de la red: recibe callbacks para
 * crear la identidad, publicarla, revocar la anterior y persistir. El protocolo
 * es publish-before-revoke:
 *
 * - si falla la creación, queda `blocked`;
 * - si falla la publicación, no se revoca nada;
 * - si falla la revocación, el dispositivo nuevo ya está publicado y se
 *   reintenta sin volver a publicar.
 */
import { RatchetError } from "./e2e-ratchet";
import type { PendingOperation, RecoveryState } from "./e2e-migration";

export type RecoveryDependencies = {
  createIdentity(state: RecoveryState): Promise<{ newDeviceId: string }>;
  publish(state: RecoveryState): Promise<void>;
  revoke(state: RecoveryState): Promise<void>;
  persist(state: RecoveryState): Promise<void>;
};

function message(error: unknown): string {
  return error instanceof Error ? error.message : "Error de recuperación.";
}

function withError(state: RecoveryState, error: unknown): RecoveryState {
  return { ...state, lastError: message(error) };
}

export function newRecoveryState(
  oldDeviceId: string,
  startedAt = new Date().toISOString(),
): RecoveryState {
  return { state: "pending", oldDeviceId, newDeviceId: "", startedAt };
}

/** Reintenta una recuperación bloqueada; no toca una completada. */
export function retryRecovery(state: RecoveryState): RecoveryState {
  if (state.state !== "blocked") return state;
  return { ...state, state: "pending", lastError: undefined };
}

/**
 * Avanza hasta donde permitan los callbacks. Nunca revoca antes de publicar.
 * Cada transición se persiste antes de continuar.
 */
export async function runRecovery(
  initial: RecoveryState,
  deps: RecoveryDependencies,
): Promise<RecoveryState> {
  let state = { ...initial };
  if (state.state === "completed" || state.state === "blocked") return state;

  if (state.state === "pending") {
    try {
      const created = await deps.createIdentity(state);
      if (!created.newDeviceId) {
        throw new RatchetError("La identidad nueva no tiene dispositivo.", "persistence");
      }
      state = {
        ...state,
        state: "identity-generated",
        newDeviceId: created.newDeviceId,
        lastError: undefined,
      };
    } catch (error) {
      state = { ...withError(state, error), state: "blocked" };
      await deps.persist(state);
      return state;
    }
    await deps.persist(state);
  }

  if (state.state === "identity-generated") {
    try {
      await deps.publish(state);
      state = { ...state, state: "published", lastError: undefined };
    } catch (error) {
      state = withError(state, error);
      await deps.persist(state);
      return state;
    }
    await deps.persist(state);
  }

  if (state.state === "published") {
    state = { ...state, state: "revoking-old", lastError: undefined };
    await deps.persist(state);
  }

  if (state.state === "revoking-old") {
    try {
      await deps.revoke(state);
      state = { ...state, state: "completed", lastError: undefined };
    } catch (error) {
      state = withError(state, error);
    }
    await deps.persist(state);
  }

  return state;
}

export function newPendingOperation(input: {
  kind: PendingOperation["kind"];
  payload: string;
  idempotencyKey: string;
  createdAt?: string;
  id?: string;
}): PendingOperation {
  if (!input.payload || !input.idempotencyKey) {
    throw new RatchetError("La operación pendiente no tiene payload o clave.", "persistence");
  }
  return {
    id: input.id ?? crypto.randomUUID(),
    kind: input.kind,
    payload: input.payload,
    idempotencyKey: input.idempotencyKey,
    status: "pending",
    attempts: 0,
    createdAt: input.createdAt ?? new Date().toISOString(),
  };
}

export function markOperationSent(operation: PendingOperation): PendingOperation {
  return { ...operation, status: "sent", attempts: operation.attempts + 1, lastError: undefined };
}

export function markOperationFailed(
  operation: PendingOperation,
  error: string,
): PendingOperation {
  return {
    ...operation,
    status: "failed",
    attempts: operation.attempts + 1,
    lastError: error,
  };
}

export function markOperationConfirmed(operation: PendingOperation): PendingOperation {
  return { ...operation, status: "confirmed", lastError: undefined };
}

/**
 * Reconciliación local/remota de una operación (A04).
 *
 * Una respuesta HTTP fallida no prueba que el servidor no aplicara el cambio.
 * `unknown` conserva la operación y su clave de idempotencia; `applied` la
 * confirma; `absent` la deja pendiente para reintentar.
 */
export function reconcilePendingOperation(
  operation: PendingOperation,
  remote: "applied" | "absent" | "unknown",
): PendingOperation {
  if (remote === "applied") return markOperationConfirmed(operation);
  if (remote === "absent") {
    return { ...operation, status: "pending", lastError: undefined };
  }
  return operation;
}
