import { createHash, randomUUID } from "node:crypto";
import { getDb } from "../db";
import { ApiError } from "../errors";
import { deviceDirectoryLine, revokedSlotDirectoryLine } from "../key-directory-format";
import { getReaderJourney } from "./journey";
import { cancelExchangesForAccount } from "./requests";
import { nowIso } from "./shared";
import { getUserById } from "./users";
import { pseudonymizeEmail } from "../throttle";
import { removeUploadedCover } from "../covers";

export function deleteAccount(userId: string): void {
  const db = getDb();
  const account = getUserById(userId);
  const pendingEmail =
    (
      db.prepare("SELECT pending_email FROM users WHERE id = ?").get(userId) as
        | { pending_email: string | null }
        | undefined
    )?.pending_email ?? null;
  const anonymousEmail = `deleted-${randomUUID()}@wanderbibliothek.invalid`;
  // Obras de las que esta cuenta era titular: si no queda ninguna copia activa,
  // la portada subida deja de tener sentido y se borra tras el commit.
  const ownedBooks = db
    .prepare("SELECT DISTINCT book_id FROM listings WHERE owner_id = ?")
    .all(userId) as { book_id: string }[];

  db.transaction(() => {
    // El ejemplar no se borra (las solicitudes lo referencian), pero sus notas
    // son texto libre de la persona —«lo dejé a nombre de…»— y no tienen por
    // qué sobrevivir a la cuenta: fuera antes de retirarlo.
    db.prepare(
      `UPDATE listings
          SET status = 'removed', notes = '', city = '', search_key = '',
              distance_km = NULL, created_at = '1970-01-01T00:00:00.000Z'
        WHERE owner_id = ?`,
    ).run(userId);
    // Cancelar sin más dejaría los ejemplares de la otra parte en `reserved`
    // para siempre; el helper reutiliza la misma transición que la UI.
    cancelExchangesForAccount(userId);
    // Los enlaces pendientes contienen tokens y el correo de la persona. Hay
    // que borrar también los dirigidos a una dirección nueva aún sin confirmar:
    // de lo contrario la baja conservaría el correo pendiente en la cola.
    for (const email of [account?.email, pendingEmail]) {
      if (email) {
        db.prepare("DELETE FROM jobs WHERE kind = 'mail' AND target = ?").run(email);
        // Los limitadores guardan un pseudónimo diario del correo: se borra el
        // del día para que la baja no deje ni ese rastro.
        const key = pseudonymizeEmail(email);
        db.prepare("DELETE FROM throttle WHERE throttle_key = ?").run(key);
        db.prepare("DELETE FROM auth_attempts WHERE attempt_key IN (?, ?)").run(
          key,
          `${key}|totp`,
        );
      }
    }
    const reauthKey = `reauth:${createHash("sha256").update(userId).digest("hex")}`;
    db.prepare("DELETE FROM auth_attempts WHERE attempt_key = ?").run(reauthKey);
    // La ciudad no sobrevive a la baja: junto con las fechas del historial que
    // sí se conserva, identifica a la persona en un pueblo. El nombre y el
    // correo ya no dicen quién era, pero «Stuttgart, marzo y abril» sí.
    db.prepare(
      `UPDATE users
          SET name = 'Cuenta eliminada', email = ?, bio = '', city = '', is_suspended = 1,
              is_admin = 0, is_moderator = 0,
              pending_email = NULL, email_verified_at = NULL, email_notifications = 0,
              suspended_until = NULL, suspension_reason = NULL,
              password_hash = ?, public_key = NULL, public_key_id = NULL,
              totp_secret = NULL, totp_enabled_at = NULL, totp_last_step = NULL
        WHERE id = ?`,
    ).run(anonymousEmail, hashPlaceholder(), userId);
    db.prepare("DELETE FROM sessions WHERE user_id = ?").run(userId);
    db.prepare("DELETE FROM favorites WHERE user_id = ?").run(userId);
    db.prepare("DELETE FROM book_wants WHERE user_id = ?").run(userId);
    db.prepare("DELETE FROM reading_states WHERE user_id = ?").run(userId);
    // Resto de datos personales: avisos, tokens de cuenta, bloqueos en ambos
    // sentidos y marcas de lectura.
    db.prepare("DELETE FROM notifications WHERE user_id = ?").run(userId);
    db.prepare("DELETE FROM account_tokens WHERE user_id = ?").run(userId);
    db.prepare("DELETE FROM totp_recovery_codes WHERE user_id = ?").run(userId);
    db.prepare("DELETE FROM request_archives WHERE user_id = ?").run(userId);
    db.prepare("DELETE FROM availability_alerts WHERE user_id = ?").run(userId);
    // Los dispositivos suscritos a los avisos apuntan a esta cuenta: fuera.
    db.prepare("DELETE FROM push_subscriptions WHERE user_id = ?").run(userId);
    // El boletín es un consentimiento aparte, pero borrar la cuenta lo retira:
    // no debe quedar la dirección en la tabla de marketing.
    db.prepare("DELETE FROM newsletter_subscriptions WHERE user_id = ?").run(userId);
    for (const email of [account?.email, pendingEmail]) {
      if (email) db.prepare("DELETE FROM newsletter_subscriptions WHERE email = ?").run(email);
    }
    db.prepare("DELETE FROM blocks WHERE blocker_id = ? OR blocked_id = ?").run(userId, userId);
    // Conversaciones directas: se van enteras (las dos partes dejan de tenerlas).
    db.prepare(
      "DELETE FROM dm_messages WHERE thread_id IN (SELECT id FROM dm_threads WHERE user_a = ? OR user_b = ?)",
    ).run(userId, userId);
    db.prepare("DELETE FROM dm_threads WHERE user_a = ? OR user_b = ?").run(userId, userId);
    db.prepare("DELETE FROM dm_reads WHERE user_id = ?").run(userId);
    db.prepare("DELETE FROM request_reads WHERE user_id = ?").run(userId);
    db.prepare("DELETE FROM reports WHERE reporter_id = ?").run(userId);
    // Expedientes que apuntan a la cuenta: apelaciones y denuncias contra ella
    // no deben sobrevivir a la baja.
    db.prepare("DELETE FROM appeals WHERE user_id = ?").run(userId);
    db.prepare("DELETE FROM reports WHERE target_type = 'user' AND target_id = ?").run(userId);
    // La fila de `users` se anonimiza, así que los `ON DELETE CASCADE` no se
    // disparan. Hay que borrar a mano todo lo que sigue apuntando a la cuenta:
    // reseñas (también las recibidas) y likes.
    db.prepare("DELETE FROM reviews WHERE author_id = ? OR target_id = ?").run(userId, userId);

    // Contenido propio: fuera. Si un comentario tiene respuestas se deja el
    // hueco (sin texto) para no romper la conversación de los demás.
    const ownComments = db
      .prepare("SELECT id FROM book_comments WHERE author_id = ?")
      .all(userId) as { id: string }[];
    const hasReplies = db.prepare(
      "SELECT 1 FROM book_comments WHERE parent_id = ? AND status <> 'deleted' LIMIT 1",
    );
    const tombstone = db.prepare(
      "UPDATE book_comments SET status = 'deleted', body = '' WHERE id = ?",
    );
    const hardDelete = db.prepare("DELETE FROM book_comments WHERE id = ?");
    for (const comment of ownComments) {
      if (hasReplies.get(comment.id)) tombstone.run(comment.id);
      else hardDelete.run(comment.id);
    }
    db.prepare("DELETE FROM book_comment_likes WHERE user_id = ?").run(userId);
    db.prepare("DELETE FROM reading_lists WHERE owner_id = ?").run(userId);
    db.prepare("DELETE FROM follows WHERE follower_id = ? OR followed_id = ?").run(userId, userId);
    // Claves de dispositivo e historial: la fila de `users` se anonimiza, así
    // que los `ON DELETE CASCADE` **no** se disparan. Antes de borrar las
    // filas se deja constancia en el registro append-only: una cuenta que deja
    // de existir no puede seguir apareciendo como titular de una clave activa.
    const at = nowIso();
    const lastLine = db.prepare(
      "SELECT line FROM key_directory_log WHERE user_id = ? AND slot = ? ORDER BY seq DESC LIMIT 1",
    );
    const insertLine = db.prepare(
      "INSERT INTO key_directory_log (user_id, slot, line, created_at) VALUES (?, ?, ?, ?)",
    );
    const devices = db
      .prepare("SELECT device_id, identity_key, signing_key FROM device_keys WHERE user_id = ?")
      .all(userId) as { device_id: string; identity_key: string; signing_key: string }[];
    for (const device of devices) {
      const slot = `device:${device.device_id}`;
      const line = deviceDirectoryLine({
        userId,
        deviceId: device.device_id,
        identityKey: device.identity_key,
        signingKey: device.signing_key,
        updatedAt: at,
        revokedAt: at,
      });
      if ((lastLine.get(userId, slot) as { line: string } | undefined)?.line !== line) {
        insertLine.run(userId, slot, line, at);
      }
    }
    const slots = db
      .prepare("SELECT platform FROM user_keys WHERE user_id = ?")
      .all(userId) as { platform: string }[];
    for (const slot of slots) {
      const line = revokedSlotDirectoryLine({ userId, platform: slot.platform, at });
      if ((lastLine.get(userId, slot.platform) as { line: string } | undefined)?.line !== line) {
        insertLine.run(userId, slot.platform, line, at);
      }
    }
    db.prepare("DELETE FROM device_one_time_keys WHERE user_id = ?").run(userId);
    db.prepare("DELETE FROM device_keys WHERE user_id = ?").run(userId);
    db.prepare("DELETE FROM user_keys WHERE user_id = ?").run(userId);
    db.prepare("DELETE FROM public_key_history WHERE user_id = ?").run(userId);
  })();

  // Fuera de la transacción: borrar ficheros no se puede deshacer. Solo se
  // retira la portada si la obra ya no tiene ninguna copia publicada.
  for (const { book_id } of ownedBooks) {
    const stillListed = db
      .prepare("SELECT 1 FROM listings WHERE book_id = ? AND status <> 'removed' LIMIT 1")
      .get(book_id);
    if (stillListed) continue;
    removeUploadedCover(book_id);
    db.prepare("UPDATE books SET cover_url = NULL WHERE id = ?").run(book_id);
  }
}

function hashPlaceholder(): string {
  return `deleted$${randomUUID()}$${randomUUID()}`;
}

export function exportAccountData(userId: string) {
  const db = getDb();
  const user = getUserById(userId);
  if (!user) throw new ApiError(404, "La cuenta no existe.");

  const listings = db
    .prepare(
      `SELECT l.id, b.title, b.author, l.condition, l.city, l.status, l.created_at
       FROM listings l JOIN books b ON b.id = l.book_id WHERE l.owner_id = ?`,
    )
    .all(userId);

  const requests = db
    .prepare(
      `SELECT r.id, r.status, r.created_at, b.title AS book
       FROM requests r
       JOIN listings l ON l.id = r.listing_id
       JOIN books b ON b.id = l.book_id
       WHERE r.requester_id = ? OR r.owner_id = ?`,
    )
    .all(userId, userId);

  const messages = db
    .prepare(
      `SELECT m.id, m.body, m.ciphertext, m.iv, m.key_id, m.encrypted, m.created_at, m.request_id
       FROM messages m WHERE m.sender_id = ? ORDER BY m.created_at DESC`,
    )
    .all(userId);

  // Todo lo que la persona ha recibido en sus conversaciones (portabilidad).
  const messagesReceived = db
    .prepare(
      `SELECT m.id, m.body, m.ciphertext, m.iv, m.key_id, m.encrypted, m.created_at, m.request_id,
              CASE WHEN u.sign_as = 'community' THEN '' ELSE u.name END AS sender
         FROM messages m
         JOIN requests r ON r.id = m.request_id
         JOIN users u ON u.id = m.sender_id
        WHERE (r.requester_id = ? OR r.owner_id = ?) AND m.sender_id <> ?
        ORDER BY m.created_at DESC`,
    )
    .all(userId, userId, userId);

  // Los sobres de los mensajes de intercambio: sin ellos la exportación no
  // sirve de nada en los mensajes cifrados, porque `messages.ciphertext` se
  // queda a NULL en cuanto el mensaje viaja con sobres (uno por dispositivo).
  // Solo salen los de las conversaciones de las que la cuenta es parte y los
  // dirigidos a sus propias claves; los de la otra parte no son suyos.
  const messageEnvelopes = db
    .prepare(
      `SELECT e.message_id, e.key_id, e.ciphertext, e.iv, e.protocol, e.type
         FROM message_envelopes e
         JOIN messages m ON m.id = e.message_id
         JOIN requests r ON r.id = m.request_id
        WHERE (r.requester_id = ? OR r.owner_id = ?)
          AND (
            e.key_id IN (
              SELECT key_id FROM user_keys WHERE user_id = ?
              UNION SELECT key_id FROM public_key_history WHERE user_id = ?
              UNION SELECT public_key_id FROM users WHERE id = ? AND public_key_id IS NOT NULL
            )
            -- En v2 el sobre se indexa por el dispositivo destinatario, no por
            -- una huella de user_keys: hay que incluir los del propio usuario
            -- o la exportación perdería todos los mensajes cifrados nuevos.
            OR (
              e.protocol = 2
              AND e.key_id IN (SELECT device_id FROM device_keys WHERE user_id = ?)
            )
          )
        ORDER BY e.message_id`,
    )
    .all(userId, userId, userId, userId, userId, userId);

  const favorites = db
    .prepare(
      `SELECT f.created_at, l.id AS listing_id, b.title, b.author
       FROM favorites f
       JOIN listings l ON l.id = f.listing_id
       JOIN books b ON b.id = l.book_id
       WHERE f.user_id = ? ORDER BY f.created_at DESC`,
    )
    .all(userId);

  const bookWants = db
    .prepare(
      `SELECT w.created_at, b.id AS book_id, b.title, b.author
       FROM book_wants w
       JOIN books b ON b.id = w.book_id
       WHERE w.user_id = ? ORDER BY w.created_at DESC`,
    )
    .all(userId);

  const readingStates = db
    .prepare(
      `SELECT rs.status, rs.created_at, rs.updated_at, b.id AS book_id, b.title, b.author
       FROM reading_states rs
       JOIN books b ON b.id = rs.book_id
       WHERE rs.user_id = ? ORDER BY rs.updated_at DESC`,
    )
    .all(userId);

  const reviewsGiven = db
    .prepare(
      `SELECT rv.id, rv.rating, rv.comment, rv.created_at, u.name AS about
       FROM reviews rv JOIN users u ON u.id = rv.target_id
       WHERE rv.author_id = ? ORDER BY rv.created_at DESC`,
    )
    .all(userId);

  const reviewsReceived = db
    .prepare(
      `SELECT rv.id, rv.rating, rv.comment, rv.created_at,
              CASE WHEN u.sign_as = 'community' THEN '' ELSE u.name END AS author
       FROM reviews rv JOIN users u ON u.id = rv.author_id
       WHERE rv.target_id = ? ORDER BY rv.created_at DESC`,
    )
    .all(userId);

  const notifications = db
    .prepare(
      `SELECT id, type, title, body, read_at, created_at
       FROM notifications WHERE user_id = ? ORDER BY created_at DESC`,
    )
    .all(userId);

  const blocks = db
    .prepare(
      `SELECT b.created_at, u.name AS blocked
       FROM blocks b JOIN users u ON u.id = b.blocked_id
       WHERE b.blocker_id = ? ORDER BY b.created_at DESC`,
    )
    .all(userId);

  const reportsFiled = db
    .prepare(
      `SELECT id, target_type, target_id, reason, details, status, created_at
       FROM reports WHERE reporter_id = ? ORDER BY created_at DESC`,
    )
    .all(userId);

  const comments = db
    .prepare(
      `SELECT c.id, b.title AS book, c.body, c.spoiler, c.status, c.created_at
       FROM book_comments c JOIN books b ON b.id = c.book_id
       WHERE c.author_id = ? ORDER BY c.created_at DESC`,
    )
    .all(userId);

  const commentLikes = db
    .prepare(
      `SELECT l.created_at, b.title AS book
       FROM book_comment_likes l
       JOIN book_comments c ON c.id = l.comment_id
       JOIN books b ON b.id = c.book_id
       WHERE l.user_id = ? ORDER BY l.created_at DESC`,
    )
    .all(userId);

  const following = db
    .prepare(
      `SELECT f.created_at, u.name,
              CASE WHEN u.city_precision = 'hidden' OR u.profile_visibility = 'private'
                   THEN '' ELSE u.city END AS city
       FROM follows f JOIN users u ON u.id = f.followed_id
       WHERE f.follower_id = ? ORDER BY f.created_at DESC`,
    )
    .all(userId);

  const followers = db
    .prepare(
      `SELECT f.created_at, u.name,
              CASE WHEN u.city_precision = 'hidden' OR u.profile_visibility = 'private'
                     OR (u.profile_visibility = 'followers' AND NOT EXISTS (
                       SELECT 1 FROM follows f2
                        WHERE f2.follower_id = ? AND f2.followed_id = u.id
                     ))
                   THEN '' ELSE u.city END AS city
       FROM follows f JOIN users u ON u.id = f.follower_id
       WHERE f.followed_id = ? ORDER BY f.created_at DESC`,
    )
    .all(userId, userId);

  const readingLists = db
    .prepare(
      `SELECT id, title, description, created_at FROM reading_lists
       WHERE owner_id = ? ORDER BY created_at DESC`,
    )
    .all(userId);

  const readingListItems = db
    .prepare(
      `SELECT rl.title AS list, b.title AS book, b.author, i.added_at
       FROM reading_list_items i
       JOIN reading_lists rl ON rl.id = i.list_id
       JOIN books b ON b.id = i.book_id
       WHERE rl.owner_id = ? ORDER BY rl.created_at DESC, i.added_at ASC`,
    )
    .all(userId);

  // Mensajería directa: hilos en los que participa la cuenta. Como la de los
  // intercambios, va cifrada de extremo a extremo; aquí solo se exportan los
  // sobres, que el servidor no puede abrir.
  const directThreads = db
    .prepare(
      `SELECT t.id, t.created_at, t.last_message_at,
              CASE WHEN t.user_a = ? THEN ub.name ELSE ua.name END AS with
         FROM dm_threads t
         JOIN users ua ON ua.id = t.user_a
         JOIN users ub ON ub.id = t.user_b
        WHERE t.user_a = ? OR t.user_b = ?
        ORDER BY t.last_message_at DESC`,
    )
    .all(userId, userId, userId);

  const directMessages = db
    .prepare(
      `SELECT m.id, m.thread_id, m.body, m.ciphertext, m.iv, m.key_id,
              m.encrypted, m.created_at,
              CASE WHEN s.sign_as = 'community' THEN '' ELSE s.name END AS sender
         FROM dm_messages m
         JOIN dm_threads t ON t.id = m.thread_id
         JOIN users s ON s.id = m.sender_id
        WHERE t.user_a = ? OR t.user_b = ?
        ORDER BY m.created_at DESC`,
    )
    .all(userId, userId);

  const directEnvelopes = db
    .prepare(
      `SELECT e.message_id, e.key_id, e.ciphertext, e.iv, e.protocol, e.type
         FROM dm_message_envelopes e
         JOIN dm_messages m ON m.id = e.message_id
         JOIN dm_threads t ON t.id = m.thread_id
        WHERE (t.user_a = ? OR t.user_b = ?)
          AND (
            e.key_id IN (
              SELECT key_id FROM user_keys WHERE user_id = ?
              UNION SELECT key_id FROM public_key_history WHERE user_id = ?
              UNION SELECT public_key_id FROM users WHERE id = ? AND public_key_id IS NOT NULL
            )
            OR (
              e.protocol = 2
              AND e.key_id IN (SELECT device_id FROM device_keys WHERE user_id = ?)
            )
          )`,
    )
    .all(userId, userId, userId, userId, userId, userId);

  const accountMeta = db
    .prepare(
      `SELECT created_at, email_verified_at, locale, profile_visibility, city_precision,
              sign_as, dm_policy, show_journey
         FROM users WHERE id = ?`,
    )
    .get(userId) as Record<string, unknown> | undefined;

  const sessions = db
    .prepare(
      `SELECT user_agent, created_at, last_seen_at, expires_at
         FROM sessions WHERE user_id = ? ORDER BY created_at DESC`,
    )
    .all(userId);

  const pushSubscriptions = db
    .prepare(
      `SELECT endpoint, user_agent, created_at
         FROM push_subscriptions WHERE user_id = ? ORDER BY created_at DESC`,
    )
    .all(userId);

  const devices = db
    .prepare(
      `SELECT device_id, identity_key, signing_key, created_at, updated_at, revoked_at
         FROM device_keys WHERE user_id = ? ORDER BY created_at DESC`,
    )
    .all(userId);

  const userKeys = db
    .prepare(
      `SELECT platform, key_id, public_jwk, created_at, updated_at
         FROM user_keys WHERE user_id = ? ORDER BY created_at DESC`,
    )
    .all(userId);

  const availabilityAlerts = db
    .prepare("SELECT city, created_at FROM availability_alerts WHERE user_id = ? ORDER BY created_at DESC")
    .all(userId);

  const requestArchives = db
    .prepare("SELECT request_id, archived_at FROM request_archives WHERE user_id = ? ORDER BY archived_at DESC")
    .all(userId);

  const appeals = db
    .prepare(
      `SELECT id, audit_id, sanction_reason, sanction_at, message, status, resolution,
              created_at, resolved_at, reviewed_by_kind, reviewed_by_name
         FROM appeals WHERE user_id = ? ORDER BY created_at DESC`,
    )
    .all(userId);

  // Una dirección pendiente de confirmar también está guardada: la exportación
  // la incluye (no llega a ser la del perfil, así que no va dentro de `user`).
  const pendingEmail = (
    db.prepare("SELECT pending_email FROM users WHERE id = ?").get(userId) as
      | { pending_email: string | null }
      | undefined
  )?.pending_email ?? null;

  // El boletín tiene su propio consentimiento, pero sus datos también son de la
  // persona y deben salir en la portabilidad.
  const newsletter = db
    .prepare(
      `SELECT email, status, created_at, confirmed_at, unsubscribed_at
         FROM newsletter_subscriptions
        WHERE user_id = ? OR email = ?
        ORDER BY created_at DESC`,
    )
    .all(userId, user.email) as {
    email: string;
    status: string;
    created_at: string;
    confirmed_at: string | null;
    unsubscribed_at: string | null;
  }[];

  return {
    exportedAt: nowIso(),
    // Los mensajes cifrados van como sobre (`ciphertext` + `iv`): solo se
    // pueden leer en el dispositivo que conserva la clave privada.
    encryptionNote:
      "Los mensajes con encrypted = 1 están cifrados de extremo a extremo; el servidor no puede descifrarlos. Los sobres (`messageEnvelopes` y `directEnvelopes`) traen uno por dispositivo y solo se abren con la clave privada de ese dispositivo.",
    user,
    accountMeta: accountMeta ?? null,
    pendingEmail,
    sessions,
    pushSubscriptions,
    devices,
    userKeys,
    availabilityAlerts,
    requestArchives,
    appeals,
    listings,
    requests,
    messages,
    messagesReceived,
    // Un sobre por dispositivo y mensaje: es lo que hace falta para descifrar
    // en el aparato que conserva la clave privada.
    messageEnvelopes,
    favorites,
    bookWants,
    readingStates,
    reviewsGiven,
    reviewsReceived,
    notifications,
    blocks,
    reportsFiled,
    comments,
    commentLikes,
    following,
    followers,
    readingLists,
    readingListItems,
    directThreads,
    directMessages,
    directEnvelopes,
    newsletter,
    journey: getReaderJourney(userId),
  };
}

