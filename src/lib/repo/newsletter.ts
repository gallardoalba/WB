import { createHash, randomBytes, randomUUID } from "node:crypto";

import { getDb } from "../db";
import { enqueueMail } from "../outbox";
import { siteUrl } from "../site";
import { nowIso } from "./shared";

export type NewsletterStatus = "pending" | "confirmed" | "unsubscribed";


const TOKEN_TTL_MS = 48 * 60 * 60 * 1000;

function hash(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

function token(): string {
  return randomBytes(32).toString("base64url");
}

function baseUrl(): string {
  return siteUrl().replace(/\/+$/, "");
}

function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

/**
 * Alta con doble opt-in.
 *
 * Si el correo ya está confirmado no se vuelve a pedir confirmación. Si estaba
 * pendiente o se había dado de baja, se genera un token nuevo y se reenvía el
 * enlace; nunca se envía un boletín sin `confirmed_at`.
 */
export function subscribeNewsletter(email: string, userId: string | null = null): NewsletterStatus {
  const db = getDb();
  const normalized = normalizeEmail(email);

  // El SELECT y el INSERT/UPDATE comparten transacción inmediata: dos altas
  // simultáneas del mismo correo no pueden chocar contra el UNIQUE de email.
  return db.transaction(() => {
    const existing = db
      .prepare("SELECT id, status FROM newsletter_subscriptions WHERE email = ?")
      .get(normalized) as { id: string; status: NewsletterStatus } | undefined;
    if (existing?.status === "confirmed") {
      // No se revela el estado de la suscripción a quien consulta: se avisa al
      // buzón, que es quien puede actuar.
      enqueueMail({
        to: normalized,
        subject: "Ya estás suscrito a Wanderbibliothek",
        text: [
          "Este correo ya recibe el boletín de Wanderbibliothek.",
          "",
          "Si no has sido tú, puedes ignorar este mensaje.",
        ].join("\n"),
      });
      return "pending";
    }

    const confirmation = token();
    const id = existing?.id ?? `nws_${randomUUID()}`;
    const createdAt = nowIso();
    const expiresAt = new Date(Date.now() + TOKEN_TTL_MS).toISOString();

    if (existing) {
      db.prepare(
        `UPDATE newsletter_subscriptions
            SET user_id = COALESCE(?, user_id), status = 'pending', token_hash = ?,
                token_expires_at = ?, unsubscribe_token_hash = NULL,
                unsubscribed_at = NULL, confirmed_at = NULL
          WHERE id = ?`,
      ).run(userId, hash(confirmation), expiresAt, id);
    } else {
      db.prepare(
        `INSERT INTO newsletter_subscriptions
           (id, user_id, email, status, token_hash, token_expires_at, created_at)
         VALUES (?, ?, ?, 'pending', ?, ?, ?)`,
      ).run(id, userId, normalized, hash(confirmation), expiresAt, createdAt);
    }

    enqueueMail({
      to: normalized,
      subject: "Confirma tu suscripción a Wanderbibliothek",
      text: [
        "Hola:",
        "",
        "Has pedido recibir el boletín de Wanderbibliothek. Confirma la suscripción aquí:",
        `${baseUrl()}/newsletter/confirmar?token=${encodeURIComponent(confirmation)}`,
        "",
        "Si no has sido tú, ignora este correo. No se enviará nada sin esta confirmación.",
      ].join("\n"),
    });
    return "pending";
  }).immediate() as NewsletterStatus;
}

export function confirmNewsletter(rawToken: string): boolean {
  const db = getDb();
  const now = nowIso();
  const tokenHash = hash(rawToken);
  const unsubscribe = token();

  // La transición y el token de baja se hacen en una sola sentencia atómica:
  // dos confirmaciones simultáneas no pueden canjear el mismo enlace ni dejar
  // un token de baja que no corresponda al correo enviado.
  const confirmed = db.transaction(() => {
    const row = db
      .prepare(
        `UPDATE newsletter_subscriptions
            SET status = 'confirmed', confirmed_at = ?, token_hash = '',
                unsubscribe_token_hash = ?
          WHERE status = 'pending' AND token_hash = ? AND token_expires_at > ?
          RETURNING id, email`,
      )
      .get(now, hash(unsubscribe), tokenHash, now) as
      | { id: string; email: string }
      | undefined;
    if (!row) return null;

    enqueueMail({
      to: row.email,
      subject: "Suscripción confirmada",
      text: [
        "Tu suscripción al boletín de Wanderbibliothek está confirmada.",
        "",
        `Puedes darte de baja cuando quieras: ${baseUrl()}/newsletter/baja?token=${encodeURIComponent(unsubscribe)}`,
      ].join("\n"),
    });
    return row;
  })();

  return Boolean(confirmed);
}

export function unsubscribeNewsletter(rawToken: string): boolean {
  const db = getDb();
  const changes = db
    .prepare(
      `UPDATE newsletter_subscriptions
          SET status = 'unsubscribed', unsubscribed_at = ?, unsubscribe_token_hash = NULL
        WHERE status = 'confirmed' AND unsubscribe_token_hash = ?`,
    )
    .run(nowIso(), hash(rawToken)).changes;
  return changes > 0;
}

/** Purga bajas antiguas y altas que nunca llegaron a confirmarse. */
export function purgeNewsletterSubscriptions(
  unsubscribedDays = 365,
  pendingDays = 90,
): { unsubscribed: number; pending: number } {
  const db = getDb();
  const unsubscribed = db
    .prepare(
      `DELETE FROM newsletter_subscriptions
        WHERE status = 'unsubscribed'
          AND unsubscribed_at < strftime('%Y-%m-%dT%H:%M:%fZ','now', ?)`,
    )
    .run(`-${unsubscribedDays} days`).changes;
  const pending = db
    .prepare(
      `DELETE FROM newsletter_subscriptions
        WHERE status = 'pending'
          AND token_expires_at < strftime('%Y-%m-%dT%H:%M:%fZ','now', ?)`,
    )
    .run(`-${pendingDays} days`).changes;
  return { unsubscribed, pending };
}

export function newsletterStats(): { pending: number; confirmed: number; unsubscribed: number } {
  const db = getDb();
  const rows = db
    .prepare("SELECT status, COUNT(*) AS n FROM newsletter_subscriptions GROUP BY status")
    .all() as { status: NewsletterStatus; n: number }[];
  const stats = { pending: 0, confirmed: 0, unsubscribed: 0 };
  for (const row of rows) stats[row.status] = row.n;
  return stats;
}
