import { randomUUID } from "node:crypto";
import { getDb } from "../db";
import { ApiError } from "../errors";
import type { DirectMessageView, DirectThreadView, MessageEnvelopeView } from "../domain";
import { notify } from "./notifications";
import {
  assertVerified,
  getUserById,
  listPublicKeyHistoryEntries,
  listPublicKeyRecords,
  toPublicKeyEntries,
} from "./users";
import {
  assertNoV1WhenV2,
  assertV1StillAllowed,
  assertV2Envelopes,
  FALTAN_SOBRES,
  isBlocked,
  isConstraintError,
  messageEnvelopesFor,
  nowIso,
  type V2MessageInput,
} from "./shared";

/**
 * Mensajes directos cifrados entre dos personas.
 *
 * Solo se puede escribir a quien **te sigue y a quien sigues** (seguimiento
 * mutuo): así nadie recibe mensajes de desconocidos. El servidor no puede leer
 * el contenido —solo guarda el sobre— y un hilo nunca existe sin mensajes: se
 * crea al enviar el primero.
 *
 * Las claves del cifrado son las mismas de la mensajería de los intercambios
 * (ECDH P-256 + HKDF + AES-GCM); lo único que cambia es el `info` de la
 * derivación (`dm:<idA>:<idB>`), de modo que un hilo directo y una conversación
 * de intercambio con la misma persona nunca comparten clave.
 */

export const DM_MAX_MESSAGES = 200;

type ThreadRow = { id: string; user_a: string; user_b: string };

function pair(userId: string, peerId: string): [string, string] {
  return userId < peerId ? [userId, peerId] : [peerId, userId];
}

/** True cuando las dos personas se siguen (las dos filas de `follows`). */
export function mutualFollow(a: string, b: string): boolean {
  const row = getDb()
    .prepare(
      `SELECT
         (SELECT COUNT(*) FROM follows WHERE follower_id = ? AND followed_id = ?) AS forward,
         (SELECT COUNT(*) FROM follows WHERE follower_id = ? AND followed_id = ?) AS back`,
    )
    .get(a, b, b, a) as { forward: number; back: number };
  return row.forward > 0 && row.back > 0;
}

/** ¿La cuenta tiene algún dispositivo v2 activo y no suspendido? */
function hasActiveV2Device(userId: string): boolean {
  return Boolean(
    getDb()
      .prepare(
        `SELECT 1 FROM device_keys d
           JOIN users u ON u.id = d.user_id
          WHERE d.user_id = ? AND d.revoked_at IS NULL AND u.is_suspended = 0
          LIMIT 1`,
      )
      .get(userId),
  );
}

/** Alguna solicitud aceptada o completada entre las dos personas. */
function hasExchangeBetween(a: string, b: string): boolean {
  return Boolean(
    getDb()
      .prepare(
        `SELECT 1 FROM requests
          WHERE ((requester_id = ? AND owner_id = ?) OR (requester_id = ? AND owner_id = ?))
            AND status IN ('accepted', 'completed')
          LIMIT 1`,
      )
      .get(a, b, b, a),
  );
}

/**
 * ¿Puede `viewer` abrir un hilo con `peer`?
 *
 * Manda la preferencia de **quien recibe**: con «seguidores mutuos» hace falta
 * el seguimiento de las dos partes; con «solo tras un intercambio», una
 * solicitud aceptada o completada entre ambas. Y nunca si hay un bloqueo.
 */
export function canDirectMessage(viewer: string, peer: string): boolean {
  if (isBlocked(viewer, peer) || isBlocked(peer, viewer)) return false;
  const target = getUserById(peer);
  // Una cuenta suspendida no debe seguir recibiendo mensajes ni avisos: el
  // hilo ya se bloquea con 404 al abrirlo, pero el envío se colaba.
  if (!target || target.isSuspended) return false;
  return target.dmPolicy === "exchanged"
    ? hasExchangeBetween(viewer, peer)
    : mutualFollow(viewer, peer);
}

/**
 * ¿Estas dos cuentas pueden intercambiar claves de un solo uso?
 *
 * Reclamar una clave consume una del dispositivo ajeno, así que no puede hacerlo
 * cualquiera con sesión abierta: solo quien podría escribirle —mensaje directo
 * permitido o un intercambio entre las dos—. Sin bloqueo de por medio.
 */
export function canExchangeKeys(a: string, b: string): boolean {
  if (isBlocked(a, b) || isBlocked(b, a)) return false;
  if (canDirectMessage(a, b)) return true;
  return hasExchangeBetween(a, b);
}

function threadRow(userId: string, peerId: string): ThreadRow | null {
  const [user_a, user_b] = pair(userId, peerId);
  const row = getDb()
    .prepare("SELECT id, user_a, user_b FROM dm_threads WHERE user_a = ? AND user_b = ?")
    .get(user_a, user_b) as ThreadRow | undefined;
  return row ?? null;
}

/** Una persona sólo puede participar en sus propios hilos. */
function assertThreadParticipant(thread: ThreadRow, viewerId: string): void {
  if (thread.user_a !== viewerId && thread.user_b !== viewerId) {
    throw new ApiError(403, "Esta conversación no es tuya.");
  }
}

/**
 * Estado del hilo con otra persona. `reason` explica por qué no se puede
 * escribir: falta el seguimiento mutuo, hay un bloqueo o a alguna de las dos
 * partes le falta la clave de cifrado.
 */
export function directThread(
  viewerId: string,
  peerId: string,
  options: { before?: string; limit?: number } = {},
): DirectThreadView {
  if (viewerId === peerId) {
    throw new ApiError(409, "No puedes escribirte a ti mismo.");
  }
  const db = getDb();
  const peer = db
    .prepare(
      "SELECT id, name, city, city_precision, profile_visibility, is_suspended FROM users WHERE id = ?",
    )
    .get(peerId) as
    | {
        id: string;
        name: string;
        city: string;
        city_precision: string;
        profile_visibility: string;
        is_suspended: number;
      }
    | undefined;
  if (!peer || peer.is_suspended) throw new ApiError(404, "Esa cuenta no existe.");

  const me = db
    .prepare("SELECT id, name FROM users WHERE id = ?")
    .get(viewerId) as { id: string; name: string } | undefined;
  if (!me) throw new ApiError(404, "Tu cuenta no existe.");

  // La visibilidad del perfil no puede quedarse en la ficha: este endpoint
  // también enseña la ciudad del par. Se aplica la misma regla que
  // `getPublicProfile` para no abrir una puerta trasera a «solo yo» / «solo
  // seguidores».
  const isFollowing = Boolean(
    db
      .prepare("SELECT 1 FROM follows WHERE follower_id = ? AND followed_id = ?")
      .get(viewerId, peerId),
  );
  const peerRestricted =
    viewerId !== peerId &&
    (peer.profile_visibility === "private" ||
      (peer.profile_visibility === "followers" && !isFollowing));

  const myKeys = listPublicKeyRecords(viewerId);
  // Las claves públicas solo se entregan a quien podría intercambiarlas: la
  // misma puerta que usa `/api/users/:id/devices`.
  const peerKeys = canExchangeKeys(viewerId, peerId) ? listPublicKeyRecords(peerId) : [];
  // La ranura web es la que leen los clientes anteriores como clave única.
  const myWeb = myKeys.find((key) => key.platform === "web") ?? myKeys[0] ?? null;
  const peerWeb = peerKeys.find((key) => key.platform === "web") ?? peerKeys[0] ?? null;
  const blocked = isBlocked(viewerId, peerId) || isBlocked(peerId, viewerId);
  // La preferencia de quien recibe decide; con «solo tras un intercambio» el
  // motivo de rechazo sigue siendo el mismo que se lee en la interfaz.
  const allowed = canDirectMessage(viewerId, peerId);

  const hasV1Keys = myKeys.length > 0 && peerKeys.length > 0;
  // Las cuentas solo-v2 también pueden conversar aunque no tengan ranura v1.
  const hasV2Keys = hasActiveV2Device(viewerId) && hasActiveV2Device(peerId);
  const reason: DirectThreadView["reason"] = blocked
    ? "blocked"
    : !allowed
      ? "mutual"
      : !hasV1Keys && !hasV2Keys
        ? "no-key"
        : "ok";

  const thread = threadRow(viewerId, peerId);
  const page = thread
    ? listDirectMessagesPage(thread.id, viewerId, options)
    : { messages: [], hasMore: false };

  return {
    id: thread?.id ?? "",
    peer: {
      id: peer.id,
      name: peer.name,
      city:
        peerRestricted || peer.city_precision === "hidden" ? "" : peer.city,
      keyId: peerWeb?.keyId ?? null,
      keyJwk: peerWeb?.jwk ?? null,
      keys: toPublicKeyEntries(peerKeys),
      history: canExchangeKeys(viewerId, peerId)
        ? listPublicKeyHistoryEntries(peer.id)
        : [],
    },
    me: {
      id: me.id,
      name: me.name,
      keyId: myWeb?.keyId ?? null,
      keyJwk: myWeb?.jwk ?? null,
      keys: toPublicKeyEntries(myKeys),
      history: listPublicKeyHistoryEntries(me.id),
    },
    canMessage: reason === "ok",
    reason,
    messages: page.messages,
    hasMore: page.hasMore,
  };
}

/** Resumen de los hilos directos de una cuenta, para la bandeja de mensajes. */
export function listDirectThreads(viewerId: string): {
  id: string;
  peer: { id: string; name: string };
  lastMessageAt: string | null;
  createdAt: string;
  unread: number;
}[] {
  const rows = getDb()
    .prepare(
      `SELECT t.id, t.created_at, t.last_message_at,
              CASE WHEN t.user_a = ? THEN t.user_b ELSE t.user_a END AS peer_id,
              u.name AS peer_name,
              (SELECT COUNT(*) FROM dm_messages m
                 LEFT JOIN dm_reads r ON r.thread_id = t.id AND r.user_id = ?
                WHERE m.thread_id = t.id AND m.sender_id <> ?
                  AND (r.read_at IS NULL OR m.created_at > r.read_at)) AS unread
         FROM dm_threads t
         JOIN users u ON u.id = CASE WHEN t.user_a = ? THEN t.user_b ELSE t.user_a END
        WHERE t.user_a = ? OR t.user_b = ?
        ORDER BY COALESCE(t.last_message_at, t.created_at) DESC`,
    )
    .all(viewerId, viewerId, viewerId, viewerId, viewerId, viewerId) as Array<{
    id: string;
    created_at: string;
    last_message_at: string | null;
    peer_id: string;
    peer_name: string;
    unread: number;
  }>;

  return rows.map((row) => ({
    id: row.id,
    peer: { id: row.peer_id, name: row.peer_name },
    lastMessageAt: row.last_message_at,
    createdAt: row.created_at,
    unread: row.unread,
  }));
}

type MessageRow = {
  id: string;
  sender_id: string;
  ciphertext: string | null;
  iv: string | null;
  key_id: string | null;
  sender_device_id: string | null;
  encrypted: number;
  created_at: string;
};

function toMessageView(
  row: MessageRow,
  viewerId: string,
  envelopes: MessageEnvelopeView[],
): DirectMessageView {
  return {
    id: row.id,
    senderId: row.sender_id,
    isMine: row.sender_id === viewerId,
    ciphertext: row.ciphertext,
    iv: row.iv,
    keyId: row.key_id,
    senderDeviceId: row.sender_device_id,
    envelopes,
    encrypted: row.encrypted === 1,
    createdAt: row.created_at,
  };
}

/**
 * Página de mensajes del hilo, del más antiguo al más reciente.
 *
 * Se ordena y pagina por `rowid`, no por `created_at`: dos mensajes escritos en
 * el mismo milisegundo mantendrían un orden no determinista y un cursor por
 * fecha podría repetir o saltarse filas. `before` es el id del mensaje más
 * antiguo que ya se tiene; `hasMore` indica si quedan anteriores.
 */
export function listDirectMessagesPage(
  threadId: string,
  viewerId: string,
  options: { before?: string; limit?: number } = {},
): { messages: DirectMessageView[]; hasMore: boolean } {
  const limit = Math.min(Math.max(options.limit ?? DM_MAX_MESSAGES, 1), DM_MAX_MESSAGES);
  const params: unknown[] = [threadId];
  let cursor = "";
  if (options.before) {
    cursor = " AND rowid < (SELECT rowid FROM dm_messages WHERE id = ? AND thread_id = ?)";
    params.push(options.before, threadId);
  }
  params.push(limit + 1);
  const rows = getDb()
    .prepare(
      `SELECT id, sender_id, ciphertext, iv, key_id, encrypted, created_at, sender_device_id
         FROM dm_messages
        WHERE thread_id = ?${cursor}
        ORDER BY rowid DESC
        LIMIT ?`,
    )
    .all(...params) as MessageRow[];
  const hasMore = rows.length > limit;
  const page = rows.slice(0, limit).reverse();
  const envelopes = messageEnvelopesFor(
    "dm_message_envelopes",
    page.map((row) => row.id),
  );
  return {
    messages: page.map((row) => toMessageView(row, viewerId, envelopes.get(row.id) ?? [])),
    hasMore,
  };
}

/** Compatibilidad: los consumidores que solo quieren la última página. */
export function listDirectMessages(
  threadId: string,
  viewerId: string,
  limit = DM_MAX_MESSAGES,
): DirectMessageView[] {
  return listDirectMessagesPage(threadId, viewerId, { limit }).messages;
}

/**
 * Guarda un mensaje cifrado. Solo entre seguimientos mutuos, solo con el sobre
 * (el servidor no acepta texto plano, igual que en los intercambios) y con la
 * huella de la clave de quien envía.
 */
export function sendDirectMessage(
  viewerId: string,
  peerId: string,
  input: {
    clientMessageId?: string;
    keyId?: string;
    ciphertext?: string;
    iv?: string;
    envelopes?: MessageEnvelopeView[];
    v2?: V2MessageInput;
  },
): DirectMessageView {
  assertVerified(viewerId);
  if (!canDirectMessage(viewerId, peerId)) {
    throw new ApiError(403, "Solo puedes escribir a quien también te sigue o con quien has intercambiado un libro.");
  }
  if (isBlocked(viewerId, peerId) || isBlocked(peerId, viewerId)) {
    throw new ApiError(403, "No puedes escribir a esta persona.");
  }
  if (input.v2) assertV2Envelopes(viewerId, peerId, input.v2);

  const envelopes = input.envelopes ?? [];
  const usesV1 = Boolean(input.keyId) || envelopes.length > 0 || Boolean(input.ciphertext && input.iv);
  if (usesV1) {
    assertV1StillAllowed();
    const senderKeys = listPublicKeyRecords(viewerId);
    if (senderKeys.length === 0) {
      throw new ApiError(409, "Publica tu clave de cifrado antes de enviar mensajes.");
    }
    if (!input.keyId || !senderKeys.some((key) => key.keyId === input.keyId)) {
      throw new ApiError(409, "Tu clave de cifrado ha cambiado: recarga la conversación.");
    }
    const peerKeys = listPublicKeyRecords(peerId);
    if (peerKeys.length === 0) {
      throw new ApiError(409, "La otra persona todavía no ha activado el cifrado.");
    }
    if (envelopes.length > 0) {
      const allowed = new Set(peerKeys.map((key) => key.keyId));
      const seen = new Set<string>();
      for (const envelope of envelopes) {
        if (!allowed.has(envelope.keyId)) {
          throw new ApiError(400, "Hay un sobre dirigido a una clave que no es de la otra persona.");
        }
        if (seen.has(envelope.keyId)) {
          throw new ApiError(400, "Hay dos sobres para la misma clave.");
        }
        seen.add(envelope.keyId);
      }
      // Igual que en los intercambios: sin sobre para cada clave activa, algún
      // dispositivo del destinatario se quedaría fuera del mensaje.
      if (peerKeys.some((key) => !seen.has(key.keyId))) {
        throw new ApiError(409, FALTAN_SOBRES);
      }
    }
  }
  if (usesV1 && envelopes.length === 0 && !(input.ciphertext && input.iv)) {
    throw new ApiError(400, "Falta el sobre cifrado.");
  }
  if (!usesV1 && !input.v2) throw new ApiError(400, "Falta el sobre cifrado.");
  assertNoV1WhenV2(viewerId, peerId, { hasV1: usesV1, hasV2: Boolean(input.v2) });
  // Sin sobres es un cliente anterior a la v40: se guarda su único sobre en
  // las columnas de siempre para que su historial siga leyéndose.
  const legacy = usesV1 && envelopes.length === 0;

  const db = getDb();
  const [user_a, user_b] = pair(viewerId, peerId);
  const now = nowIso();
  let duplicateId: string | null = null;
  const thread = db.transaction(() => {
    // Igual que en los intercambios: la comprobación que vale es la de dentro,
    // porque el conjunto de dispositivos puede cambiar entre la de fuera y este
    // `INSERT`.
    if (input.v2) assertV2Envelopes(viewerId, peerId, input.v2);
    assertNoV1WhenV2(viewerId, peerId, {
      hasV1: usesV1,
      hasV2: Boolean(input.v2),
    });
    let row = threadRow(viewerId, peerId);
    if (!row) {
      const id = `dmt_${randomUUID()}`;
      db.prepare(
        "INSERT INTO dm_threads (id, user_a, user_b, created_at, last_message_at) VALUES (?, ?, ?, ?, ?)",
      ).run(id, user_a, user_b, now, now);
      row = { id, user_a, user_b };
    } else {
      db.prepare("UPDATE dm_threads SET last_message_at = ? WHERE id = ?").run(now, row.id);
    }
    if (input.clientMessageId) {
      const existing = db
        .prepare(
          "SELECT id FROM dm_messages WHERE thread_id = ? AND sender_id = ? AND client_message_id = ?",
        )
        .get(row.id, viewerId, input.clientMessageId) as { id: string } | undefined;
      if (existing) {
        duplicateId = existing.id;
        return { thread: row, messageId: existing.id };
      }
    }
    const id = `dmm_${randomUUID()}`;
    try {
      db.prepare(
        `INSERT INTO dm_messages
           (id, thread_id, sender_id, body, ciphertext, iv, key_id, encrypted, created_at, sender_device_id, client_message_id)
         VALUES (?, ?, ?, '', ?, ?, ?, 1, ?, ?, ?)`,
      ).run(
        id,
        row.id,
        viewerId,
        legacy ? input.ciphertext : null,
        legacy ? input.iv : null,
        // `key_id` se queda con la ranura de v1: es lo que entra en el AAD de v1.
        input.keyId ?? null,
        now,
        input.v2?.senderDeviceId ?? null,
        input.clientMessageId ?? null,
      );
    } catch (error) {
      if (input.clientMessageId && isConstraintError(error)) {
        const existing = db
          .prepare(
            "SELECT id FROM dm_messages WHERE thread_id = ? AND sender_id = ? AND client_message_id = ?",
          )
          .get(row.id, viewerId, input.clientMessageId) as { id: string } | undefined;
        if (existing) {
          duplicateId = existing.id;
          return { thread: row, messageId: existing.id };
        }
      }
      throw error;
    }
    const insertEnvelope = db.prepare(
      `INSERT INTO dm_message_envelopes (message_id, key_id, ciphertext, iv, protocol, type)
       VALUES (?, ?, ?, ?, ?, ?)`,
    );
    for (const envelope of envelopes) {
      insertEnvelope.run(id, envelope.keyId, envelope.ciphertext, envelope.iv, 1, null);
    }
    for (const envelope of input.v2?.envelopes ?? []) {
      insertEnvelope.run(id, envelope.recipientDeviceId, envelope.body, "", 2, envelope.type);
    }
    // Quien escribe ha leído lo suyo.
    markRead(db, row.id, viewerId);
    return { thread: row, messageId: id };
  })();

  if (!duplicateId) notifyDirectMessage(peerId, thread.thread.id);

  const saved = db
    .prepare(
      "SELECT id, sender_id, ciphertext, iv, key_id, encrypted, created_at, sender_device_id FROM dm_messages WHERE id = ?",
    )
    .get(thread.messageId) as MessageRow;
  const storedEnvelopes = messageEnvelopesFor("dm_message_envelopes", [saved.id]);
  return toMessageView(saved, viewerId, storedEnvelopes.get(saved.id) ?? []);
}

/**
 * Aviso al destinatario, con tope: un hilo activo no puede convertirse en una
 * máquina de notificaciones. Como mucho uno cada 30 minutos por conversación.
 */
function notifyDirectMessage(peerId: string, threadId: string): void {
  const db = getDb();
  // La notificación no guarda quién escribe: lleva a la bandeja interna, que
  // muestra el nombre del otro lado sin escribirlo en `notifications`. El
  // enlace incluye el hilo para que el tope sea **por conversación**: antes era
  // global y un mensaje de otro hilo se quedaba sin aviso.
  const link = `/mensajes?t=${threadId}`;
  const recent = db
    .prepare(
      `SELECT 1 FROM notifications
        WHERE user_id = ? AND link = ?
          AND created_at > strftime('%Y-%m-%dT%H:%M:%fZ','now','-30 minutes')
        LIMIT 1`,
    )
    .get(peerId, link);
  if (recent) return;

  notify({
    userId: peerId,
    type: "direct",
    title: "Nuevo mensaje directo",
    body: "Tienes un mensaje nuevo.",
    link,
    private: true,
  });
}

function markRead(db: ReturnType<typeof getDb>, threadId: string, userId: string): void {
  db.prepare(
    `INSERT INTO dm_reads (thread_id, user_id, read_at)
     VALUES (?, ?, strftime('%Y-%m-%dT%H:%M:%fZ','now'))
     ON CONFLICT(thread_id, user_id) DO UPDATE SET read_at = excluded.read_at`,
  ).run(threadId, userId);
}

/** Marca el hilo como leído (para el contador de no leídos). */
export function markDirectThreadRead(viewerId: string, peerId: string): void {
  const thread = threadRow(viewerId, peerId);
  if (!thread) return;
  assertThreadParticipant(thread, viewerId);
  markRead(getDb(), thread.id, viewerId);
}

/** Mensajes sin leer de todas las conversaciones directas. */
export function countUnreadDirectMessages(userId: string): number {
  const row = getDb()
    .prepare(
      `SELECT COUNT(*) AS count
         FROM dm_messages m
         JOIN dm_threads t ON t.id = m.thread_id
    LEFT JOIN dm_reads r ON r.thread_id = t.id AND r.user_id = ?
        WHERE (t.user_a = ? OR t.user_b = ?)
          AND m.sender_id <> ?
          AND (r.read_at IS NULL OR m.created_at > r.read_at)`,
    )
    .get(userId, userId, userId, userId) as { count: number };
  return row.count;
}
