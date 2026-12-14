import { createHash, randomUUID } from "node:crypto";
import { getDb } from "../db";
import { ApiError } from "../errors";
import type { KeyPlatform, SessionUser } from "../domain";
import { KEY_PLATFORMS } from "../domain";
import { keyIdFromJwk } from "../key-id";
import { DEFAULT_LOCALE, normalizeLocale, type Locale } from "../locale";
import { verifyPassword } from "../password";
import { normalizeText } from "../text";
import { recordSlotInDirectory } from "../transparency";
import { assertPublicName, isConstraintError, nowIso } from "./shared";

const AUTH_WINDOW_MS = 15 * 60 * 1000;
const AUTH_MAX_FAILURES = 6;

export function assertVerified(userId: string): void {
  const flag = process.env.REQUIRE_EMAIL_VERIFICATION;
  // En producción se exige por defecto; `REQUIRE_EMAIL_VERIFICATION=0` es la
  // única forma deliberada de desactivarlo.
  const required = flag === "1" || (flag !== "0" && process.env.NODE_ENV === "production");
  if (!required) return;
  const user = getUserById(userId);
  if (!user?.emailVerified) {
    throw new ApiError(403, "Confirma tu correo antes de continuar.");
  }
}

/* ------------------------------ usuarios ------------------------------ */

type UserRow = {
  id: string;
  name: string;
  email: string;
  city: string;
  bio: string;
  is_admin: number;
  is_moderator: number;
  is_suspended: number;
  suspended_until: string | null;
  email_verified_at: string | null;
  email_notifications: number;
  locale: string;
  profile_visibility: string;
  city_precision: string;
  sign_as: string;
  dm_policy: string;
  show_journey: number;
  onboarding_checklist_dismissed_at: string | null;
};

function toSessionUser(row: UserRow): SessionUser {
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    city: row.city,
    bio: row.bio,
    isAdmin: Boolean(row.is_admin),
    isModerator: Boolean(row.is_moderator),
    isSuspended: Boolean(row.is_suspended),
    suspendedUntil: row.suspended_until,
    emailVerified: Boolean(row.email_verified_at),
    emailNotifications: row.email_notifications !== 0,
    // Sin idioma guardado (o con uno desconocido) la cuenta lee en alemán.
    locale: normalizeLocale(row.locale),
    profileVisibility: oneOf(row.profile_visibility, ["members", "followers", "private"], "members"),
    cityPrecision: oneOf(row.city_precision, ["exact", "hidden"], "exact"),
    signAs: oneOf(row.sign_as, ["name", "community"], "name"),
    dmPolicy: oneOf(row.dm_policy, ["mutual", "exchanged"], "mutual"),
    // Apagado solo cuando la cuenta lo pide: las bases anteriores a la v56
    // reciben 1 en la migración y no cambian de comportamiento.
    showJourney: row.show_journey !== 0,
    onboardingChecklistDismissed: Boolean(row.onboarding_checklist_dismissed_at),
  };
}

/** Valor de una columna de preferencias, con caída al valor por defecto. */
function oneOf<T extends string>(value: string, allowed: readonly T[], fallback: T): T {
  return (allowed as readonly string[]).includes(value) ? (value as T) : fallback;
}

export function getUserById(id: string): SessionUser | null {
  const row = getDb()
    .prepare(
      "SELECT id, name, email, city, bio, is_admin, is_moderator, is_suspended, suspended_until, email_verified_at, email_notifications, locale, profile_visibility, city_precision, sign_as, dm_policy, show_journey, onboarding_checklist_dismissed_at FROM users WHERE id = ?",
    )
    .get(id) as UserRow | undefined;
  return row ? toSessionUser(row) : null;
}

export function getUserWithPassword(
  email: string,
): (SessionUser & { passwordHash: string }) | null {
  const row = getDb()
    .prepare(
      "SELECT id, name, email, city, bio, is_admin, is_moderator, is_suspended, suspended_until, email_verified_at, email_notifications, locale, profile_visibility, city_precision, sign_as, dm_policy, show_journey, onboarding_checklist_dismissed_at, password_hash AS passwordHash FROM users WHERE email = ?",
    )
    .get(email) as (UserRow & { passwordHash: string }) | undefined;
  if (!row) return null;
  return { ...toSessionUser(row), passwordHash: row.passwordHash };
}

/**
 * La cuenta tal y como se le devuelve al cliente: sin el hash de la contraseña.
 *
 * Se escribe campo a campo (y no con `delete` ni con un rest) para que el
 * compilador avise si `SessionUser` gana una propiedad: entonces hay que
 * decidir a mano si esa propiedad puede salir del servidor.
 */
export function publicSessionUser(account: SessionUser & { passwordHash: string }): SessionUser {
  return {
    id: account.id,
    name: account.name,
    email: account.email,
    city: account.city,
    bio: account.bio,
    isAdmin: account.isAdmin,
    isModerator: account.isModerator,
    isSuspended: account.isSuspended,
    suspendedUntil: account.suspendedUntil,
    emailVerified: account.emailVerified,
    emailNotifications: account.emailNotifications,
    locale: account.locale,
    profileVisibility: account.profileVisibility,
    cityPrecision: account.cityPrecision,
    signAs: account.signAs,
    dmPolicy: account.dmPolicy,
    showJourney: account.showJourney,
    onboardingChecklistDismissed: account.onboardingChecklistDismissed,
  };
}

/** Guarda el idioma elegido para que los correos salgan en el idioma correcto. */
export function setUserLocale(userId: string, locale: Locale): void {
  getDb().prepare("UPDATE users SET locale = ? WHERE id = ?").run(locale, userId);
}

/** Quita una suspensión y limpia su motivo y su plazo. */
export function liftSuspension(userId: string): void {
  getDb()
    .prepare(
      `UPDATE users
          SET is_suspended = 0, suspended_until = NULL, suspension_reason = NULL
        WHERE id = ?`,
    )
    .run(userId);
}

/**
 * Cuenta suspendida por su correo, para reenviar el enlace de apelación cuando
 * el primero se pierde. No devuelve nada si no hay sanción vigente.
 */
export function suspendedAccountByEmail(
  email: string,
): { id: string; email: string; reason: string; until: string } | null {
  const row = getDb()
    .prepare(
      `SELECT id, email, COALESCE(suspension_reason, '') AS reason,
              suspended_until AS until
         FROM users
        WHERE email = ? AND is_suspended = 1 AND suspended_until IS NOT NULL
          AND email NOT LIKE 'deleted-%'`,
    )
    .get(email) as { id: string; email: string; reason: string; until: string } | undefined;
  return row ?? null;
}

/**
 * Reactiva las cuentas cuya suspensión temporal ya ha vencido.
 *
 * Devuelve los ids para que quien llame pueda avisar. El cron lo hace cada
 * quince minutos; el acceso también lo comprueba, porque una sanción no debe
 * durar más de lo que dice por el simple hecho de que el cron no haya pasado.
 */
export function expireDueSuspensions(): string[] {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT id FROM users
        WHERE is_suspended = 1 AND suspended_until IS NOT NULL
          AND suspended_until <= strftime('%Y-%m-%dT%H:%M:%fZ','now')`,
    )
    .all() as { id: string }[];
  for (const row of rows) liftSuspension(row.id);
  return rows.map((row) => row.id);
}

export function createUser(input: {
  name: string;
  email: string;
  passwordHash: string;
  city: string;
  /** Idioma de la cuenta; si no se indica, el de la plataforma (alemán). */
  locale?: Locale;
}): SessionUser {
  const db = getDb();
  assertPublicName(input.name);
  const existing = db.prepare("SELECT 1 FROM users WHERE email = ?").get(input.email);
  if (existing) {
    // Mensaje genérico para no revelar si el correo está registrado.
    throw new ApiError(409, "No se pudo crear la cuenta con esos datos. Si ya tienes cuenta, inicia sesión.");
  }
  const id = `usr_${randomUUID()}`;
  try {
    db.prepare(
      "INSERT INTO users (id, name, email, password_hash, city, bio, created_at, locale) VALUES (?, ?, ?, ?, ?, '', ?, ?)",
    ).run(
      id,
      input.name,
      input.email,
      input.passwordHash,
      input.city,
      nowIso(),
      input.locale ?? DEFAULT_LOCALE,
    );
  } catch (error) {
    // Dos registros simultáneos con el mismo correo: el segundo recibe 409.
    if (isConstraintError(error)) {
      throw new ApiError(409, "No se pudo crear la cuenta con esos datos. Si ya tienes cuenta, inicia sesión.");
    }
    throw error;
  }
  const user = getUserById(id);
  if (!user) throw new ApiError(500, "No se pudo crear la cuenta.");
  return user;
}

/* ---------------------------- intentos de acceso ---------------------------- */

export function isAuthBlocked(key: string): boolean {
  const db = getDb();
  const since = new Date(Date.now() - AUTH_WINDOW_MS).toISOString();
  const row = db
    .prepare("SELECT COUNT(*) AS count FROM auth_attempts WHERE attempt_key = ? AND created_at > ?")
    .get(key, since) as { count: number };
  return row.count >= AUTH_MAX_FAILURES;
}

export function recordAuthFailure(key: string): void {
  const db = getDb();
  const now = nowIso();
  db.transaction(() => {
    db.prepare("INSERT INTO auth_attempts (attempt_key, created_at) VALUES (?, ?)").run(key, now);
    const stale = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
    db.prepare("DELETE FROM auth_attempts WHERE created_at < ?").run(stale);
  })();
}

export function clearAuthFailures(key: string): void {
  getDb().prepare("DELETE FROM auth_attempts WHERE attempt_key = ?").run(key);
}

/**
 * Verifica el segundo factor con bloqueo, para las operaciones sensibles.
 *
 * El login ya tiene su propio contador `cuenta|totp`; las rutas de claves,
 * dispositivos, borrado, exportación, contraseña y correo no pueden ser una vía
 * paralela para probar códigos sin límite.
 */
export async function verifySecondFactorWithLockout(userId: string, code: string): Promise<boolean> {
  const key = `totp:${createHash("sha256").update(userId).digest("hex")}`;
  if (isAuthBlocked(key)) {
    throw new ApiError(429, "Demasiados códigos incorrectos. Espera unos minutos antes de volver a probar.");
  }
  const { verifySecondFactor } = await import("./totp");
  const valid = verifySecondFactor(userId, code);
  if (valid) clearAuthFailures(key);
  else recordAuthFailure(key);
  return valid;
}

/**
 * Verifica una contraseña de reautenticación con el mismo bloqueo que el login.
 *
 * Las rutas que piden contraseña (claves, dispositivos, cambio de contraseña,
 * borrado, correo y TOTP) no pueden ser una vía paralela para probar
 * contraseñas sin límite.
 */
export async function verifyPasswordWithLockout(
  userId: string,
  stored: string,
  password: string,
): Promise<boolean> {
  const key = `reauth:${createHash("sha256").update(userId).digest("hex")}`;
  if (isAuthBlocked(key)) {
    throw new ApiError(429, "Demasiados intentos. Espera unos minutos antes de volver a probar.");
  }
  const valid = await verifyPassword(password, stored);
  if (valid) clearAuthFailures(key);
  else recordAuthFailure(key);
  return valid;
}

/** Correo actual y dirección pendiente de confirmar (si la hay). */
export function getAccountEmail(userId: string): {
  email: string;
  pendingEmail: string | null;
} | null {
  const row = getDb()
    .prepare("SELECT email, pending_email FROM users WHERE id = ?")
    .get(userId) as { email: string; pending_email: string | null } | undefined;
  return row ? { email: row.email, pendingEmail: row.pending_email } : null;
}

/**
 * Deja apuntada la dirección nueva. El correo **no** cambia aquí: hace falta
 * abrir el enlace que se manda a esa misma dirección, para que una sesión
 * robada no pueda llevarse la cuenta a un buzón ajeno.
 */
export function requestEmailChange(userId: string, email: string): void {
  const db = getDb();
  const current = db.prepare("SELECT email FROM users WHERE id = ?").get(userId) as
    | { email: string }
    | undefined;
  if (!current) throw new ApiError(404, "La cuenta no existe.");
  if (current.email === email) throw new ApiError(422, "Ese es el correo que ya tienes.");

  // Aquí sí se dice que está ocupado: quien llega hasta este formulario ya ha
  // demostrado que es la cuenta (sesión y contraseña), y sin el aviso la
  // persona se quedaría esperando un enlace que nunca se manda.
  const taken = db.prepare("SELECT 1 FROM users WHERE email = ? AND id <> ?").get(email, userId);
  if (taken) throw new ApiError(409, "Ese correo ya está en uso en otra cuenta.");

  db.prepare("UPDATE users SET pending_email = ? WHERE id = ?").run(email, userId);
}

/**
 * Aplica el cambio confirmado: la dirección nueva pasa a ser la de la cuenta y
 * queda verificada (se acaba de demostrar que el buzón es suyo).
 */
export function applyEmailChange(userId: string): { previous: string; email: string } | null {
  const db = getDb();
  const row = db
    .prepare("SELECT email, pending_email FROM users WHERE id = ?")
    .get(userId) as { email: string; pending_email: string | null } | undefined;
  if (!row?.pending_email) return null;

  try {
    const { changes } = db
      .prepare(
        `UPDATE users
            SET email = ?,
                pending_email = NULL,
                email_verified_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
          WHERE id = ? AND pending_email = ?`,
      )
      .run(row.pending_email, userId, row.pending_email);
    if (changes !== 1) return null;
  } catch (error) {
    // Otra cuenta tomó esa dirección entre la petición y la confirmación.
    if (isConstraintError(error)) {
      throw new ApiError(409, "Ese correo ya está en uso en otra cuenta.");
    }
    throw error;
  }
  return { previous: row.email, email: row.pending_email };
}

/** Cancela un cambio que aún no se ha confirmado. */
export function cancelEmailChange(userId: string): void {
  getDb().prepare("UPDATE users SET pending_email = NULL WHERE id = ?").run(userId);
}

export function markEmailVerified(userId: string): void {
  getDb()
    .prepare(
      "UPDATE users SET email_verified_at = COALESCE(email_verified_at, strftime('%Y-%m-%dT%H:%M:%fZ','now')) WHERE id = ?",
    )
    .run(userId);
}

export function changePassword(userId: string, passwordHash: string): void {
  getDb().prepare("UPDATE users SET password_hash = ? WHERE id = ?").run(passwordHash, userId);
}

/** Nombre, biografía y ciudad: lo único editable publicamente de una cuenta. */
export function updateProfile(
  userId: string,
  input: { name: string; bio: string; city: string; emailNotifications?: boolean },
): SessionUser {
  assertPublicName(input.name);
  const previous = getUserById(userId);
  const db = getDb();
  db.transaction(() => {
    db.prepare(
      "UPDATE users SET name = ?, bio = ?, city = ?, email_notifications = ? WHERE id = ?",
    ).run(
      input.name,
      input.bio,
      input.city,
      input.emailNotifications === false ? 0 : 1,
      userId,
    );
    if (previous && previous.city !== input.city) {
      refreshOwnerSearchKeys(userId);
      db.prepare("DELETE FROM availability_alerts WHERE user_id = ? AND city <> ?").run(
        userId,
        input.city,
      );
    }
  })();
  const user = getUserById(userId);
  if (!user) throw new ApiError(404, "La cuenta no existe.");
  return user;
}

/* ------------------------- claves de cifrado ------------------------- */

/**
 * Clave pública ECDH (P-256) de un dispositivo. La clave privada nunca llega al
 * servidor: solo se publica esta mitad para que la otra persona pueda derivar
 * el secreto compartido de la conversación.
 *
 * Una cuenta puede tener varias (`web` y `android`). Los mensajes llevan un
 * sobre por cada una, así que los dos aparatos leen lo mismo sin compartir la
 * clave privada.
 */
export type PublicKeyRecord = {
  jwk: JsonWebKey;
  keyId: string;
  platform: KeyPlatform;
};

/** Forma pública que viaja en la API. */
export type PublicKeyEntry = {
  platform: KeyPlatform;
  keyId: string;
  publicJwk: JsonWebKey;
};

export function toPublicKeyEntries(records: PublicKeyRecord[]): PublicKeyEntry[] {
  return records.map((record) => ({
    platform: record.platform,
    keyId: record.keyId,
    publicJwk: record.jwk,
  }));
}

/**
 * Claves activas de la cuenta, la ranura web primero: es la que los clientes
 * anteriores a la v40 siguen leyendo como `keyId` único.
 */
export function listPublicKeyRecords(userId: string): PublicKeyRecord[] {
  const rows = getDb()
    .prepare(
      `SELECT platform, key_id, public_jwk FROM user_keys
        WHERE user_id = ?
        ORDER BY CASE platform WHEN 'web' THEN 0 ELSE 1 END, platform`,
    )
    .all(userId) as { platform: string; key_id: string; public_jwk: string }[];
  const records: PublicKeyRecord[] = [];
  for (const row of rows) {
    if (!(KEY_PLATFORMS as readonly string[]).includes(row.platform)) continue;
    try {
      records.push({
        platform: row.platform as KeyPlatform,
        keyId: row.key_id,
        jwk: JSON.parse(row.public_jwk) as JsonWebKey,
      });
    } catch {
      // Una fila corrupta no debe tumbar la conversación entera.
    }
  }
  if (records.length > 0) return records;

  // Base anterior a la v40 sin migrar (o restaurada a mano): la columna antigua
  // era la clave del navegador.
  const legacy = getDb()
    .prepare("SELECT public_key, public_key_id FROM users WHERE id = ?")
    .get(userId) as { public_key: string | null; public_key_id: string | null } | undefined;
  if (!legacy?.public_key) return [];
  try {
    const jwk = JSON.parse(legacy.public_key) as JsonWebKey;
    return [{ platform: "web", keyId: legacy.public_key_id ?? keyIdFromJwk(jwk), jwk }];
  } catch {
    return [];
  }
}

export function getPublicKeyRecord(
  userId: string,
  platform: KeyPlatform = "web",
): PublicKeyRecord | null {
  return listPublicKeyRecords(userId).find((record) => record.platform === platform) ?? null;
}

export function getPublicKey(
  userId: string,
  platform: KeyPlatform = "web",
): JsonWebKey | null {
  return getPublicKeyRecord(userId, platform)?.jwk ?? null;
}

/**
 * Guarda (o reemplaza) la clave pública de **una ranura** y su huella. Devuelve
 * la huella anterior para que la ruta pueda avisar de un cambio de dispositivo.
 */
export function setPublicKey(
  userId: string,
  jwk: JsonWebKey,
  reason: "initial" | "rotation" = "initial",
  platform: KeyPlatform = "web",
): PublicKeyRecord & { previousKeyId: string | null; changed: boolean } {
  const record: PublicKeyRecord = {
    jwk: { kty: jwk.kty, crv: jwk.crv, x: jwk.x, y: jwk.y },
    keyId: keyIdFromJwk(jwk),
    platform,
  };
  const previous = getPublicKeyRecord(userId, platform);
  if (previous?.keyId === record.keyId) {
    return { ...record, previousKeyId: previous.keyId, changed: false };
  }

  const db = getDb();
  const now = nowIso();
  db.transaction(() => {
    // Una fila por ranura: publicar en el móvil no toca la clave del navegador.
    db.prepare(
      `INSERT INTO user_keys (user_id, platform, key_id, public_jwk, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(user_id, platform) DO UPDATE SET
         key_id = excluded.key_id,
         public_jwk = excluded.public_jwk,
         updated_at = excluded.updated_at`,
    ).run(userId, platform, record.keyId, JSON.stringify(record.jwk), now, now);
    // Rotar o publicar una clave de v1 también entra en el registro del
    // directorio, que es de donde sale la lista firmada.
    recordSlotInDirectory(db, { userId, platform, keyId: record.keyId, at: now });
    // Cada rotación deja rastro: se cierra la fila abierta y se apunta la nueva.
    db.prepare(
      "UPDATE public_key_history SET replaced_at = ? WHERE user_id = ? AND platform = ? AND replaced_at IS NULL",
    ).run(now, userId, platform);
    db.prepare(
      `INSERT INTO public_key_history (id, user_id, platform, key_id, public_jwk, reason, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      `pkh_${randomUUID()}`,
      userId,
      platform,
      record.keyId,
      JSON.stringify(record.jwk),
      reason,
      now,
    );
    if (platform === "web") {
      // Compatibilidad: las consultas y pruebas anteriores leen esta columna.
      db.prepare(
        `UPDATE users SET public_key = ?, public_key_id = ?, public_key_at = ?
         WHERE id = ?`,
      ).run(JSON.stringify(record.jwk), record.keyId, now, userId);
    }
  })();
  return { ...record, previousKeyId: previous?.keyId ?? null, changed: true };
}

/**
 * Publica o **sustituye** la clave de una ranura.
 *
 * La contraseña hace falta en cuanto la cuenta ya tiene **cualquier** clave:
 * tanto para sustituir la de una ranura como para añadir una nueva (la del
 * móvil a una cuenta que solo cifraba en el navegador, o al revés). Así una
 * sesión robada no sirve para instalar la clave del atacante en otro
 * dispositivo y leer los mensajes futuros. Solo la primera clave de una cuenta
 * vacía es TOFU.
 */
export async function changePublicKey(
  userId: string,
  jwk: JsonWebKey,
  options: { password?: string; platform?: KeyPlatform; code?: string } = {},
): Promise<PublicKeyRecord & { previousKeyId: string | null; changed: boolean }> {
  const platform = options.platform ?? "web";
  const keyId = keyIdFromJwk(jwk);
  const previous = getPublicKeyRecord(userId, platform);
  if (previous?.keyId === keyId) {
    return {
      jwk: { kty: jwk.kty, crv: jwk.crv, x: jwk.x, y: jwk.y },
      keyId,
      platform,
      previousKeyId: previous.keyId,
      changed: false,
    };
  }

  // Añadir una ranura a una cuenta que ya cifra es tan sensible como rotarla:
  // con una sesión robada, el atacante instalaría *su* clave en un dispositivo
  // nuevo y leería los mensajes que se cifren a partir de ahí, sin tocar la
  // clave existente (que seguiría funcionando y nadie notaría nada).
  // Una cuenta "solo v2" también tiene identidad que proteger: sin esto, una
  // sesión robada podía inscribir una clave v1 sin contraseña y leer el tráfico
  // de los clientes antiguos.
  const hasV2Identity = Boolean(
    getDb()
      .prepare("SELECT 1 FROM device_keys WHERE user_id = ? LIMIT 1")
      .get(userId),
  );
  const occupying = listPublicKeyRecords(userId).length > 0 || hasV2Identity;
  if (previous || occupying) {
    if (!options.password) {
      throw new ApiError(
        428,
        previous
          ? "Confirma tu contraseña para cambiar la clave de cifrado."
          : "Confirma tu contraseña para añadir otra clave de cifrado.",
        { details: { rotationRequired: true, newSlot: !previous } },
      );
    }
    const row = getDb()
      .prepare("SELECT password_hash FROM users WHERE id = ?")
      .get(userId) as { password_hash: string } | undefined;
    const valid = row ? await verifyPasswordWithLockout(userId, row.password_hash, options.password) : false;
    if (!valid) {
      throw new ApiError(403, "La contraseña no es correcta.");
    }
  }

  // El segundo factor protege la confidencialidad futura: con una sesión
  // robada y la contraseña, inscribir una clave del atacante permitiría leer
  // los mensajes que se cifren a partir de ahí. Se comprueba después de la
  // contraseña para no gastar un código válido en un intento con contraseña
  // incorrecta.
  const { getTotpState } = await import("./totp");
  if (getTotpState(userId).enabled) {
    if (!options.code) {
      throw new ApiError(
        428,
        "Confirma el código de verificación en dos pasos para cambiar la clave de cifrado.",
        { details: { totpRequired: true } },
      );
    }
    if (!(await verifySecondFactorWithLockout(userId, options.code))) {
      throw new ApiError(403, "El código de verificación no es válido o ha caducado.");
    }
  }

  return setPublicKey(userId, jwk, previous ? "rotation" : "initial", platform);
}

/** Personas con un intercambio abierto o cerrado: las que cifran contigo. */
export function listConversationPeers(userId: string, limit = 20): string[] {
  const rows = getDb()
    .prepare(
      `SELECT DISTINCT peer FROM (
         SELECT CASE WHEN owner_id = ? THEN requester_id ELSE owner_id END AS peer
           FROM requests
          WHERE status IN ('accepted','completed') AND (owner_id = ? OR requester_id = ?)
         UNION
         SELECT CASE WHEN user_a = ? THEN user_b ELSE user_a END AS peer
           FROM dm_threads
          WHERE user_a = ? OR user_b = ?
       ) LIMIT ?`,
    )
    .all(userId, userId, userId, userId, userId, userId, limit) as { peer: string }[];
  return rows.map((row) => row.peer).filter((peer) => peer !== userId);
}

/** Historial de claves (la más reciente primero). */
export function listPublicKeyHistory(
  userId: string,
  limit = 5,
): {
  keyId: string;
  platform: KeyPlatform;
  reason: string;
  createdAt: string;
  replacedAt: string | null;
}[] {
  const rows = getDb()
    .prepare(
      `SELECT key_id, platform, reason, created_at, replaced_at
         FROM public_key_history WHERE user_id = ?
        ORDER BY created_at DESC LIMIT ?`,
    )
    .all(userId, limit) as {
    key_id: string;
    platform: string;
    reason: string;
    created_at: string;
    replaced_at: string | null;
  }[];
  return rows.map((row) => ({
    keyId: row.key_id,
    platform: (KEY_PLATFORMS as readonly string[]).includes(row.platform)
      ? (row.platform as KeyPlatform)
      : "web",
    reason: row.reason,
    createdAt: row.created_at,
    replacedAt: row.replaced_at,
  }));
}


/** Claves públicas históricas para descifrar mensajes v1 tras una rotación. */
export function listPublicKeyHistoryEntries(
  userId: string,
  limit = 200,
): { platform: KeyPlatform; keyId: string; publicJwk: JsonWebKey }[] {
  const records = listPublicKeyRecords(userId).map((record) => ({
    platform: record.platform,
    keyId: record.keyId,
    publicJwk: record.jwk,
  }));
  const seen = new Set(records.map((record) => record.keyId));
  const rows = getDb()
    .prepare(
      `SELECT platform, key_id, public_jwk
         FROM public_key_history WHERE user_id = ?
        ORDER BY created_at DESC LIMIT ?`,
    )
    .all(userId, limit) as { platform: string; key_id: string; public_jwk: string }[];
  for (const row of rows) {
    if (seen.has(row.key_id)) continue;
    if (!(KEY_PLATFORMS as readonly string[]).includes(row.platform)) continue;
    try {
      const jwk = JSON.parse(row.public_jwk) as JsonWebKey;
      records.push({
        platform: row.platform as KeyPlatform,
        keyId: row.key_id,
        publicJwk: { kty: jwk.kty, crv: jwk.crv, x: jwk.x, y: jwk.y },
      });
      seen.add(row.key_id);
    } catch {
      // Una fila corrupta no invalida el resto del historial.
    }
  }
  return records.slice(0, limit);
}

/** True cuando la cuenta ya puede recibir mensajes cifrados. */
export function hasPublicKey(userId: string): boolean {
  return listPublicKeyRecords(userId).length > 0;
}

/** Guarda las preferencias de visibilidad (los enums los valida la ruta). */
function refreshOwnerSearchKeys(userId: string): void {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT l.id, b.title, b.author, l.city, u.city_precision
         FROM listings l
         JOIN books b ON b.id = l.book_id
         JOIN users u ON u.id = l.owner_id
        WHERE l.owner_id = ?`,
    )
    .all(userId) as { id: string; title: string; author: string; city: string; city_precision: string }[];
  const update = db.prepare("UPDATE listings SET search_key = ? WHERE id = ?");
  db.transaction(() => {
    for (const row of rows) {
      const city = row.city_precision === "hidden" ? "" : row.city;
      update.run(normalizeText(`${row.title} ${row.author} ${city}`), row.id);
    }
  })();
}

export function setUserPrivacy(
  userId: string,
  input: {
    profileVisibility: string;
    cityPrecision: string;
    signAs: string;
    dmPolicy: string;
    /** Sin valor no se toca: los clientes antiguos no conocen la preferencia. */
    showJourney?: boolean;
  },
): void {
  getDb()
    .prepare(
      `UPDATE users
          SET profile_visibility = ?, city_precision = ?, sign_as = ?, dm_policy = ?,
              show_journey = COALESCE(?, show_journey)
        WHERE id = ?`,
    )
    .run(
      input.profileVisibility,
      input.cityPrecision,
      input.signAs,
      input.dmPolicy,
      input.showJourney === undefined ? null : input.showJourney ? 1 : 0,
      userId,
    );
  refreshOwnerSearchKeys(userId);
}

/** Cierra la lista de primeros pasos en la cuenta; idempotente. */
export function dismissOnboardingChecklist(userId: string): void {
  getDb()
    .prepare(
      `UPDATE users
          SET onboarding_checklist_dismissed_at = COALESCE(onboarding_checklist_dismissed_at, ?)
        WHERE id = ?`,
    )
    .run(nowIso(), userId);
}

/* -------------------------------- sesiones -------------------------------- */

export type SessionInfo = {
  /** Hash del token: sirve para cerrar esa sesión, no para usarla. */
  id: string;
  createdAt: string;
  lastSeenAt: string | null;
  expiresAt: string;
  /** Navegador o app, ya reducido a una palabra. Cadena vacía si no se sabe. */
  device: string;
  current: boolean;
};

/**
 * Nombre corto de quien abrió la sesión.
 *
 * Se guarda el `User-Agent` completo, pero a la persona se le enseña una
 * palabra: lo que necesita es reconocer el sitio («¿desde el móvil?»), no la
 * cadena entera.
 */
export function describeAgent(userAgent: string): string {
  const ua = userAgent.toLowerCase();
  if (!ua) return "";
  if (ua.includes("wanderbibliothek-android")) return "App";
  if (ua.includes("android")) return "Android";
  if (ua.includes("iphone") || ua.includes("ipad")) return "iOS";
  if (ua.includes("firefox/")) return "Firefox";
  if (ua.includes("edg/")) return "Edge";
  if (ua.includes("chrome/") || ua.includes("crios/")) return "Chrome";
  if (ua.includes("safari/")) return "Safari";
  return "Web";
}

/** Sesiones vivas de la cuenta, la usada más recientemente primero. */
export function listSessions(userId: string, currentId: string | null): SessionInfo[] {
  const rows = getDb()
    .prepare(
      `SELECT id, created_at, last_seen_at, expires_at, user_agent
         FROM sessions
        WHERE user_id = ? AND expires_at > strftime('%Y-%m-%dT%H:%M:%fZ','now')
        ORDER BY COALESCE(last_seen_at, created_at) DESC`,
    )
    .all(userId) as {
    id: string;
    created_at: string;
    last_seen_at: string | null;
    expires_at: string;
    user_agent: string;
  }[];
  return rows.map((row) => ({
    id: row.id,
    createdAt: row.created_at,
    lastSeenAt: row.last_seen_at,
    expiresAt: row.expires_at,
    device: describeAgent(row.user_agent),
    current: currentId !== null && row.id === currentId,
  }));
}

/** Cierra una sesión concreta; el id va con el usuario para que nadie cierre la de otro. */
export function revokeSession(userId: string, sessionId: string): boolean {
  return (
    getDb().prepare("DELETE FROM sessions WHERE id = ? AND user_id = ?").run(sessionId, userId)
      .changes > 0
  );
}

/**
 * Marca el último uso, como mucho cada cinco minutos: escribir en cada petición
 * convertiría la lectura de la sesión en una escritura.
 */
export function touchSession(sessionId: string): void {
  getDb()
    .prepare(
      `UPDATE sessions SET last_seen_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
        WHERE id = ?
          AND (last_seen_at IS NULL
               OR last_seen_at < strftime('%Y-%m-%dT%H:%M:%fZ','now','-5 minutes'))`,
    )
    .run(sessionId);
}
