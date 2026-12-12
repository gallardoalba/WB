/**
 * Registro de dispositivos del protocolo v2.
 *
 * Solo pasa por aquí material público: la identidad Curve25519 del dispositivo,
 * su clave de firma Ed25519 y las claves de un solo uso que los demás reclaman
 * para abrir una sesión. Las claves privadas viven en el dispositivo y el
 * servidor no las ve nunca.
 *
 * Dos reglas que sostienen el resto:
 *
 * 1. **Se verifica la firma** del paquete y de cada clave de un solo uso con la
 *    clave Ed25519 del dispositivo. libolm no firma las claves de un solo uso,
 *    así que sin esto el servidor podría entregar una clave suya y quedarse en
 *    medio del establecimiento sin romper ningún MAC.
 * 2. **Las claves de un solo uso se entregan de una en una** y se borran en la
 *    misma transacción que las devuelve. Si se reutilizaran, dos sesiones
 *    distintas podrían derivar del mismo material.
 */
import { ApiError } from "../errors";
import { getDb, type Db } from "../db";
import {
  bundleMessage,
  oneTimeKeyMessage,
  stateGenerationMessage,
} from "../e2e-v2-format";
import { verifyEd25519 } from "../ed25519";
import { verifyPasswordWithLockout, verifySecondFactorWithLockout } from "./users";
import { recordDeviceInDirectory } from "../transparency";

/** Tope de claves de un solo uso por dispositivo: el máximo de libolm. */
export const MAX_ONE_TIME_KEYS = 100;

/**
 * Tope de dispositivos por cuenta.
 *
 * Cada mensaje se cifra una vez por aparato del destinatario, así que el coste
 * de un mensaje crece con este número. Cinco es de sobra para una persona
 * (móvil, portátil, tableta y dos navegadores) y mantiene el fan-out dentro de
 * lo razonable en un servidor pequeño.
 */
export const MAX_DEVICES_PER_ACCOUNT = 5;

/**
 * Cambios de directorio por cuenta y día.
 *
 * Cada alta, cambio de identidad o reactivación añade una línea al registro
 * append-only y engorda todas las instantáneas. Diez al día dejan margen de
 * sobra a una persona y acotan el daño de una cuenta que intente inflar el
 * árbol.
 */
export const MAX_DIRECTORY_CHANGES_PER_DAY = 10;

export type DeviceKey = {
  deviceId: string;
  identityKey: string;
  signingKey: string;
  bundleSignature: string;
  createdAt: string;
  updatedAt: string;
  revokedAt: string | null;
  oneTimeKeys: number;
  stateGeneration: number;
};

export type OneTimeKey = { keyId: string; key: string; signature: string };

export type DeviceBundle = {
  deviceId: string;
  identityKey: string;
  signingKey: string;
  /** Firma del paquete con la clave del propio dispositivo. */
  signature: string;
  /** Clave de un solo uso reclamada; `null` si no queda ninguna. */
  oneTimeKey: OneTimeKey | null;
};

/**
 * Qué ha cambiado al publicar. El llamador decide con esto a quién avisa.
 *
 * - `keys`: reposición corriente de claves de un solo uso.
 * - `initial`: primer dispositivo de la cuenta.
 * - `another`: un dispositivo más en una cuenta que ya tenía alguno.
 * - `identity`: la identidad de un dispositivo existente ha cambiado.
 * - `reactivation`: se devuelve a la vida un dispositivo retirado.
 */
export type PublishChange = "keys" | "initial" | "another" | "identity" | "reactivation";

export type PublishDeviceResult = { device: DeviceKey; change: PublishChange };

const SELECT_DEVICE = `SELECT d.user_id, d.device_id, d.identity_key, d.signing_key,
  d.bundle_signature, d.created_at, d.updated_at, d.revoked_at, d.state_generation,
  (SELECT COUNT(*) FROM device_one_time_keys k
    WHERE k.user_id = d.user_id AND k.device_id = d.device_id) AS one_time_keys
  FROM device_keys d`;

type DeviceRow = {
  user_id: string;
  device_id: string;
  identity_key: string;
  signing_key: string;
  bundle_signature: string;
  created_at: string;
  updated_at: string;
  revoked_at: string | null;
  one_time_keys: number;
  state_generation: number;
};

function toDevice(row: DeviceRow): DeviceKey {
  return {
    deviceId: row.device_id,
    identityKey: row.identity_key,
    signingKey: row.signing_key,
    bundleSignature: row.bundle_signature,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    revokedAt: row.revoked_at,
    oneTimeKeys: row.one_time_keys,
    stateGeneration: row.state_generation,
  };
}

/** IDs de claves de un solo uso publicadas y aún no reclamadas. */
export function listOneTimeKeyIds(
  userId: string,
  deviceId: string,
  db: Db = getDb(),
): string[] {
  return (
    db
      .prepare(
        `SELECT key_id FROM device_one_time_keys
          WHERE user_id = ? AND device_id = ? ORDER BY key_id`,
      )
      .all(userId, deviceId) as { key_id: string }[]
  ).map((row) => row.key_id);
}

/**
 * IDs ya reclamados; sirven de tombstone para no revivir una clave.
 *
 * Con `keyIds` solo se consultan esos IDs: la lista completa puede crecer sin
 * límite y el cliente únicamente necesita comprobar las claves de su operación
 * pendiente.
 */
export function listUsedOneTimeKeyIds(
  userId: string,
  deviceId: string,
  options: { db?: Db; keyIds?: string[] } = {},
): string[] {
  const db = options.db ?? getDb();
  const keyIds = options.keyIds;
  if (keyIds && keyIds.length === 0) return [];
  const filter = keyIds ? ` AND key_id IN (${keyIds.map(() => "?").join(",")})` : "";
  return (
    db
      .prepare(
        `SELECT key_id FROM device_one_time_keys_used
          WHERE user_id = ? AND device_id = ?${filter} ORDER BY key_id`,
      )
      .all(userId, deviceId, ...(keyIds ?? [])) as { key_id: string }[]
  ).map((row) => row.key_id);
}

export type PublishDeviceInput = {
  deviceId: string;
  identityKey: string;
  signingKey: string;
  signature: string;
  oneTimeKeys: OneTimeKey[];
  /** Checkpoint monotónico del estado local; nunca puede retroceder. */
  stateGeneration?: number;
  /** Firma del checkpoint con la clave del dispositivo. */
  stateSignature?: string;
};

/**
 * Comprueba que el paquete y sus claves los firmó el dispositivo que dice.
 *
 * La firma no demuestra *quién* es la persona —para eso hace falta fijar la
 * identidad de antes o comparar el número de seguridad—, pero sí que quien
 * publica tiene la clave privada del dispositivo y no solo una sesión robada.
 */
function assertSigned(input: PublishDeviceInput): void {
  const bundleOk = verifyEd25519(
    input.signingKey,
    bundleMessage(input.deviceId, input.identityKey, input.signingKey),
    input.signature,
  );
  if (!bundleOk) throw new ApiError(422, "El paquete del dispositivo no está firmado por su clave.");
  if (input.stateGeneration !== undefined) {
    const stateOk =
      Boolean(input.stateSignature) &&
      verifyEd25519(
        input.signingKey,
        stateGenerationMessage(input.deviceId, input.stateGeneration),
        input.stateSignature!,
      );
    if (!stateOk) {
      throw new ApiError(
        422,
        "El checkpoint de estado no está firmado por el dispositivo.",
      );
    }
  }
  for (const key of input.oneTimeKeys) {
    if (
      verifyEd25519(input.signingKey, oneTimeKeyMessage(input.deviceId, key.keyId, key.key), key.signature)
    ) {
      continue;
    }
    throw new ApiError(422, "Una clave de un solo uso no está firmada por el dispositivo.");
  }
}

/**
 * Publica o actualiza un dispositivo.
 *
 * Reponer claves de un solo uso (lo corriente) no pide nada más: la firma ya
 * demuestra posesión del dispositivo. Dar de alta **otro** dispositivo, cambiar
 * la identidad de uno existente o reactivar uno retirado exige la contraseña,
 * igual que en el protocolo v1: una sesión robada no debe bastar para instalar
 * una clave nueva ni para devolver a la vida un dispositivo que se retiró por
 * pérdida o robo.
 *
 * Al cambiar la identidad se **descartan las claves de un solo uso** anteriores:
 * pertenecen a la cuenta libolm vieja y nadie podría aceptar una sesión con
 * ellas, así que servirlas solo produciría establecimientos imposibles que se
 * confunden con un ataque.
 */
function classifyChange(
  existing: DeviceKey | null,
  input: PublishDeviceInput,
  hasAnyIdentity: boolean,
): PublishChange {
  if (existing?.revokedAt) return "reactivation";
  if (
    existing &&
    (existing.identityKey !== input.identityKey || existing.signingKey !== input.signingKey)
  ) {
    return "identity";
  }
  if (existing) return "keys";
  return hasAnyIdentity ? "another" : "initial";
}

/** ¿Este cambio exige contraseña? Reponer claves no, el resto sí. */
function requiresPassword(change: PublishChange): boolean {
  return change === "another" || change === "identity" || change === "reactivation";
}

function hasAnyIdentity(userId: string, db: Db): boolean {
  // Cuenta también la identidad de v1: una cuenta que ya cifra tiene algo que
  // proteger, aunque todavía no haya publicado ningún dispositivo v2. Sin
  // esto, una sesión robada instalaba el primer dispositivo v2 sin contraseña
  // y recibía el tráfico futuro.
  return listDevices(userId, db, { includeRevoked: true }).length > 0 || hasPublishedKey(userId, db);
}

export async function publishDevice(
  userId: string,
  input: PublishDeviceInput,
  options: { password?: string; code?: string } = {},
  db: Db = getDb(),
): Promise<PublishDeviceResult> {
  assertSigned(input);

  const existing = getDevice(userId, input.deviceId, db);
  const change = classifyChange(existing, input, hasAnyIdentity(userId, db));
  if (change !== "keys") assertDirectoryChangeRoom(userId, db);

  // El **primer** dispositivo de una cuenta es TOFU, igual que la primera clave
  // en v1: no hay nada anterior que proteger. Reponer claves tampoco pide
  // contraseña, porque la firma del paquete ya prueba que lo publica el propio
  // dispositivo. Todo lo demás sí: añadir un dispositivo más, cambiar su
  // identidad o reactivar uno retirado.
  const passwordChecked = requiresPassword(change);
  if (passwordChecked) {
    await assertPassword(userId, options.password, change, db);
  }

  // Con 2FA activo, añadir/rotar/reactivar un dispositivo exige también el
  // segundo factor. Reponer claves de un solo uso (`keys`) es rutinario y no
  // da acceso a mensajes, así que no lo pide.
  const { getTotpState } = await import("./totp");
  const totpEnabled = getTotpState(userId).enabled;
  let totpVerified = !totpEnabled;
  if (change !== "keys" && totpEnabled) {
    if (!options.code) {
      throw new ApiError(
        428,
        "Confirma el código de verificación en dos pasos para cambiar el dispositivo de cifrado.",
        { details: { totpRequired: true } },
      );
    }
    if (!(await verifySecondFactorWithLockout(userId, options.code))) {
      throw new ApiError(403, "El código de verificación no es válido o ha caducado.");
    }
    totpVerified = true;
  }

  const now = new Date().toISOString();
  let appliedChange = change;
  db.transaction(() => {
    // La clasificación se leyó antes de verificar la contraseña (que es
    // asíncrona). Se vuelve a leer **dentro** de la transacción: si otra
    // petición cambió el dispositivo entretanto, no se puede aplicar el cambio
    // con la contraseña que se comprobó para otro estado. Rechazar y pedir que
    // se reintente es preferible a escribir una línea del directorio que diga
    // «activo» sobre un dispositivo retirado.
    const current = getDevice(userId, input.deviceId, db);
    const currentChange = classifyChange(current, input, hasAnyIdentity(userId, db));
    appliedChange = currentChange;
    if (requiresPassword(currentChange) && !passwordChecked) {
      throw new ApiError(
        409,
        "El dispositivo cambió mientras se publicaba la clave. Vuelve a intentarlo.",
      );
    }
    if (currentChange !== "keys" && !totpVerified) {
      throw new ApiError(
        409,
        "El dispositivo cambió mientras se publicaba la clave. Vuelve a intentarlo.",
      );
    }
    const currentIdentityChanged =
      current !== null &&
      (current.identityKey !== input.identityKey || current.signingKey !== input.signingKey);

    // Dentro de la transacción: dos altas simultáneas leerían el mismo recuento
    // y el tope se quedaría corto. Una reactivación también añade un aparato
    // activo y tiene que contar para el mismo tope.
    if (currentChange === "another" || currentChange === "reactivation") {
      assertDeviceRoom(userId, db);
    }
    if (currentChange !== "keys") {
      assertDirectoryChangeRoom(userId, db);
      if (input.oneTimeKeys.length === 0) {
        throw new ApiError(
          422,
          "Un dispositivo nuevo, reactivado o con clave nueva necesita al menos una clave de un solo uso.",
        );
      }
    }
    db.prepare(
      `INSERT INTO device_keys
         (user_id, device_id, identity_key, signing_key, bundle_signature,
          created_at, updated_at, revoked_at, state_generation)
       VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?)
       ON CONFLICT(user_id, device_id) DO UPDATE SET
         identity_key = excluded.identity_key,
         signing_key = excluded.signing_key,
         bundle_signature = excluded.bundle_signature,
         updated_at = excluded.updated_at,
         state_generation = MAX(device_keys.state_generation, excluded.state_generation),
         -- Solo una reactivación (con contraseña) devuelve el dispositivo a la
         -- vida. Si la retirada se confirma entre la lectura y la escritura,
         -- este CASE impide que una reposición la deshaga sin contraseña.
         revoked_at = CASE WHEN ? = 1 THEN NULL ELSE device_keys.revoked_at END`,
    ).run(
      userId,
      input.deviceId,
      input.identityKey,
      input.signingKey,
      input.signature,
      now,
      now,
      input.stateGeneration ?? 0,
      currentChange === "reactivation" ? 1 : 0,
    );
    // El directorio es un registro: cada cambio que importa deja su línea. El
    // estado de retirada se toma de la fila que se acaba de escribir, no de la
    // lectura de fuera: una retirada concurrente no puede quedar borrada del
    // registro por una reposición de claves.
    const saved = getDevice(userId, input.deviceId, db);
    if (saved) {
      recordDeviceInDirectory(db, {
        userId,
        deviceId: input.deviceId,
        identityKey: saved.identityKey,
        signingKey: saved.signingKey,
        revokedAt: saved.revokedAt,
        at: now,
      });
    }

    if (currentIdentityChanged) {
      db.prepare("DELETE FROM device_one_time_keys WHERE user_id = ? AND device_id = ?").run(
        userId,
        input.deviceId,
      );
      // Los identificadores de OTK se reinician con una identidad nueva
      // (libolm y vodozemac empiezan en el mismo contador). Conservar los
      // tombstones de la identidad anterior haría que las claves nuevas se
      // descartaran como «ya usadas».
      db.prepare(
        "DELETE FROM device_one_time_keys_used WHERE user_id = ? AND device_id = ?",
      ).run(userId, input.deviceId);
    }

    const insertar = db.prepare(
      `INSERT INTO device_one_time_keys (user_id, device_id, key_id, key, signature, created_at)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(user_id, device_id, key_id) DO UPDATE SET
         key = excluded.key,
         signature = excluded.signature`,
    );
    const yaUsada = db.prepare(
      "SELECT 1 AS usada FROM device_one_time_keys_used WHERE user_id = ? AND device_id = ? AND key_id = ?",
    );
    for (const key of input.oneTimeKeys) {
      // Reintentar una publicación después de perder la respuesta no puede
      // resucitar una clave que ya se entregó.
      if (yaUsada.get(userId, input.deviceId, key.keyId)) continue;
      insertar.run(userId, input.deviceId, key.keyId, key.key, key.signature, now);
    }

    // Tope de claves pendientes: publicar en bucle no debe hacer crecer la
    // tabla sin fin. Se descartan las más antiguas.
    db.prepare(
      `DELETE FROM device_one_time_keys
        WHERE user_id = ? AND device_id = ?
          AND rowid NOT IN (
            SELECT rowid FROM device_one_time_keys
             WHERE user_id = ? AND device_id = ?
             ORDER BY rowid DESC LIMIT ?
          )`,
    ).run(userId, input.deviceId, userId, input.deviceId, MAX_ONE_TIME_KEYS);
  })();

  const current = getDevice(userId, input.deviceId, db);
  if (!current) throw new ApiError(500, "No se pudo guardar el dispositivo.");
  // El cambio que importa es el que se aplicó dentro de la transacción, no el
  // que se leyó antes de comprobar la contraseña.
  return { device: current, change: appliedChange };
}

/** ¿La cuenta ya publicó alguna identidad? Incluye la ranura v1 y la columna antigua. */
function hasPublishedKey(userId: string, db: Db): boolean {
  const slot = db.prepare("SELECT 1 AS hay FROM user_keys WHERE user_id = ? LIMIT 1").get(userId);
  if (slot) return true;
  const legacy = db
    .prepare("SELECT 1 AS hay FROM users WHERE id = ? AND public_key_id IS NOT NULL")
    .get(userId);
  return Boolean(legacy);
}

/**
 * Un dispositivo más no puede pasar del tope.
 *
 * No es una limitación arbitraria: cada aparato que se añade multiplica el
 * trabajo y el almacenamiento de todos los mensajes que recibe. Se cuentan los
 * activos; los retirados no ocupan sitio hasta que se reactivan, y eso ya pide
 * contraseña.
 */
function assertDirectoryChangeRoom(userId: string, db: Db): void {
  const since = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  const row = db
    .prepare("SELECT COUNT(*) AS total FROM key_directory_log WHERE user_id = ? AND created_at > ?")
    .get(userId, since) as { total: number };
  if (row.total < MAX_DIRECTORY_CHANGES_PER_DAY) return;
  throw new ApiError(
    429,
    "Has hecho demasiados cambios de dispositivos hoy. Espera para volver a intentarlo.",
  );
}

function assertDeviceRoom(userId: string, db: Db): void {
  const row = db
    .prepare(
      "SELECT COUNT(*) AS total FROM device_keys WHERE user_id = ? AND revoked_at IS NULL",
    )
    .get(userId) as { total: number };
  if (row.total < MAX_DEVICES_PER_ACCOUNT) return;
  throw new ApiError(
    409,
    `Puedes tener como mucho ${MAX_DEVICES_PER_ACCOUNT} dispositivos activos. Retira uno desde «Mi cuenta» antes de añadir otro.`,
  );
}

async function assertPassword(
  userId: string,
  password: string | undefined,
  change: PublishChange,
  db: Db,
): Promise<void> {
  const reason: Record<"another" | "identity" | "reactivation", string> = {
    another: "Confirma tu contraseña para añadir otro dispositivo de cifrado.",
    identity: "Confirma tu contraseña para cambiar la identidad de un dispositivo.",
    reactivation: "Confirma tu contraseña para reactivar un dispositivo retirado.",
  };
  if (!password) {
    throw new ApiError(428, reason[change as keyof typeof reason], {
      details: { passwordRequired: true, change },
    });
  }
  const row = db
    .prepare("SELECT password_hash FROM users WHERE id = ?")
    .get(userId) as { password_hash: string } | undefined;
  const valid = row
    ? await verifyPasswordWithLockout(userId, row.password_hash, password)
    : false;
  if (!valid) throw new ApiError(403, "La contraseña no es correcta.");
}

/**
 * Dispositivos públicos de una cuenta, sin material de un solo uso.
 *
 * No se publican los de una cuenta suspendida: si la cuenta no puede escribir,
 * tampoco debe poder recibir mensajes nuevos.
 */
export function listDevices(
  userId: string,
  db: Db = getDb(),
  options: { includeRevoked?: boolean } = {},
): DeviceKey[] {
  const condiciones = ["d.user_id = ?"];
  if (!options.includeRevoked) condiciones.push("d.revoked_at IS NULL");
  if (!options.includeRevoked) {
    condiciones.push(
      "EXISTS (SELECT 1 FROM users u WHERE u.id = d.user_id AND u.is_suspended = 0)",
    );
  }
  const rows = db
    .prepare(`${SELECT_DEVICE} WHERE ${condiciones.join(" AND ")} ORDER BY d.created_at`)
    .all(userId) as DeviceRow[];
  return rows.map(toDevice);
}

export function getDevice(userId: string, deviceId: string, db: Db = getDb()): DeviceKey | null {
  const row = db
    .prepare(`${SELECT_DEVICE} WHERE d.user_id = ? AND d.device_id = ?`)
    .get(userId, deviceId) as DeviceRow | undefined;
  return row ? toDevice(row) : null;
}

/**
 * Revoca un dispositivo: deja de publicarse y pierde sus claves pendientes.
 *
 * No se borra la fila: el historial de la transparencia tiene que poder decir
 * que ese dispositivo existió y cuándo dejó de ser válido.
 */
export function revokeDevice(userId: string, deviceId: string, db: Db = getDb()): boolean {
  const now = new Date().toISOString();
  return db.transaction(() => {
    const { changes } = db
      .prepare(
        "UPDATE device_keys SET revoked_at = ?, updated_at = ? WHERE user_id = ? AND device_id = ? AND revoked_at IS NULL",
      )
      .run(now, now, userId, deviceId);
    if (changes === 1) {
      db.prepare("DELETE FROM device_one_time_keys WHERE user_id = ? AND device_id = ?").run(
        userId,
        deviceId,
      );
      const device = getDevice(userId, deviceId, db);
      if (device) {
        recordDeviceInDirectory(db, {
          userId,
          deviceId,
          identityKey: device.identityKey,
          signingKey: device.signingKey,
          revokedAt: device.revokedAt,
          at: now,
        });
      }
    }
    return changes === 1;
  })();
}

/**
 * Entrega una clave de un solo uso y la borra.
 *
 * El `DELETE … RETURNING` de SQLite hace las dos cosas en la misma sentencia,
 * así que dos peticiones simultáneas no pueden quedarse con la misma clave.
 * Devuelve `null` si el dispositivo no existe, está retirado o su cuenta está
 * suspendida.
 */
export function claimOneTimeKey(
  userId: string,
  deviceId: string,
  db: Db = getDb(),
): DeviceBundle | null {
  return db.transaction(() => {
    const device = db
      .prepare(
        `SELECT d.identity_key, d.signing_key, d.bundle_signature
           FROM device_keys d
           JOIN users u ON u.id = d.user_id
          WHERE d.user_id = ? AND d.device_id = ?
            AND d.revoked_at IS NULL AND u.is_suspended = 0`,
      )
      .get(userId, deviceId) as
      | { identity_key: string; signing_key: string; bundle_signature: string }
      | undefined;
    if (!device) return null;

    const key = db
      .prepare(
        `DELETE FROM device_one_time_keys
          WHERE rowid = (
            SELECT rowid FROM device_one_time_keys
             WHERE user_id = ? AND device_id = ?
             ORDER BY created_at, key_id LIMIT 1
          )
          RETURNING key_id, key, signature`,
      )
      .get(userId, deviceId) as { key_id: string; key: string; signature: string } | undefined;
    if (key) {
      db.prepare(
        `INSERT INTO device_one_time_keys_used (user_id, device_id, key_id, claimed_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(user_id, device_id, key_id) DO UPDATE SET claimed_at = excluded.claimed_at`,
      ).run(userId, deviceId, key.key_id, new Date().toISOString());
    }

    return {
      deviceId,
      identityKey: device.identity_key,
      signingKey: device.signing_key,
      signature: device.bundle_signature,
      oneTimeKey: key ? { keyId: key.key_id, key: key.key, signature: key.signature } : null,
    };
  })();
}
