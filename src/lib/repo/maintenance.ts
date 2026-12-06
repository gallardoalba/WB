import { dbMetrics, getDb, type DbMetrics } from "../db";
import { DELIVERY_INCIDENT_REASON } from "../domain";
import { pruneCoverCache } from "../covers";
import { purgeSearchMisses } from "../search-misses";
import { listingTitle, notify } from "./notifications";
import { purgeNewsletterSubscriptions } from "./newsletter";
import { expireDueSuspensions } from "./users";

let lastExpiryRun = Number.NEGATIVE_INFINITY;

/**
 * Igual que `expireStaleRequests`, pero como mucho una vez cada `minutes` por
 * proceso: el render no debe pagar un SELECT extra en cada visita.
 *
 * Se mide con `performance.now()` (reloj monótono del proceso) y no con
 * `Date.now()`: esto corre dentro de `after()`, que Next también ejecuta en el
 * prerender, y ahí leer la hora del sistema es un error de construcción.
 */
export function expireStaleRequestsThrottled(minutes = 5, days = 14): number {
  const mark = performance.now();
  if (mark - lastExpiryRun < minutes * 60_000) return 0;
  lastExpiryRun = mark;
  return expireStaleRequests(days);
}

/** Expira solicitudes pendientes antiguas y avisa a quien las envió. */
export function expireStaleRequests(days = 14): number {
  const db = getDb();
  const stale = db
    .prepare(
      `SELECT id, requester_id, listing_id, created_at FROM requests
       WHERE status = 'pending' AND created_at < strftime('%Y-%m-%dT%H:%M:%fZ','now', ?)`,
    )
    .all(`-${days} days`) as {
    id: string;
    requester_id: string;
    listing_id: string;
    created_at: string;
  }[];

  if (stale.length === 0) return 0;

  db.transaction(() => {
    // La condición de estado se repite en el UPDATE: entre el SELECT y la
    // escritura otra conexión puede haber aceptado la solicitud, y expirarla
    // dejaría el ejemplar reservado sin un intercambio que lo sostenga.
    const update = db.prepare(
      `UPDATE requests SET status = 'expired', updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
        WHERE id = ? AND status = 'pending'`,
    );
    for (const request of stale) {
      if (update.run(request.id).changes !== 1) continue;
      notify({
        userId: request.requester_id,
        type: "expired",
        title: "Tu solicitud ha expirado",
        body: `Nadie respondió a tu solicitud de «${listingTitle(request.listing_id)}».`,
        listingId: request.listing_id,
        requestId: request.id,
      });
    }
  })();

  return stale.length;
}

/**
 * Recordatorio suave para intercambios aceptados que llevan días sin avanzar.
 *
 * No caduca ni libera el ejemplar: el libro puede estar en tránsito y cerrar el
 * intercambio por inactividad sería peor que recordarlo. Se envía como mucho
 * una vez cada `days` por intercambio; los avisos de tipo `accepted` de la
 * bandeja sirven de marca (el título se guarda traducido, el tipo no) para no
 * añadir otra columna ni otra migración. Se limita a 50 por pasada para que un
 * histórico grande no genere una ráfaga de avisos de golpe.
 *
 * Una incidencia abierta deja el intercambio fuera: ni quien dice que el libro
 * no llegó ni la otra parte tienen que firmar nada mientras decide moderación.
 */
export function remindStaleAcceptedRequests(days = 7): number {
  const db = getDb();
  const stale = db
    .prepare(
      `SELECT r.id, r.listing_id, r.owner_id, r.requester_id,
              r.owner_confirmed_at, r.requester_confirmed_at
         FROM requests r
        WHERE r.status = 'accepted'
          AND r.updated_at < strftime('%Y-%m-%dT%H:%M:%fZ','now', ?)
          AND NOT EXISTS (
            SELECT 1 FROM notifications n
             WHERE n.request_id = r.id
               AND n.type = 'accepted'
               AND n.created_at > strftime('%Y-%m-%dT%H:%M:%fZ','now', ?)
          )
          AND NOT EXISTS (
            SELECT 1 FROM reports rp
             WHERE rp.target_type = 'request'
               AND rp.target_id = r.id
               AND rp.status = 'open'
               AND rp.reason = ?
          )
        ORDER BY r.updated_at ASC
        LIMIT 50`,
    )
    .all(`-${days} days`, `-${days} days`, DELIVERY_INCIDENT_REASON) as {
    id: string;
    listing_id: string;
    owner_id: string;
    requester_id: string;
    owner_confirmed_at: string | null;
    requester_confirmed_at: string | null;
  }[];

  if (stale.length === 0) return 0;

  db.transaction(() => {
    for (const request of stale) {
      const title = listingTitle(request.listing_id);
      // Solo se recuerda a quien aún no ha firmado: si una parte ya confirmó,
      // la otra no necesita que le pidan lo mismo que ya hizo.
      if (!request.owner_confirmed_at) {
        notify({
          userId: request.owner_id,
          type: "accepted",
          title: "Recordatorio: falta confirmar la entrega",
          body: `«${title}» · Lleváis unos días sin confirmar la entrega. Si ya lo has entregado o enviado, confírmalo para cerrar el intercambio.`,
          listingId: request.listing_id,
          requestId: request.id,
          link: `/intercambios?t=${request.id}`,
          private: true,
        });
      }
      if (!request.requester_confirmed_at) {
        notify({
          userId: request.requester_id,
          type: "accepted",
          title: "Recordatorio: falta confirmar la recepción",
          body: `«${title}» · Lleváis unos días sin confirmar la recepción. Si ya tienes el libro, confirma que lo has recibido.`,
          listingId: request.listing_id,
          requestId: request.id,
          link: `/intercambios?t=${request.id}`,
          private: true,
        });
      }
    }
  })();

  return stale.length;
}
/** Retención por defecto del historial cifrado: un año. `0` = conservar siempre. */
const DEFAULT_MESSAGE_RETENTION_DAYS = 365;

function messageRetentionDays(): number {
  const raw = process.env.MESSAGE_RETENTION_DAYS?.trim();
  // Sin la variable se aplica el año por defecto; `0` explícito desactiva la poda.
  if (!raw) return DEFAULT_MESSAGE_RETENTION_DAYS;
  const days = Number(raw);
  if (!Number.isFinite(days) || days <= 0) return 0;
  // Tope de diez años: por encima, el operador debe revisar la política.
  return Math.min(Math.floor(days), 3650);
}

/**
 * Poda el historial de mensajes y las claves de un solo uso ya gastadas.
 *
 * Los sobres cuelgan de `messages`/`dm_messages` con `ON DELETE CASCADE`, así
 * que borrar el mensaje borra su sobre. Por defecto se conserva un año
 * (`DEFAULT_MESSAGE_RETENTION_DAYS`); `MESSAGE_RETENTION_DAYS=0` desactiva la
 * poda y un valor mayor ajusta la ventana.
 */
export function purgeOldMessages(retentionDays = messageRetentionDays()): {
  messages: number;
  directMessages: number;
  orphanEnvelopes: number;
  usedOneTimeKeys: number;
} {
  if (retentionDays <= 0) {
    return { messages: 0, directMessages: 0, orphanEnvelopes: 0, usedOneTimeKeys: 0 };
  }
  const db = getDb();
  const cutoff = new Date(Date.now() - retentionDays * 24 * 60 * 60 * 1000).toISOString();
  return db.transaction(() => {
    const messages = db.prepare("DELETE FROM messages WHERE created_at < ?").run(cutoff).changes;
    const directMessages = db
      .prepare("DELETE FROM dm_messages WHERE created_at < ?")
      .run(cutoff).changes;
    // Higiene para bases antiguas: un sobre sin mensaje ya no sirve para nada.
    const orphanEnvelopes =
      db
        .prepare(
          "DELETE FROM message_envelopes WHERE NOT EXISTS (SELECT 1 FROM messages m WHERE m.id = message_envelopes.message_id)",
        )
        .run().changes +
      db
        .prepare(
          "DELETE FROM dm_message_envelopes WHERE NOT EXISTS (SELECT 1 FROM dm_messages m WHERE m.id = dm_message_envelopes.message_id)",
        )
        .run().changes;
    const usedOneTimeKeys = db
      .prepare("DELETE FROM device_one_time_keys_used WHERE claimed_at < ?")
      .run(cutoff).changes;
    return { messages, directMessages, orphanEnvelopes, usedOneTimeKeys };
  })();
}

export type MaintenanceReport = {
  expiredRequests: number;
  sessions: number;
  throttle: number;
  authAttempts: number;
  notifications: number;
  events: number;
  audit: number;
  /** Denuncias ya resueltas que se han tirado (retención: un año). */
  resolvedReports: number;
  /** Suspensiones temporales que han vencido y se han levantado. */
  expiredSuspensions: number;
  /** Apelaciones resueltas que se han tirado (retención: dos años). */
  appeals: number;
  /** Intercambios aceptados a los que se ha recordado que falta confirmar. */
  acceptedReminders: number;
  covers: number;
  /** Mensajes de los últimos 30 días que aún llevan sobres de v1. */
  legacyV1Messages: number;
  /** Suscripciones al boletín borradas por antigüedad. */
  newsletterSubscriptions: number;
  /** Mensajes de intercambio borrados por `MESSAGE_RETENTION_DAYS`. */
  messages: number;
  /** Mensajes directos borrados por `MESSAGE_RETENTION_DAYS`. */
  directMessages: number;
  /** Sobres huérfanos retirados junto con la poda. */
  orphanEnvelopes: number;
  /** Claves de un solo uso ya gastadas y caducadas. */
  usedOneTimeKeys: number;
  /** Tamaño de la base y del WAL, ya después del checkpoint. */
  db: DbMetrics;
};

/**
 * Tareas periódicas: caducar solicitudes antiguas y purgar datos que ya no
 * hacen falta. Pensada para un cron (no para el camino de render).
 */
export function runMaintenance(): MaintenanceReport {
  const db = getDb();
  const expiredRequests = expireStaleRequests();
  const daysAgo = (days: number) => new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();
  const changes = (sql: string, ...params: unknown[]) =>
    db.prepare(sql).run(...params).changes;

  const sessions = changes(
    "DELETE FROM sessions WHERE expires_at <= strftime('%Y-%m-%dT%H:%M:%fZ','now')",
  );
  const throttle = changes("DELETE FROM throttle WHERE created_at < ?", daysAgo(1));
  // La cuota antigua del claim guardaba `llamante:destino` en la clave. Deja de
  // escribirse, pero las filas que queden se borran ya en vez de esperar a que
  // caduquen por edad.
  changes("DELETE FROM throttle WHERE bucket = 'device:claim:caller-target'");
  const authAttempts = changes("DELETE FROM auth_attempts WHERE created_at < ?", daysAgo(1));
  // Antes de 1.1.6 la clave era `cuenta|IP`, que vinculaba ambos datos. Las
  // nuevas no lo hacen; las antiguas se borran sin esperar a caducar, pero sin
  // tocar `cuenta|totp`, que es el contador vigente del segundo factor.
  changes(
    "DELETE FROM auth_attempts WHERE instr(attempt_key, '|') > 0 AND attempt_key NOT LIKE '%|totp'",
  );
  // Avisos leídos > 90 días y cualquier aviso > 180 (aunque nunca se abriera),
  // más el rastro de actividad viejo.
  const notifications =
    changes("DELETE FROM notifications WHERE read_at IS NOT NULL AND created_at < ?", daysAgo(90)) +
    changes("DELETE FROM notifications WHERE created_at < ?", daysAgo(180));
  // Si el libro de un aviso desapareció, el enlace quedaría roto: se limpia el
  // puntero (el enlace se reconstruye desde el tipo y el resto de columnas).
  changes(
    `UPDATE notifications SET book_id = NULL
      WHERE book_id IS NOT NULL AND book_id NOT IN (SELECT id FROM books)`,
  );
  const events = changes("DELETE FROM events WHERE created_at < ?", daysAgo(180));
  // La auditoría de moderación se poda a los 730 días, que es lo que publica la
  // política de privacidad. `AUDIT_RETENTION_DAYS=0` la conserva sin límite para
  // quien prefiera el histórico completo (y así lo tiene que decir la política).
  const auditSetting = process.env.AUDIT_RETENTION_DAYS?.trim();
  const auditDays = auditSetting === "0" ? 0 : Number(auditSetting ?? 730) || 730;
  const audit =
    auditDays > 0
      ? changes("DELETE FROM admin_audit WHERE created_at < ?", daysAgo(auditDays))
      : 0;
  // Las denuncias resueltas se tiran al año: guardan el texto libre de quien
  // denuncia, que puede hablar de terceras personas, y el histórico de
  // moderación que hace falta conservar ya está en `admin_audit`.
  const resolvedReports = changes(
    "DELETE FROM reports WHERE status <> 'open' AND created_at < ?",
    daysAgo(365),
  );

  // Una suspensión temporal se levanta al vencer, sin esperar a que alguien se
  // acuerde. El acceso también lo comprueba, por si el cron va con retraso.
  // Las apelaciones resueltas guardan texto libre: mismo plazo que la
  // auditoría (dos años) y nunca se tocan las abiertas.
  // Cuánto queda de v1: es el dato que dice si ya se puede poner
  // `E2E_V1_SUNSET` sin dejar a nadie sin poder escribir. Se cuentan los dos
  // buzones: intercambios y mensajes directos apagan v1 en la misma fecha.
  const legacyV1Messages = (
    db
      .prepare(
        `SELECT (SELECT COUNT(DISTINCT m.id) FROM messages m
                   JOIN message_envelopes e ON e.message_id = m.id AND e.protocol = 1
                  WHERE m.created_at > :desde)
              + (SELECT COUNT(DISTINCT d.id) FROM dm_messages d
                   JOIN dm_message_envelopes e ON e.message_id = d.id AND e.protocol = 1
                  WHERE d.created_at > :desde) AS value`,
      )
      .get({ desde: daysAgo(30) }) as { value: number }
  ).value;

  const appeals = changes(
    "DELETE FROM appeals WHERE status <> 'open' AND created_at < ?",
    daysAgo(730),
  );

  const expiredSuspensions = expireDueSuspensions();
  for (const userId of expiredSuspensions) {
    notify({
      userId,
      type: "moderation",
      title: "Tu cuenta vuelve a estar activa",
      body: "Puedes volver a entrar y publicar ejemplares.",
    });
  }

  const acceptedReminders = remindStaleAcceptedRequests();
  // Las búsquedas sin resultados se guardan por día para mejorar el catálogo;
  // no hacen falta más de seis meses.
  purgeSearchMisses(180);
  // Las bajas del boletín y las altas que nunca se confirmaron también caducan:
  // no tiene sentido conservar correos indefinidamente sin consentimiento.
  const newsletter = purgeNewsletterSubscriptions();
  const newsletterSubscriptions = newsletter.unsubscribed + newsletter.pending;
  // Opt-in: sin `MESSAGE_RETENTION_DAYS` devuelve ceros y no toca el historial.
  const purgedMessages = purgeOldMessages();

  // Las portadas cacheadas se acumulan con cada ISBN visitado: se olvidan las
  // que nadie ha pedido en medio año.
  const covers = pruneCoverCache();

  // SQLite no devuelve el espacio al sistema al borrar filas y el WAL crece
  // hasta el siguiente checkpoint: sin esto, la base solo engorda. `optimize`
  // es barato (recalcula estadísticas cuando toca) y el checkpoint trunca el
  // WAL, que es lo que ocupa disco entre reinicios.
  try {
    db.pragma("optimize");
    db.pragma("wal_checkpoint(TRUNCATE)");
  } catch (error) {
    // Un checkpoint fallido (otra conexión leyendo, por ejemplo) no debe
    // invalidar el resto del mantenimiento.
    console.warn("[maintenance] no se pudo compactar la base", error);
  }

  return {
    expiredRequests,
    sessions,
    throttle,
    authAttempts,
    notifications,
    events,
    audit,
    resolvedReports,
    expiredSuspensions: expiredSuspensions.length,
    appeals,
    acceptedReminders,
    covers,
    newsletterSubscriptions,
    messages: purgedMessages.messages,
    directMessages: purgedMessages.directMessages,
    orphanEnvelopes: purgedMessages.orphanEnvelopes,
    usedOneTimeKeys: purgedMessages.usedOneTimeKeys,
    legacyV1Messages,
    // Se mide **después** del checkpoint: es el tamaño que ocupa de verdad.
    db: dbMetrics(),
  };
}

