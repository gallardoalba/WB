/**
 * Migraciones versionadas con `PRAGMA user_version`.
 *
 * Cada función sube la base un escalón y deja `user_version` al día. Nunca se
 * edita una migración ya publicada: se añade la siguiente.
 */
import { randomUUID } from "node:crypto";
import type { Db } from "./index";
import { CITIES, cityDistances } from "../cities";
import { CATEGORIES, TAGS } from "../domain";
import { encryptSecret, isEncrypted, shipContext } from "../secret-box";
import { deviceDirectoryLine, slotDirectoryLine } from "../key-directory-format";
import { normalizeText } from "../text";
import { workKeyFromTitle } from "../work";
import { INDEXES, LEGACY_UPGRADE, SCHEMA_V2, SCHEMA_VERSION } from "./schema";

function userVersion(db: Db): number {
  return db.pragma("user_version", { simple: true }) as number;
}

function hasLegacyTables(db: Db): boolean {
  const row = db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'users'")
    .get() as { name: string } | undefined;
  return Boolean(row);
}

function backfillSearchKeys(db: Db) {
  const rows = db
    .prepare(
      `SELECT l.id, b.title, b.author, l.city
       FROM listings l JOIN books b ON b.id = l.book_id
       WHERE l.search_key = ''`,
    )
    .all() as { id: string; title: string; author: string; city: string }[];

  if (rows.length === 0) return;
  const update = db.prepare("UPDATE listings SET search_key = ? WHERE id = ?");
  db.transaction(() => {
    for (const row of rows) {
      update.run(normalizeText(`${row.title} ${row.author} ${row.city}`), row.id);
    }
  })();
}

function migrateToV3(db: Db) {
  const columns = (table: string) =>
    (db.pragma(`table_info(${table})`) as { name: string }[]).map((column) => column.name);

  const userColumns = columns("users");
  if (!userColumns.includes("is_admin")) {
    db.exec("ALTER TABLE users ADD COLUMN is_admin INTEGER NOT NULL DEFAULT 0");
  }
  if (!userColumns.includes("is_suspended")) {
    db.exec("ALTER TABLE users ADD COLUMN is_suspended INTEGER NOT NULL DEFAULT 0");
  }
  if (!columns("listings").includes("notes")) {
    db.exec("ALTER TABLE listings ADD COLUMN notes TEXT NOT NULL DEFAULT ''");
  }

  db.exec(`
    CREATE TABLE IF NOT EXISTS notifications (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      type TEXT NOT NULL,
      title TEXT NOT NULL,
      body TEXT NOT NULL DEFAULT '',
      listing_id TEXT,
      request_id TEXT,
      read_at TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS reviews (
      id TEXT PRIMARY KEY,
      request_id TEXT NOT NULL UNIQUE REFERENCES requests(id) ON DELETE CASCADE,
      author_id TEXT NOT NULL REFERENCES users(id),
      target_id TEXT NOT NULL REFERENCES users(id),
      rating INTEGER NOT NULL,
      comment TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS admin_audit (
      id TEXT PRIMARY KEY,
      admin_id TEXT NOT NULL REFERENCES users(id),
      action TEXT NOT NULL,
      target_type TEXT NOT NULL,
      target_id TEXT NOT NULL,
      details TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS throttle (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      bucket TEXT NOT NULL,
      throttle_key TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS notifications_user
      ON notifications(user_id, read_at, created_at DESC);
    CREATE INDEX IF NOT EXISTS reviews_target ON reviews(target_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS throttle_lookup ON throttle(bucket, throttle_key, created_at);
    CREATE INDEX IF NOT EXISTS throttle_cleanup ON throttle(created_at);
    CREATE INDEX IF NOT EXISTS requests_status_created ON requests(status, created_at);
    CREATE INDEX IF NOT EXISTS sessions_user ON sessions(user_id);
  `);

  db.pragma("user_version = 3");
}

/**
 * v4: búsqueda de texto completo, control de mensajes leídos y soporte para
 * moderación reversible (no se destruye el estado de los ejemplares).
 */
function migrateToV4(db: Db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS request_reads (
      request_id TEXT NOT NULL REFERENCES requests(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      read_at TEXT NOT NULL,
      PRIMARY KEY (request_id, user_id)
    );

    CREATE INDEX IF NOT EXISTS request_reads_user ON request_reads(user_id);
    CREATE INDEX IF NOT EXISTS notifications_created ON notifications(created_at);
  `);

  // Índice FTS5 con contenido externo: la fuente de verdad sigue siendo
  // `listings.search_key` y los disparadores la mantienen sincronizada.
  db.exec(`
    CREATE VIRTUAL TABLE IF NOT EXISTS listings_fts USING fts5(
      search_key,
      content='listings',
      content_rowid='rowid',
      tokenize='unicode61 remove_diacritics 2'
    );

    CREATE TRIGGER IF NOT EXISTS listings_fts_ai AFTER INSERT ON listings BEGIN
      INSERT INTO listings_fts(rowid, search_key) VALUES (new.rowid, new.search_key);
    END;

    CREATE TRIGGER IF NOT EXISTS listings_fts_ad AFTER DELETE ON listings BEGIN
      INSERT INTO listings_fts(listings_fts, rowid, search_key)
      VALUES ('delete', old.rowid, old.search_key);
    END;

    CREATE TRIGGER IF NOT EXISTS listings_fts_au AFTER UPDATE ON listings BEGIN
      INSERT INTO listings_fts(listings_fts, rowid, search_key)
      VALUES ('delete', old.rowid, old.search_key);
      INSERT INTO listings_fts(rowid, search_key) VALUES (new.rowid, new.search_key);
    END;
  `);

  db.exec("INSERT INTO listings_fts(listings_fts) VALUES ('rebuild')");
  db.pragma("user_version = 4");
}

/**
 * v5: distancias reales entre barrios. La matriz se calcula al migrar para que
 * el catálogo pueda ordenar por cercania sin funciones trigonométricas en SQL.
 */
function migrateToV5(db: Db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS cities (
      name TEXT PRIMARY KEY,
      lat REAL NOT NULL,
      lng REAL NOT NULL
    );

    CREATE TABLE IF NOT EXISTS city_distances (
      from_name TEXT NOT NULL,
      to_name TEXT NOT NULL,
      km REAL NOT NULL,
      PRIMARY KEY (from_name, to_name)
    );
  `);

  const upsertCity = db.prepare(
    "INSERT INTO cities (name, lat, lng) VALUES (?, ?, ?) ON CONFLICT(name) DO UPDATE SET lat = excluded.lat, lng = excluded.lng",
  );
  const upsertDistance = db.prepare(
    "INSERT INTO city_distances (from_name, to_name, km) VALUES (?, ?, ?) ON CONFLICT(from_name, to_name) DO UPDATE SET km = excluded.km",
  );

  db.transaction(() => {
    for (const city of CITIES) {
      upsertCity.run(city.name, city.lat, city.lng);
    }
    for (const row of cityDistances()) {
      upsertDistance.run(row.from, row.to, row.km);
    }
  })();

  db.pragma("user_version = 5");
}

/**
 * v6: verificación de correo y recuperación de contraseña. Los tokens se
 * guardan hasheados y son de un solo uso.
 */
function migrateToV6(db: Db) {
  if (!(db.pragma("table_info(users)") as { name: string }[]).some((c) => c.name === "email_verified_at")) {
    db.exec("ALTER TABLE users ADD COLUMN email_verified_at TEXT");
    // Las cuentas que ya existían se consideran verificadas: no tenían el paso.
    db.exec(
      "UPDATE users SET email_verified_at = created_at WHERE email IS NOT NULL AND is_suspended = 0",
    );
  }

  db.exec(`
    CREATE TABLE IF NOT EXISTS account_tokens (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      purpose TEXT NOT NULL,
      token_hash TEXT NOT NULL UNIQUE,
      expires_at TEXT NOT NULL,
      used_at TEXT,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS account_tokens_user ON account_tokens(user_id, purpose);
    CREATE INDEX IF NOT EXISTS account_tokens_expiry ON account_tokens(expires_at);
  `);

  db.pragma("user_version = 6");
}

/**
 * v7: la plataforma pasa de barrios de Madrid a la región de Baden-Württemberg.
 * Solo se guarda la ciudad: se renombra la columna y se sustituye la matriz de
 * distancias por la de ciudades alemanas.
 */
function migrateToV7(db: Db) {
  db.exec(`
    DROP TABLE IF EXISTS neighborhood_distances;
    DROP TABLE IF EXISTS neighborhoods;

    CREATE TABLE IF NOT EXISTS cities (
      name TEXT PRIMARY KEY,
      lat REAL NOT NULL,
      lng REAL NOT NULL
    );

    CREATE TABLE IF NOT EXISTS city_distances (
      from_name TEXT NOT NULL,
      to_name TEXT NOT NULL,
      km REAL NOT NULL,
      PRIMARY KEY (from_name, to_name)
    );

    DELETE FROM cities;
    DELETE FROM city_distances;
  `);

  const upsertCity = db.prepare(
    "INSERT INTO cities (name, lat, lng) VALUES (?, ?, ?) ON CONFLICT(name) DO UPDATE SET lat = excluded.lat, lng = excluded.lng",
  );
  const upsertDistance = db.prepare(
    "INSERT INTO city_distances (from_name, to_name, km) VALUES (?, ?, ?) ON CONFLICT(from_name, to_name) DO UPDATE SET km = excluded.km",
  );

  db.transaction(() => {
    for (const city of CITIES) {
      upsertCity.run(city.name, city.lat, city.lng);
    }
    for (const row of cityDistances()) {
      upsertDistance.run(row.from, row.to, row.km);
    }
    // La clave de búsqueda incluye la ciudad: se recalcula para todas las filas.
    db.exec("UPDATE listings SET search_key = '', distance_km = NULL");
  })();

  db.pragma("user_version = 7");
}

/**
 * v8: capa social. Los comentarios cuelgan de la **obra** (`books`), no del
 * ejemplar: la conversación sobre un libro sobrevive a que la copia cambie de
 * dueño y se comparte entre todas las ciudades.
 */
function migrateToV8(db: Db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS book_comments (
      id TEXT PRIMARY KEY,
      book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
      author_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      parent_id TEXT REFERENCES book_comments(id) ON DELETE CASCADE,
      body TEXT NOT NULL,
      spoiler INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'visible',
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS book_comments_thread ON book_comments(book_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS book_comments_parent ON book_comments(parent_id, created_at);
    CREATE INDEX IF NOT EXISTS book_comments_author ON book_comments(author_id, created_at DESC);

    CREATE TABLE IF NOT EXISTS book_comment_likes (
      comment_id TEXT NOT NULL REFERENCES book_comments(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at TEXT NOT NULL,
      PRIMARY KEY (comment_id, user_id)
    );
  `);

  // Los avisos de comentarios necesitan apuntar a la obra, no a un ejemplar.
  const notificationColumns = (db.pragma("table_info(notifications)") as { name: string }[]).map(
    (column) => column.name,
  );
  if (notificationColumns.length > 0 && !notificationColumns.includes("book_id")) {
    db.exec("ALTER TABLE notifications ADD COLUMN book_id TEXT");
  }

  db.pragma("user_version = 8");
}

/**
 * v9: grafo social. Seguir a otros lectores permite un muro propio
 * («Siguiendo») sin abrir mensajería libre entre desconocidos.
 */
function migrateToV9(db: Db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS follows (
      follower_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      followed_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at TEXT NOT NULL,
      PRIMARY KEY (follower_id, followed_id)
    );

    CREATE INDEX IF NOT EXISTS follows_followed ON follows(followed_id, created_at DESC);
  `);

  db.pragma("user_version = 9");
}

/**
 * v10: descubrimiento y vida de club. Etiquetas curadas en los ejemplares,
 * listas de lectura (curaduría compartible) y clubs de lectura por ciudad. La
 * conversación de un club es la del libro en curso: no hay chat paralelo.
 */
function migrateToV10(db: Db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS listing_tags (
      listing_id TEXT NOT NULL REFERENCES listings(id) ON DELETE CASCADE,
      tag TEXT NOT NULL,
      PRIMARY KEY (listing_id, tag)
    );

    CREATE INDEX IF NOT EXISTS listing_tags_tag ON listing_tags(tag, listing_id);

    CREATE TABLE IF NOT EXISTS reading_lists (
      id TEXT PRIMARY KEY,
      owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS reading_lists_owner ON reading_lists(owner_id, created_at DESC);

    CREATE TABLE IF NOT EXISTS reading_list_items (
      list_id TEXT NOT NULL REFERENCES reading_lists(id) ON DELETE CASCADE,
      book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
      note TEXT NOT NULL DEFAULT '',
      added_at TEXT NOT NULL,
      PRIMARY KEY (list_id, book_id)
    );

    CREATE TABLE IF NOT EXISTS clubs (
      id TEXT PRIMARY KEY,
      owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      city TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      book_id TEXT REFERENCES books(id) ON DELETE SET NULL,
      meets_on TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS clubs_city ON clubs(city, created_at DESC);

    CREATE TABLE IF NOT EXISTS club_members (
      club_id TEXT NOT NULL REFERENCES clubs(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      joined_at TEXT NOT NULL,
      PRIMARY KEY (club_id, user_id)
    );
  `);

  db.pragma("user_version = 10");
}

/**
 * v11: cada aviso puede llevar su enlace interno. Así el aviso de «te sigue»
 * lleva al perfil y el de una respuesta, al comentario exacto.
 */
function migrateToV11(db: Db) {
  const columns = (db.pragma("table_info(notifications)") as { name: string }[]).map(
    (column) => column.name,
  );
  if (columns.length > 0 && !columns.includes("link")) {
    db.exec("ALTER TABLE notifications ADD COLUMN link TEXT");
  }
  db.pragma("user_version = 11");
}

/**
 * v12: cada parte de un intercambio puede valorar (antes el UNIQUE estaba en
 * `request_id`, así que solo la primera reseña existía). También guarda el
 * estado previo de un ejemplar retirado por moderación, para restaurarlo tal
 * cual estaba, y acelera la auditoría.
 */
function migrateToV12(db: Db) {
  db.transaction(() => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS reviews_v12 (
        id TEXT PRIMARY KEY,
        request_id TEXT NOT NULL REFERENCES requests(id) ON DELETE CASCADE,
        author_id TEXT NOT NULL REFERENCES users(id),
        target_id TEXT NOT NULL REFERENCES users(id),
        rating INTEGER NOT NULL,
        comment TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        UNIQUE (request_id, author_id)
      );
      INSERT OR IGNORE INTO reviews_v12 (id, request_id, author_id, target_id, rating, comment, created_at)
        SELECT id, request_id, author_id, target_id, rating, comment, created_at FROM reviews;
      DROP TABLE reviews;
      ALTER TABLE reviews_v12 RENAME TO reviews;
      CREATE INDEX IF NOT EXISTS reviews_target ON reviews(target_id, created_at DESC);
    `);

    const listingColumns = (db.pragma("table_info(listings)") as { name: string }[]).map(
      (column) => column.name,
    );
    if (!listingColumns.includes("moderated_from")) {
      db.exec("ALTER TABLE listings ADD COLUMN moderated_from TEXT");
    }

    db.exec("CREATE INDEX IF NOT EXISTS admin_audit_created ON admin_audit(created_at DESC)");
  })();

  db.pragma("user_version = 12");
}

/**
 * v13: verificación en dos pasos (TOTP) opcional por cuenta.
 * `totp_secret` se guarda pendiente hasta que se confirma con un código;
 * `totp_last_step` impide reutilizar un código ya consumido.
 */
function migrateToV13(db: Db) {
  const columns = (db.pragma("table_info(users)") as { name: string }[]).map(
    (column) => column.name,
  );
  if (!columns.includes("totp_secret")) {
    db.exec("ALTER TABLE users ADD COLUMN totp_secret TEXT");
  }
  if (!columns.includes("totp_enabled_at")) {
    db.exec("ALTER TABLE users ADD COLUMN totp_enabled_at TEXT");
  }
  if (!columns.includes("totp_last_step")) {
    db.exec("ALTER TABLE users ADD COLUMN totp_last_step INTEGER");
  }
  db.pragma("user_version = 13");
}

/**
 * v14: dos cambios de privacidad.
 *
 * - `requests.handover_office_id`: el intercambio ocurre en una oficina de
 *   Deutsche Post (un local público), nunca en una dirección privada.
 * - Mensajería de extremo a extremo: el servidor solo guarda el texto cifrado
 *   (`messages.ciphertext` + `iv`), la clave pública de cada persona sirve para
 *   derivar el secreto compartido y la privada nunca sale del navegador.
 */
function migrateToV14(db: Db) {
  const columnsOf = (table: string) =>
    (db.pragma(`table_info(${table})`) as { name: string }[]).map((column) => column.name);

  const requestColumns = columnsOf("requests");
  if (!requestColumns.includes("handover_office_id")) {
    db.exec("ALTER TABLE requests ADD COLUMN handover_office_id TEXT");
  }
  if (!requestColumns.includes("handover_set_at")) {
    db.exec("ALTER TABLE requests ADD COLUMN handover_set_at TEXT");
  }

  const userColumns = columnsOf("users");
  if (!userColumns.includes("public_key")) {
    db.exec("ALTER TABLE users ADD COLUMN public_key TEXT");
  }
  if (!userColumns.includes("public_key_at")) {
    db.exec("ALTER TABLE users ADD COLUMN public_key_at TEXT");
  }

  const messageColumns = columnsOf("messages");
  if (!messageColumns.includes("ciphertext")) {
    db.exec("ALTER TABLE messages ADD COLUMN ciphertext TEXT");
  }
  if (!messageColumns.includes("iv")) {
    db.exec("ALTER TABLE messages ADD COLUMN iv TEXT");
  }
  if (!messageColumns.includes("encrypted")) {
    db.exec("ALTER TABLE messages ADD COLUMN encrypted INTEGER NOT NULL DEFAULT 0");
  }

  db.pragma("user_version = 14");
}

/**
 * v15: avisos de disponibilidad por ciudad. Cada cuenta puede suscribirse a su
 * ciudad y recibe un aviso cuando alguien publica un ejemplar nuevo allí. No
 * hay correo ni notificaciones push: solo la bandeja interna.
 */
function migrateToV15(db: Db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS availability_alerts (
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      city TEXT NOT NULL,
      created_at TEXT NOT NULL,
      PRIMARY KEY (user_id, city)
    );
    CREATE INDEX IF NOT EXISTS availability_alerts_city ON availability_alerts(city);
  `);
  db.pragma("user_version = 15");
}

/**
 * v16: huellas de clave de cifrado y bandeja de salida de correo.
 *
 * - `users.public_key_id`: huella SHA-256 de la clave pública publicada; se
 *   usa para saber con qué clave se cifró cada mensaje.
 * - `messages.key_id`: clave del remitente que abrió el sobre.
 * - `mail_outbox`: los enlaces de verificación/recuperación se encolan y un
 *   worker los reintenta; antes se perdían si el proveedor fallaba.
 * - La preferencia `users.email_notifications` se añade en la v17 para no
 *   romper bases que ya habían migrado a la v16.
 */
function migrateToV16(db: Db) {
  const columnsOf = (table: string) =>
    (db.pragma(`table_info(${table})`) as { name: string }[]).map((column) => column.name);

  const userColumns = columnsOf("users");
  if (!userColumns.includes("public_key_id")) {
    db.exec("ALTER TABLE users ADD COLUMN public_key_id TEXT");
  }
  if (!userColumns.includes("email_notifications")) {
    db.exec("ALTER TABLE users ADD COLUMN email_notifications INTEGER NOT NULL DEFAULT 1");
  }

  const messageColumns = columnsOf("messages");
  if (!messageColumns.includes("key_id")) {
    db.exec("ALTER TABLE messages ADD COLUMN key_id TEXT");
  }

  db.exec(`
    CREATE TABLE IF NOT EXISTS mail_outbox (
      id TEXT PRIMARY KEY,
      to_email TEXT NOT NULL,
      subject TEXT NOT NULL,
      body TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      attempts INTEGER NOT NULL DEFAULT 0,
      next_attempt_at TEXT NOT NULL,
      last_error TEXT,
      created_at TEXT NOT NULL,
      sent_at TEXT
    );
    CREATE INDEX IF NOT EXISTS mail_outbox_pending ON mail_outbox(status, next_attempt_at);
  `);

  db.pragma("user_version = 16");
}

/**
 * v17: preferencia de avisos por correo. Se separó de la v16 para que las
 * bases que ya habían migrado a la v16 recibieran la columna.
 */
function migrateToV17(db: Db) {
  const columns = (db.pragma("table_info(users)") as { name: string }[]).map(
    (column) => column.name,
  );
  if (!columns.includes("email_notifications")) {
    db.exec("ALTER TABLE users ADD COLUMN email_notifications INTEGER NOT NULL DEFAULT 1");
  }
  db.pragma("user_version = 17");
}

/**
 * v18: el intercambio se cierra cuando las dos partes confirman la entrega.
 * Las solicitudes ya completadas se dan por confirmadas por ambas.
 */
function migrateToV18(db: Db) {
  const columns = (db.pragma("table_info(requests)") as { name: string }[]).map(
    (column) => column.name,
  );
  if (!columns.includes("owner_confirmed_at")) {
    db.exec("ALTER TABLE requests ADD COLUMN owner_confirmed_at TEXT");
  }
  if (!columns.includes("requester_confirmed_at")) {
    db.exec("ALTER TABLE requests ADD COLUMN requester_confirmed_at TEXT");
  }
  db.prepare(
    `UPDATE requests
        SET owner_confirmed_at = COALESCE(owner_confirmed_at, updated_at),
            requester_confirmed_at = COALESCE(requester_confirmed_at, updated_at)
      WHERE status = 'completed'`,
  ).run();
  db.pragma("user_version = 18");
}

/**
 * v19: los clubes ganan fecha concreta del próximo encuentro, visibilidad
 * moderable, política de entrada, progreso de lectura y asistencia. La
 * pertenencia distingue miembro de solicitud pendiente de aprobación.
 */
function migrateToV19(db: Db) {
  const clubColumns = (db.pragma("table_info(clubs)") as { name: string }[]).map(
    (column) => column.name,
  );
  const addClubColumn = (name: string, definition: string) => {
    if (!clubColumns.includes(name)) {
      db.exec(`ALTER TABLE clubs ADD COLUMN ${name} ${definition}`);
    }
  };
  addClubColumn("meets_at", "TEXT NOT NULL DEFAULT ''");
  addClubColumn("status", "TEXT NOT NULL DEFAULT 'visible'");
  addClubColumn("join_policy", "TEXT NOT NULL DEFAULT 'open'");
  addClubColumn("progress", "INTEGER NOT NULL DEFAULT 0");
  addClubColumn("progress_note", "TEXT NOT NULL DEFAULT ''");

  const memberColumns = (db.pragma("table_info(club_members)") as { name: string }[]).map(
    (column) => column.name,
  );
  if (!memberColumns.includes("status")) {
    db.exec("ALTER TABLE club_members ADD COLUMN status TEXT NOT NULL DEFAULT 'member'");
  }

  db.exec(`
    CREATE INDEX IF NOT EXISTS club_members_user ON club_members(user_id, status);
    CREATE INDEX IF NOT EXISTS clubs_status ON clubs(status, city);
    CREATE TABLE IF NOT EXISTS club_attendance (
      club_id TEXT NOT NULL REFERENCES clubs(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      meets_key TEXT NOT NULL,
      created_at TEXT NOT NULL,
      PRIMARY KEY (club_id, user_id, meets_key)
    );
    CREATE TABLE IF NOT EXISTS product_events (
      id TEXT PRIMARY KEY,
      type TEXT NOT NULL,
      user_id TEXT,
      club_id TEXT,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS product_events_type ON product_events(type, created_at DESC);
  `);

  db.pragma("user_version = 19");
}

/** v20: idioma por cuenta y ciudades de toda Alemania. */
function migrateToV20(db: Db) {
  const columns = (db.pragma("table_info(users)") as { name: string }[]).map((column) => column.name);
  if (!columns.includes("locale")) {
    db.exec("ALTER TABLE users ADD COLUMN locale TEXT NOT NULL DEFAULT 'es'");
  }

  // La v7 sembró solo Baden-Württemberg: se añaden las cities nuevas y se
  // recalculan las distancias sin borrar las filas existentes.
  const upsertCity = db.prepare(
    "INSERT INTO cities (name, lat, lng) VALUES (?, ?, ?) ON CONFLICT(name) DO UPDATE SET lat = excluded.lat, lng = excluded.lng",
  );
  const upsertDistance = db.prepare(
    "INSERT INTO city_distances (from_name, to_name, km) VALUES (?, ?, ?) ON CONFLICT(from_name, to_name) DO UPDATE SET km = excluded.km",
  );
  db.transaction(() => {
    for (const city of CITIES) {
      upsertCity.run(city.name, city.lat, city.lng);
    }
    for (const row of cityDistances()) {
      upsertDistance.run(row.from, row.to, row.km);
    }
  })();

  db.pragma("user_version = 20");
}

/** v21: cinco categorías principales en lugar de los géneros antiguos. */
function migrateToV21(db: Db) {
  db.exec(`
    UPDATE books SET category = CASE category
      WHEN 'Ensayo' THEN 'Humanidades'
      WHEN 'Narrativa' THEN 'Ficción'
      WHEN 'Fantasía' THEN 'Ficción'
      WHEN 'Poesía' THEN 'Ficción'
      WHEN 'Cómic' THEN 'Ficción'
      WHEN 'Infantil' THEN 'Ficción'
      ELSE category
    END
    WHERE category NOT IN (
      'Humanidades', 'Ciencias y técnica', 'Sociedad y política', 'Biografías', 'Ficción'
    );
  `);
  db.pragma("user_version = 21");
}

/** v22: libros que una persona busca para recibir un aviso local. */
function migrateToV22(db: Db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS book_wants (
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
      created_at TEXT NOT NULL,
      last_notified_at TEXT,
      PRIMARY KEY (user_id, book_id)
    );
    CREATE INDEX IF NOT EXISTS book_wants_book ON book_wants(book_id, user_id);
    CREATE INDEX IF NOT EXISTS book_wants_user ON book_wants(user_id, created_at DESC);
  `);
  db.pragma("user_version = 22");
}

/** v23: idioma del libro, estados de lectura y código de entrega del intercambio. */
function migrateToV23(db: Db) {
  const columns = (table: string) =>
    (db.pragma(`table_info(${table})`) as { name: string }[]).map((column) => column.name);

  if (!columns("books").includes("language")) {
    db.exec("ALTER TABLE books ADD COLUMN language TEXT NOT NULL DEFAULT 'No especificado'");
  }
  if (!columns("requests").includes("handover_code")) {
    db.exec("ALTER TABLE requests ADD COLUMN handover_code TEXT");
  }
  db.exec(`
    CREATE TABLE IF NOT EXISTS reading_states (
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
      status TEXT NOT NULL CHECK (status IN ('reading', 'read')),
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (user_id, book_id)
    );
    CREATE INDEX IF NOT EXISTS reading_states_book ON reading_states(book_id, status);
    CREATE INDEX IF NOT EXISTS reading_states_user ON reading_states(user_id, updated_at DESC);
  `);
  db.pragma("user_version = 23");
}

/** v24: idioma de las ediciones de demostración ya sembradas. */
function migrateToV24(db: Db) {
  const languages: Array<[string, string]> = [
    ["9780525559474", "Inglés"],
    ["9788417860790", "Español"],
    ["9781501161933", "Inglés"],
    ["9780399590504", "Inglés"],
    ["9788401352836", "Español"],
    ["9788433998873", "Español"],
  ];
  const update = db.prepare(
    "UPDATE books SET language = ? WHERE isbn = ? AND language = 'No especificado'",
  );
  db.transaction(() => {
    for (const [isbn, language] of languages) update.run(language, isbn);
  })();
  db.pragma("user_version = 24");
}

/** v25: préstamo rotatorio de ejemplares dentro de un club. */
function migrateToV25(db: Db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS club_loans (
      id TEXT PRIMARY KEY,
      club_id TEXT NOT NULL REFERENCES clubs(id) ON DELETE CASCADE,
      listing_id TEXT NOT NULL REFERENCES listings(id) ON DELETE CASCADE,
      lender_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      borrower_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      due_at TEXT,
      returned_at TEXT,
      created_at TEXT NOT NULL
    );
    CREATE UNIQUE INDEX IF NOT EXISTS club_loans_active_listing
      ON club_loans(listing_id) WHERE returned_at IS NULL;
    CREATE INDEX IF NOT EXISTS club_loans_club
      ON club_loans(club_id, returned_at, created_at DESC);
  `);
  db.pragma("user_version = 25");
}

/**
 * v26: índices que faltaban en caminos calientes (auditoría del 4-nov-2026).
 *
 * - `listings(book_id)`: la ficha de obra, las recomendaciones, la estantería
 *   del perfil y el sitemap filtran por obra; sin índice era un barrido completo.
 * - `mail_outbox(to_email, created_at)`: el tope de 5 correos/hora por dirección
 *   se comprueba en cada aviso.
 * - `admin_audit(action, target_id)`: la lista de cuentas suspendidas busca la
 *   última sanción por persona.
 * - `reports(reporter_id, target_type, target_id)`: evita denuncias duplicadas.
 * - `messages(sender_id)`: métricas de actividad de la comunidad.
 */
function migrateToV26(db: Db) {
  db.exec(`
    CREATE INDEX IF NOT EXISTS listings_book ON listings(book_id, status);
    CREATE INDEX IF NOT EXISTS mail_outbox_to ON mail_outbox(to_email, created_at);
    CREATE INDEX IF NOT EXISTS admin_audit_target ON admin_audit(action, target_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS reports_reporter ON reports(reporter_id, target_type, target_id);
    CREATE INDEX IF NOT EXISTS messages_sender ON messages(sender_id, created_at DESC);
  `);
  db.pragma("user_version = 26");
}

/**
 * v27: una categoría fuera del catálogo actual deja el libro invisible en todos
 * los filtros. Las bases migradas desde v20 podían conservar textos heredados.
 */
function migrateToV27(db: Db) {
  const allowed = CATEGORIES.map((category) => `'${category.replace(/'/g, "''")}'`).join(", ");
  const { changes } = db
    .prepare(`UPDATE books SET category = ? WHERE category NOT IN (${allowed})`)
    .run(CATEGORIES[CATEGORIES.length - 1]);
  if (changes > 0) {
    console.warn(`[db] ${changes} libros con categoría desconocida normalizados`);
  }
  db.pragma("user_version = 27");
}

/**
 * v28: historial de claves públicas de cifrado. Permite auditar rotaciones y
 * enseñar en el perfil cuándo cambió la clave.
 */
function migrateToV28(db: Db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS public_key_history (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      key_id TEXT NOT NULL,
      public_jwk TEXT NOT NULL,
      reason TEXT NOT NULL,
      created_at TEXT NOT NULL,
      replaced_at TEXT
    );
    CREATE INDEX IF NOT EXISTS public_key_history_user
      ON public_key_history(user_id, created_at DESC);
  `);

  // Las claves ya publicadas antes de esta migración cuentan como iniciales.
  const existing = db
    .prepare(
      `SELECT id, public_key, public_key_id, COALESCE(public_key_at, created_at) AS at
         FROM users
        WHERE public_key IS NOT NULL AND public_key_id IS NOT NULL
          AND NOT EXISTS (SELECT 1 FROM public_key_history h WHERE h.user_id = users.id)`,
    )
    .all() as { id: string; public_key: string; public_key_id: string; at: string }[];
  const insert = db.prepare(
    `INSERT INTO public_key_history (id, user_id, key_id, public_jwk, reason, created_at)
     VALUES (?, ?, ?, ?, 'initial', ?)`,
  );
  db.transaction(() => {
    for (const row of existing) {
      insert.run(`pkh_${randomUUID()}`, row.id, row.public_key_id, row.public_key, row.at);
    }
  })();
  if (existing.length > 0) {
    console.log(`[db] historial de claves iniciado para ${existing.length} cuentas`);
  }
  db.pragma("user_version = 28");
}

/**
 * v29: las portadas pasan a servirse desde `/api/cover/<isbn>`. Antes el
 * navegador las pedía a Open Library, que así recibía la IP de cada lector y el
 * ISBN que estaba mirando. Se reescriben las URL ya guardadas.
 */
function migrateToV29(db: Db) {
  const { changes } = db
    .prepare(
      `UPDATE books
          SET cover_url = '/api/cover/' || isbn
        WHERE isbn IS NOT NULL
          AND cover_url LIKE 'https://covers.openlibrary.org/%'`,
    )
    .run();
  if (changes > 0) {
    console.log(`[db] ${changes} portadas pasan a servirse desde la aplicación`);
  }
  db.pragma("user_version = 29");
}

/**
 * v30: las etiquetas pasan a ser temáticas (Historia, Física, Sociología…).
 * Las que ya no existen —«Firmado», «Novela negra», «Memorias»…— se retiran de
 * los ejemplares para que el filtro no ofrezca etiquetas muertas.
 */
function migrateToV30(db: Db) {
  const allowed = TAGS.map((tag) => `'${tag.replace(/'/g, "''")}'`).join(", ");
  const { changes } = db.prepare(`DELETE FROM listing_tags WHERE tag NOT IN (${allowed})`).run();
  if (changes > 0) {
    console.log(`[db] ${changes} etiquetas antiguas retiradas (ahora son temáticas)`);
  }
  db.pragma("user_version = 30");
}

/**
 * v31: cada libro pasa a tener una **clave de obra**, para que las distintas
 * ediciones del mismo título (otro ISBN, otra editorial) se agrupen: la
 * conversación y los ejemplares son del libro, no de la edición.
 *
 * Se rellena a partir del título y la autoría con la misma fórmula que usa el
 * alta de publicaciones, así que las filas antiguas y las nuevas coinciden.
 */
function migrateToV31(db: Db) {
  const columns = (db.pragma("table_info(books)") as { name: string }[]).map((column) => column.name);
  if (!columns.includes("work_key")) {
    db.exec("ALTER TABLE books ADD COLUMN work_key TEXT");
  }
  const rows = db.prepare("SELECT id, title, author FROM books").all() as {
    id: string;
    title: string;
    author: string;
  }[];
  const update = db.prepare("UPDATE books SET work_key = ? WHERE id = ?");
  const migrate = db.transaction(() => {
    for (const row of rows) update.run(workKeyFromTitle(row.title, row.author), row.id);
  });
  migrate();
  db.exec("CREATE INDEX IF NOT EXISTS books_work_key ON books(work_key)");
  db.pragma("user_version = 31");
}

/**
 * v32: foro propio de cada club.
 *
 * Hasta aquí la conversación del club era «prestada»: se remitía al hilo
 * público del libro, donde se mezclaba con la de toda la plataforma. El club
 * gana un tablón suyo, visible solo para sus miembros, con mensajes, un nivel
 * de respuestas y «me gusta». `status` es la misma paleta que usan los
 * comentarios (`visible` / `deleted` / `hidden`), así que la moderación no
 * necesita un camino nuevo.
 */
function migrateToV32(db: Db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS club_posts (
      id TEXT PRIMARY KEY,
      club_id TEXT NOT NULL REFERENCES clubs(id) ON DELETE CASCADE,
      author_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      parent_id TEXT REFERENCES club_posts(id) ON DELETE CASCADE,
      body TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'visible',
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS club_posts_thread
      ON club_posts(club_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS club_posts_parent ON club_posts(parent_id, created_at);
    CREATE INDEX IF NOT EXISTS club_posts_author ON club_posts(author_id, created_at DESC);

    CREATE TABLE IF NOT EXISTS club_post_likes (
      post_id TEXT NOT NULL REFERENCES club_posts(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at TEXT NOT NULL,
      PRIMARY KEY (post_id, user_id)
    );
  `);
  db.pragma("user_version = 32");
}

/**
 * v33: el club aprende a decir **dónde** se ve y a decidir entre todos.
 *
 * - `meets_place` y `meets_link`: el sitio del encuentro (una cafetería, una sala,
 *   un enlace de videollamada). Sin esto el club solo sabía la fecha.
 * - `club_polls` + `club_poll_options` + `club_poll_votes`: una votación de la
 *   próxima lectura. Un voto por persona y votación (la clave primaria lo
 *   garantiza), y se puede cambiar mientras esté abierta.
 */
function migrateToV33(db: Db) {
  const columnas = (db.pragma("table_info(clubs)") as { name: string }[]).map(
    (column) => column.name,
  );
  if (!columnas.includes("meets_place")) {
    db.exec("ALTER TABLE clubs ADD COLUMN meets_place TEXT NOT NULL DEFAULT ''");
  }
  if (!columnas.includes("meets_link")) {
    db.exec("ALTER TABLE clubs ADD COLUMN meets_link TEXT NOT NULL DEFAULT ''");
  }

  db.exec(`
    CREATE TABLE IF NOT EXISTS club_polls (
      id TEXT PRIMARY KEY,
      club_id TEXT NOT NULL REFERENCES clubs(id) ON DELETE CASCADE,
      question TEXT NOT NULL,
      created_at TEXT NOT NULL,
      closed_at TEXT
    );

    CREATE INDEX IF NOT EXISTS club_polls_club ON club_polls(club_id, created_at DESC);

    CREATE TABLE IF NOT EXISTS club_poll_options (
      id TEXT PRIMARY KEY,
      poll_id TEXT NOT NULL REFERENCES club_polls(id) ON DELETE CASCADE,
      book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
      position INTEGER NOT NULL DEFAULT 0
    );

    CREATE INDEX IF NOT EXISTS club_poll_options_poll ON club_poll_options(poll_id, position);

    CREATE TABLE IF NOT EXISTS club_poll_votes (
      poll_id TEXT NOT NULL REFERENCES club_polls(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      option_id TEXT NOT NULL REFERENCES club_poll_options(id) ON DELETE CASCADE,
      created_at TEXT NOT NULL,
      PRIMARY KEY (poll_id, user_id)
    );

    CREATE INDEX IF NOT EXISTS club_poll_votes_option ON club_poll_votes(option_id);
  `);
  db.pragma("user_version = 33");
}

/**
 * v34: cada club puede tener **personas de confianza** que ayuden a llevarlo.
 *
 * `club_members.role` distingue al miembro corriente del moderador: quien
 * aprueba o rechaza las solicitudes de entrada y puede retirar mensajes del
 * foro sin ser quien creó el club. Editar el club, cerrarlo o cederlo sigue
 * siendo exclusivo de su dueño, y la columna se queda en 'member' por defecto
 * para que ninguna fila antigua cambie de significado.
 */
function migrateToV34(db: Db) {
  const columnas = (db.pragma("table_info(club_members)") as { name: string }[]).map(
    (column) => column.name,
  );
  if (!columnas.includes("role")) {
    db.exec("ALTER TABLE club_members ADD COLUMN role TEXT NOT NULL DEFAULT 'member'");
  }
  db.exec(`
    CREATE INDEX IF NOT EXISTS club_members_role ON club_members(club_id, role);
  `);
  db.pragma("user_version = 34");
}

/**
 * v35: la plataforma se restringe a **Baden-Württemberg**. La lista de ciudades
 * vuelve a ser la de la región (103 municipios) y la matriz de distancias se
 * recalcula solo con ellas. No se borra ningún dato de personas, ejemplares ni
 * clubs: las filas que ya existían con una ciudad de fuera de la región se
 * quedan como están (sin distancia calculable) y, a partir de aquí, la
 * validación de ciudad solo acepta municipios de la lista.
 */
function migrateToV35(db: Db) {
  // Las ciudades de fuera de la región dejan de existir en el catálogo.
  db.exec(`
    DELETE FROM city_distances;
    DELETE FROM cities;
  `);

  const upsertCity = db.prepare("INSERT INTO cities (name, lat, lng) VALUES (?, ?, ?)");
  const upsertDistance = db.prepare(
    "INSERT INTO city_distances (from_name, to_name, km) VALUES (?, ?, ?)",
  );
  db.transaction(() => {
    for (const city of CITIES) {
      upsertCity.run(city.name, city.lat, city.lng);
    }
    for (const row of cityDistances()) {
      upsertDistance.run(row.from, row.to, row.km);
    }
  })();

  db.pragma("user_version = 35");
}

/**
 * v36: **mensajes directos cifrados** entre personas que se siguen mutuamente.
 * Un hilo por pareja (con los dos identificadores ordenados, así no hay dos
 * conversaciones espejo) y el mismo sobre cifrado que las conversaciones de un
 * intercambio: el servidor guarda `ciphertext` + `iv` + huella, nunca el texto.
 */
function migrateToV36(db: Db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS dm_threads (
      id TEXT PRIMARY KEY,
      user_a TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      user_b TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at TEXT NOT NULL,
      last_message_at TEXT,
      UNIQUE (user_a, user_b)
    );

    CREATE TABLE IF NOT EXISTS dm_messages (
      id TEXT PRIMARY KEY,
      thread_id TEXT NOT NULL REFERENCES dm_threads(id) ON DELETE CASCADE,
      sender_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      body TEXT NOT NULL DEFAULT '',
      ciphertext TEXT,
      iv TEXT,
      key_id TEXT,
      encrypted INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS dm_reads (
      thread_id TEXT NOT NULL REFERENCES dm_threads(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      read_at TEXT NOT NULL,
      PRIMARY KEY (thread_id, user_id)
    );

    CREATE INDEX IF NOT EXISTS dm_threads_user_a ON dm_threads(user_a, last_message_at DESC);
    CREATE INDEX IF NOT EXISTS dm_threads_user_b ON dm_threads(user_b, last_message_at DESC);
    CREATE INDEX IF NOT EXISTS dm_messages_thread ON dm_messages(thread_id, created_at);
  `);
  db.pragma("user_version = 36");
}

/**
 * v37: entrega por correo.
 *
 * Hasta ahora un intercambio se cerraba en mano en una oficina de Deutsche Post
 * y el código de entrega se enseñaba en pantalla. Con el envío por correo el
 * libro viaja a una Packstation y **el código tiene que ir impreso dentro**, así
 * que la entrega necesita su propio juego de columnas.
 *
 * El número de cliente de DHL (Postnummer) identifica a la persona en la
 * Packstation: se guarda cifrado con `APP_ENCRYPTION_KEY` (igual que el secreto
 * TOTP), porque es un dato personal que no hace falta en claro para nada.
 */
function migrateToV37(db: Db) {
  const columns = (db.pragma("table_info(requests)") as { name: string }[]).map(
    (column) => column.name,
  );
  const add = (name: string, sql: string) => {
    if (columns.includes(name)) return;
    db.exec(`ALTER TABLE requests ADD COLUMN ${sql}`);
  };
  add("handover_method", "handover_method TEXT NOT NULL DEFAULT 'in_person'");
  add("ship_number", "ship_number TEXT");
  add("ship_station", "ship_station TEXT");
  add("ship_postal_code", "ship_postal_code TEXT");
  add("ship_city", "ship_city TEXT");
  add("ship_set_at", "ship_set_at TEXT");
  db.pragma("user_version = 37");
}

/**
 * v38: toda Alemania y envío sin oficinas.
 *
 * 1. El catálogo de ciudades vuelve a ser el de **toda Alemania** (123
 *    municipios con coordenadas) y la matriz de distancias se recalcula.
 * 2. La entrega deja de usar oficinas de Deutsche Post: el libro se envía a una
 *    **Packstation** o a la **dirección** que indique quien lo recibe. Todos los
 *    datos del envío se guardan **cifrados** (`APP_ENCRYPTION_KEY`), también los
 *    que ya estaban guardados en claro.
 */
function migrateToV38(db: Db) {
  db.exec(`
    DELETE FROM city_distances;
    DELETE FROM cities;
  `);

  const upsertCity = db.prepare("INSERT INTO cities (name, lat, lng) VALUES (?, ?, ?)");
  const upsertDistance = db.prepare(
    "INSERT INTO city_distances (from_name, to_name, km) VALUES (?, ?, ?)",
  );
  db.transaction(() => {
    for (const city of CITIES) {
      upsertCity.run(city.name, city.lat, city.lng);
    }
    for (const row of cityDistances()) {
      upsertDistance.run(row.from, row.to, row.km);
    }
  })();

  const columns = (db.pragma("table_info(requests)") as { name: string }[]).map(
    (column) => column.name,
  );
  if (!columns.includes("ship_kind")) {
    db.exec("ALTER TABLE requests ADD COLUMN ship_kind TEXT");
  }
  if (!columns.includes("ship_street")) {
    db.exec("ALTER TABLE requests ADD COLUMN ship_street TEXT");
  }

  // Los datos de envío que ya existían se cifran ahora (y se marcan como
  // Packstation, que era la única forma de envío que había).
  const filas = db
    .prepare(
      "SELECT id, ship_number, ship_station, ship_postal_code, ship_city, ship_kind FROM requests",
    )
    .all() as {
    id: string;
    ship_number: string | null;
    ship_station: string | null;
    ship_street: string | null;
    ship_postal_code: string | null;
    ship_city: string | null;
    ship_kind: string | null;
  }[];
  const guardar = db.prepare(
    "UPDATE requests SET ship_kind = ?, ship_number = ?, ship_station = ?, ship_postal_code = ?, ship_city = ? WHERE id = ?",
  );
  // Cada campo se cifra atado a su solicitud y a su columna, igual que hace el
  // repositorio: aquí se recoge lo que la v37 guardó en claro.
  const cifrar = (valor: string | null, campo: string, solicitud: string) =>
    valor && !isEncrypted(valor) ? encryptSecret(valor, shipContext(solicitud, campo)) : valor;
  db.transaction(() => {
    for (const fila of filas) {
      if (!fila.ship_number && !fila.ship_street) continue;
      guardar.run(
        fila.ship_kind ?? "packstation",
        cifrar(fila.ship_number, "ship_number", fila.id),
        cifrar(fila.ship_station, "ship_station", fila.id),
        cifrar(fila.ship_postal_code, "ship_postal_code", fila.id),
        cifrar(fila.ship_city, "ship_city", fila.id),
        fila.id,
      );
    }
  })();

  // La oficina de entrega deja de existir. Si el SQLite del sistema no admite
  // `DROP COLUMN`, la columna se queda sin uso (nadie la lee ya).
  try {
    db.exec("ALTER TABLE requests DROP COLUMN handover_office_id");
  } catch {
    // Sin borrar: el código ya no la consulta.
  }

  db.pragma("user_version = 38");
}

/**
 * v39: ficha bibliográfica de la edición y autoría visible en las listas.
 *
 * La DNB (MARC21) da Verlag, Erscheinungsjahr y Reihe: son los datos que
 * convierten una ficha en una «Titelaufnahme» y los que se enseñan en la obra.
 * `show_owner` es la única pieza que decide si el nombre de quien firma una
 * lista aparece en la versión pública: por defecto, no.
 */
function migrateToV39(db: Db) {
  const columns = (table: string) =>
    (db.pragma(`table_info(${table})`) as { name: string }[]).map((column) => column.name);
  const add = (table: string, column: string, ddl: string) => {
    if (!columns(table).includes(column)) {
      db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${ddl}`);
    }
  };

  add("books", "publisher", "TEXT");
  add("books", "year", "TEXT");
  add("books", "series", "TEXT");
  add("reading_lists", "show_owner", "INTEGER NOT NULL DEFAULT 0");

  db.pragma("user_version = 39");
}

/**
 * v40: una clave de cifrado por dispositivo y un sobre por clave.
 *
 * Hasta aquí una cuenta tenía **una** clave pública: entrar con otro navegador
 * sustituía la anterior y el primero dejaba de leer los mensajes nuevos. Ahora
 * cada dispositivo ocupa una ranura (`web`, `android`) y los mensajes llevan un
 * sobre por cada clave del destinatario, así que los dos leen lo mismo.
 *
 * La clave única anterior era la del navegador: se copia a la ranura `web`.
 * Los mensajes anteriores conservan su único sobre en `ciphertext`/`iv`; los
 * clientes lo aceptan como respaldo y no hace falta reescribirlos.
 */
function migrateToV40(db: Db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS user_keys (
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      platform TEXT NOT NULL,
      key_id TEXT NOT NULL,
      public_jwk TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (user_id, platform)
    );
    CREATE INDEX IF NOT EXISTS user_keys_user ON user_keys(user_id);

    CREATE TABLE IF NOT EXISTS message_envelopes (
      message_id TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
      key_id TEXT NOT NULL,
      ciphertext TEXT NOT NULL,
      iv TEXT NOT NULL,
      PRIMARY KEY (message_id, key_id)
    );

    CREATE TABLE IF NOT EXISTS dm_message_envelopes (
      message_id TEXT NOT NULL REFERENCES dm_messages(id) ON DELETE CASCADE,
      key_id TEXT NOT NULL,
      ciphertext TEXT NOT NULL,
      iv TEXT NOT NULL,
      PRIMARY KEY (message_id, key_id)
    );
  `);

  const columns = (table: string) =>
    (db.pragma(`table_info(${table})`) as { name: string }[]).map((column) => column.name);
  if (!columns("public_key_history").includes("platform")) {
    db.exec("ALTER TABLE public_key_history ADD COLUMN platform TEXT NOT NULL DEFAULT 'web'");
  }

  // La clave única de la versión anterior pasa a ser la del navegador.
  db.prepare(
    `INSERT OR IGNORE INTO user_keys
       (user_id, platform, key_id, public_jwk, created_at, updated_at)
     SELECT id, 'web', public_key_id, public_key,
            COALESCE(public_key_at, created_at),
            COALESCE(public_key_at, created_at)
       FROM users
      WHERE public_key IS NOT NULL AND public_key_id IS NOT NULL`,
  ).run();

  db.pragma("user_version = 40");
}

/**
 * v41: escalón retirado.
 *
 * Creaba la cola de avisos en redes sociales. La función se eliminó del
 * proyecto y la v67 borra las tablas que pudieran quedar; este escalón solo
 * mantiene la numeración para las bases antiguas.
 */
function migrateToV41(db: Db) {
  db.pragma("user_version = 41");
}

/** v42: escalón retirado (columna de imagen de la cola social). */
function migrateToV42(db: Db) {
  db.pragma("user_version = 42");
}

/** v43: escalón retirado (columnas de autoría y día de la cola social). */
function migrateToV43(db: Db) {
  db.pragma("user_version = 43");
}

/**
 * v44: el ejemplar cambia de manos.
 *
 * Cuando un intercambio se cierra, la fila del ejemplar original queda `given`
 * (es el histórico del intercambio) y quien lo recibe estrena **su propia
 * copia**, en pausa y en su ciudad, para que el libro pueda volver a viajar.
 *
 * `from_listing_id` y `from_request_id` dejan el rastro de por dónde ha pasado
 * la copia, y el índice único impide que un mismo intercambio genere dos
 * herederos (los `NULL` de las copias normales no chocan entre sí: el índice es
 * parcial).
 */
function migrateToV44(db: Db) {
  const columns = (db.pragma("table_info(listings)") as { name: string }[]).map(
    (column) => column.name,
  );
  if (!columns.includes("from_listing_id")) {
    db.exec("ALTER TABLE listings ADD COLUMN from_listing_id TEXT");
  }
  if (!columns.includes("from_request_id")) {
    db.exec("ALTER TABLE listings ADD COLUMN from_request_id TEXT");
  }
  db.exec(`
    CREATE UNIQUE INDEX IF NOT EXISTS listings_from_request
      ON listings(from_request_id) WHERE from_request_id IS NOT NULL;
  `);
  db.pragma("user_version = 44");
}

/** v45: escalón retirado (memoria de «me gusta» en redes sociales). */
function migrateToV45(db: Db) {
  db.pragma("user_version = 45");
}

/**
 * Índice de búsqueda de obras (`books_fts`).
 *
 * `searchBooks()` filtraba con `unaccent(title) LIKE '%término%'`, que no puede
 * usar ningún índice: cada pulsación del selector de libros recorría la tabla
 * entera. Aquí se crea el índice FTS5 equivalente al de `listings_fts`, con
 * `remove_diacritics` para que «infínito» encuentre «infinito», y los tres
 * disparadores que lo mantienen al día.
 *
 * `content='books'` guarda solo el índice: el texto sigue viviendo en `books`.
 */
function migrateToV46(db: Db) {
  db.exec(`
    CREATE VIRTUAL TABLE IF NOT EXISTS books_fts USING fts5(
      title, author,
      content='books',
      content_rowid='rowid',
      tokenize='unicode61 remove_diacritics 2'
    );

    CREATE TRIGGER IF NOT EXISTS books_fts_ai AFTER INSERT ON books BEGIN
      INSERT INTO books_fts(rowid, title, author) VALUES (new.rowid, new.title, new.author);
    END;
    CREATE TRIGGER IF NOT EXISTS books_fts_ad AFTER DELETE ON books BEGIN
      INSERT INTO books_fts(books_fts, rowid, title, author)
      VALUES ('delete', old.rowid, old.title, old.author);
    END;
    CREATE TRIGGER IF NOT EXISTS books_fts_au AFTER UPDATE ON books BEGIN
      INSERT INTO books_fts(books_fts, rowid, title, author)
      VALUES ('delete', old.rowid, old.title, old.author);
      INSERT INTO books_fts(rowid, title, author) VALUES (new.rowid, new.title, new.author);
    END;

    INSERT INTO books_fts(books_fts) VALUES ('rebuild');
  `);
  db.pragma("user_version = 46");
}

/**
 * Las sesiones guardan quién las abrió y cuándo se usaron por última vez: es lo
 * que permite a la persona ver sus accesos y cerrar uno solo.
 */
function migrateToV47(db: Db) {
  const columns = (db.pragma("table_info(sessions)") as { name: string }[]).map(
    (column) => column.name,
  );
  if (!columns.includes("user_agent")) {
    db.exec("ALTER TABLE sessions ADD COLUMN user_agent TEXT NOT NULL DEFAULT ''");
  }
  if (!columns.includes("last_seen_at")) {
    db.exec("ALTER TABLE sessions ADD COLUMN last_seen_at TEXT");
  }
  // Las sesiones que ya existían: el último uso conocido es el alta.
  db.exec("UPDATE sessions SET last_seen_at = created_at WHERE last_seen_at IS NULL");
  db.pragma("user_version = 47");
}

/**
 * Visibilidad elegida: quién ve el perfil, si la ciudad se enseña, cómo se
 * firman reseñas y comentarios y quién puede escribir por mensaje directo.
 *
 * Los valores por defecto reproducen el comportamiento anterior (comunidad,
 * ciudad visible, firma con el nombre, mensajes entre seguidores mutuos).
 */
function migrateToV48(db: Db) {
  const columns = (db.pragma("table_info(users)") as { name: string }[]).map(
    (column) => column.name,
  );
  const add = (name: string, definition: string) => {
    if (!columns.includes(name)) db.exec(`ALTER TABLE users ADD COLUMN ${name} ${definition}`);
  };
  add("profile_visibility", "TEXT NOT NULL DEFAULT 'members'");
  add("city_precision", "TEXT NOT NULL DEFAULT 'exact'");
  add("sign_as", "TEXT NOT NULL DEFAULT 'name'");
  add("dm_policy", "TEXT NOT NULL DEFAULT 'mutual'");
  db.pragma("user_version = 48");
}

/**
 * v49: avisos del navegador (Web Push).
 *
 * Una fila por dispositivo y navegador. El `endpoint` es único porque lo asigna
 * el servicio de push y es lo que identifica al aparato; las claves (`p256dh`,
 * `auth`) las genera el navegador al suscribirse. Si el servicio responde
 * 404/410, la fila se borra sola al intentar el siguiente envío.
 */
function migrateToV49(db: Db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS push_subscriptions (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id),
      endpoint TEXT NOT NULL UNIQUE,
      p256dh TEXT NOT NULL,
      auth TEXT NOT NULL,
      user_agent TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS push_subscriptions_user ON push_subscriptions(user_id);
  `);
  db.pragma("user_version = 49");
}

/**
 * v50: sinopsis y número de páginas de la edición.
 *
 * Las dos salen del mismo registro bibliográfico que ya se consulta al
 * publicar (`isbn-metadata.ts`): la sinopsis de la obra en Open Library o del
 * campo 520 de la MARC, y las páginas del 300 o de `number_of_pages`. Se
 * guardan para poder enseñarlas en la ficha pública sin volver a salir a la
 * red. Las filas antiguas se quedan a `NULL` hasta que se rellenen a mano.
 */
function migrateToV50(db: Db) {
  const columns = (db.pragma("table_info(books)") as { name: string }[]).map(
    (column) => column.name,
  );
  const add = (name: string, definition: string) => {
    if (!columns.includes(name)) db.exec(`ALTER TABLE books ADD COLUMN ${name} ${definition}`);
  };
  add("description", "TEXT");
  add("pages", "INTEGER");
  db.pragma("user_version = 50");
}

/** v51: escalón retirado (reescritura del texto de la cola social). */
function migrateToV51(db: Db) {
  db.pragma("user_version = 51");
}

/**
 * v52: gobernanza de la instancia.
 *
 * - `is_moderator` separa la moderación cotidiana de la administración: un
 *   moderador revisa denuncias y oculta contenido, pero no suspende cuentas.
 * - `suspended_until` y `suspension_reason` hacen que una suspensión tenga
 *   plazo y motivo, en vez de ser indefinida y sin explicación.
 * - `appeals` guarda la apelación de la persona sancionada y su revisión por
 *   otra persona del equipo.
 */
function migrateToV52(db: Db) {
  const columns = (table: string) =>
    (db.pragma(`table_info(${table})`) as { name: string }[]).map((column) => column.name);
  const userColumns = columns("users");
  if (!userColumns.includes("is_moderator")) {
    db.exec("ALTER TABLE users ADD COLUMN is_moderator INTEGER NOT NULL DEFAULT 0");
  }
  if (!userColumns.includes("suspended_until")) {
    db.exec("ALTER TABLE users ADD COLUMN suspended_until TEXT");
  }
  if (!userColumns.includes("suspension_reason")) {
    db.exec("ALTER TABLE users ADD COLUMN suspension_reason TEXT");
  }
  db.exec(`
    CREATE TABLE IF NOT EXISTS appeals (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      audit_id TEXT NOT NULL,
      sanctioner_id TEXT,
      sanction_reason TEXT NOT NULL DEFAULT '',
      sanction_at TEXT,
      message TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'open',
      reviewer_id TEXT REFERENCES users(id),
      resolution TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      resolved_at TEXT
    );
    CREATE INDEX IF NOT EXISTS appeals_status ON appeals(status, created_at);
    CREATE INDEX IF NOT EXISTS appeals_user ON appeals(user_id, created_at DESC);
    CREATE UNIQUE INDEX IF NOT EXISTS appeals_open ON appeals(audit_id) WHERE status = 'open';
  `);
  db.pragma("user_version = 52");
}

/**
 * v53: una apelación puede revisarla alguien ajeno al equipo (otra instancia,
 * una persona de confianza). Se guarda con qué carácter se revisó para que la
 * auditoría no atribuya a la plantilla una decisión que no tomó.
 */
function migrateToV53(db: Db) {
  const columns = (db.pragma("table_info(appeals)") as { name: string }[]).map(
    (column) => column.name,
  );
  if (!columns.includes("reviewed_by_kind")) {
    db.exec("ALTER TABLE appeals ADD COLUMN reviewed_by_kind TEXT NOT NULL DEFAULT 'staff'");
  }
  if (!columns.includes("reviewed_by_name")) {
    db.exec("ALTER TABLE appeals ADD COLUMN reviewed_by_name TEXT");
  }
  db.pragma("user_version = 53");
}

/**
 * v54: instantáneas firmadas del catálogo público.
 *
 * No guarda nada de personas: una fila por instantánea con el hash del
 * contenido, la raíz de Merkle y la firma. El contenido comprimido es lo que se
 * descarga para verificar; se poda por retención y la fila se conserva para que
 * la cadena de raíces no se rompa.
 */
function migrateToV54(db: Db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS transparency_snapshots (
      id TEXT PRIMARY KEY,
      created_at TEXT NOT NULL,
      item_count INTEGER NOT NULL,
      merkle_root TEXT NOT NULL,
      payload_hash TEXT NOT NULL,
      previous_root TEXT,
      payload BLOB,
      signature TEXT,
      public_key TEXT,
      signer TEXT
    );
    CREATE INDEX IF NOT EXISTS transparency_snapshots_created
      ON transparency_snapshots(created_at DESC);
  `);
  db.pragma("user_version = 54");
}

/** v55: escalón retirado (segunda reescritura del texto de la cola social). */
function migrateToV55(db: Db) {
  db.pragma("user_version = 55");
}

/**
 * v56: el viaje del ejemplar.
 *
 * `listings.from_listing_id` guarda de dónde vino cada copia desde la v44, pero
 * hasta ahora nadie lo enseñaba: la ficha solo contaba el anuncio actual. Con
 * la columna `show_journey` quien tiene el libro decide si su recorrido se
 * cuenta en la ficha. Se activa por defecto porque el historial es agregado
 * (ciudades y meses, nunca nombres) y es el argumento del proyecto: los libros
 * circulan. Quien lo apague verá su copia como una más, sin recorrido público.
 */
function migrateToV56(db: Db) {
  const columns = (db.pragma("table_info(users)") as { name: string }[]).map(
    (column) => column.name,
  );
  if (!columns.includes("show_journey")) {
    db.exec("ALTER TABLE users ADD COLUMN show_journey INTEGER NOT NULL DEFAULT 1");
  }
  db.pragma("user_version = 56");
}

/**
 * v57: la obra deja de ser una cadena y pasa a ser una entidad.
 *
 * Hasta aquí «la obra» era `books.work_key`: una cadena derivada del título o
 * de Open Library que se reescribía en caliente cuando el catálogo conocía la
 * obra. Servía para agrupar ediciones, pero no era un sitio donde poner un
 * identificador externo, ni un título propio, ni la razón por la que dos
 * ediciones están juntas, y no se podía fusionar ni separar a mano.
 *
 * La tabla `works` guarda esa identidad: `id` estable (no cambia nunca),
 * `key` (la antigua `work_key`, que sí puede mejorar) y la ficha canónica de
 * la obra, tomada de su edición más antigua. `books.work_id` apunta a ella.
 * `work_key` se conserva porque es la clave con la que se busca y se agrupa
 * hoy; la migración no pierde ni una fila y agrupa exactamente igual.
 */
function migrateToV57(db: Db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS works (
      id TEXT PRIMARY KEY,
      key TEXT NOT NULL UNIQUE,
      title TEXT NOT NULL,
      author TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
  `);

  const columns = (db.pragma("table_info(books)") as { name: string }[]).map(
    (column) => column.name,
  );
  if (!columns.includes("work_id")) {
    // `REFERENCES` sin `ON DELETE`: borrar una obra no puede arrastrar libros
    // por accidente; si algún día hace falta, se hace a mano y con auditoría.
    db.exec("ALTER TABLE books ADD COLUMN work_id TEXT REFERENCES works(id)");
    db.exec("CREATE INDEX IF NOT EXISTS books_work_id ON books(work_id)");
  }

  // Ficha canónica: la de la edición más antigua del grupo, que es la que el
  // catálogo público ya usaba como cara de la obra.
  db.exec(`
    INSERT OR IGNORE INTO works (id, key, title, author, created_at)
    SELECT 'wrk_' || work_key, work_key, title, author, created_at
      FROM (
        SELECT work_key, title, author, created_at,
               ROW_NUMBER() OVER (PARTITION BY work_key ORDER BY created_at ASC, id ASC) AS row_number
          FROM books
         WHERE work_key IS NOT NULL AND TRIM(work_key) <> ''
      )
     WHERE row_number = 1
  `);

  db.exec(`
    UPDATE books
       SET work_id = (SELECT w.id FROM works w WHERE w.key = books.work_key)
     WHERE work_id IS NULL
       AND work_key IS NOT NULL AND TRIM(work_key) <> ''
  `);

  db.pragma("user_version = 57");
}

/**
 * v58: las tareas pendientes dejan de ser una tabla por cosa.
 *
 * `mail_outbox` tenía ya el patrón completo —estado, intentos, próximo intento,
 * último error—, pero atado al correo: otras colas pendientes vivían en su
 * propia tabla con las mismas columnas copiadas. Eso dejaba tres sitios donde
 * mirar para saber qué no ha salido, y cada uno con su propia forma de
 * reintentar.
 *
 * `jobs` guarda cualquier trabajo diferido con ese mismo patrón. `kind` dice de
 * qué es y `target` es lo que se consulta por ahí (la dirección de correo, para
 * el tope anti-spam y para borrar lo pendiente al darse de baja); el contenido
 * va en `payload` como JSON, porque no hay dos tipos de tarea que necesiten las
 * mismas columnas y no conviene que el esquema crezca con cada uno.
 *
 * Los correos encolados se copian con su estado —entregado pasa a `done`,
 * fallido a `failed`— y `mail_outbox` desaparece: dos tablas con la misma cola
 * acabarían enviando dos veces.
 */
function migrateToV58(db: Db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS jobs (
      id TEXT PRIMARY KEY,
      kind TEXT NOT NULL,
      target TEXT,
      payload TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      attempts INTEGER NOT NULL DEFAULT 0,
      next_attempt_at TEXT NOT NULL,
      last_error TEXT,
      created_at TEXT NOT NULL,
      finished_at TEXT
    );
    CREATE INDEX IF NOT EXISTS jobs_ready ON jobs(kind, status, next_attempt_at);
    CREATE INDEX IF NOT EXISTS jobs_target ON jobs(kind, target, created_at);
  `);

  const tables = (
    db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[]
  ).map((row) => row.name);

  if (tables.includes("mail_outbox")) {
    // El identificador de la cola antigua era «mail_<uuid>»: se conserva el uuid
    // y se cambia el prefijo. Cualquier otra forma se queda tal cual detrás de
    // «job_», porque lo que no puede pasar es que dos filas colapsen en el mismo
    // identificador y `INSERT OR IGNORE` se coma una sin decirlo.
    db.exec(`
      INSERT OR IGNORE INTO jobs
        (id, kind, target, payload, status, attempts, next_attempt_at, last_error, created_at, finished_at)
      SELECT CASE WHEN substr(id, 1, 5) = 'mail_' THEN 'job_' || substr(id, 6)
                  ELSE 'job_' || id
             END,
             'mail', to_email,
             json_object('to', to_email, 'subject', subject, 'text', body),
             CASE status
               WHEN 'sent' THEN 'done'
               WHEN 'failed' THEN 'failed'
               ELSE 'pending'
             END,
             attempts, next_attempt_at, last_error, created_at, sent_at
        FROM mail_outbox
    `);
    db.exec("DROP TABLE mail_outbox");
  }

  db.pragma("user_version = 58");
}

/**
 * v59: archivar un intercambio es una decisión de cada parte.
 *
 * El historial de intercambios crece y los cerrados —cancelados o completados—
 * se quedan para siempre en la lista. Archivar no borra nada ni cambia el
 * estado: solo lo aparta de la vista de quien lo archiva. Por eso vive en una
 * tabla propia, con una fila por persona y solicitud, y no en dos columnas de
 * `requests`: la otra parte sigue viendo el intercambio como siempre.
 */
function migrateToV59(db: Db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS request_archives (
      request_id TEXT NOT NULL REFERENCES requests(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      archived_at TEXT NOT NULL,
      PRIMARY KEY (request_id, user_id)
    );
    CREATE INDEX IF NOT EXISTS request_archives_user ON request_archives(user_id, archived_at);
  `);

  db.pragma("user_version = 59");
}

/**
 * v60: ampliar el catálogo de distancias a Austria sin cambiar las ciudades
 * alemanas ya guardadas. Las ciudades austríacas llevan `(AT)` en el nombre.
 */
function migrateToV60(db: Db) {
  const upsertCity = db.prepare(
    "INSERT INTO cities (name, lat, lng) VALUES (?, ?, ?) ON CONFLICT(name) DO UPDATE SET lat = excluded.lat, lng = excluded.lng",
  );
  const insertDistance = db.prepare(
    "INSERT INTO city_distances (from_name, to_name, km) VALUES (?, ?, ?)",
  );
  db.transaction(() => {
    for (const city of CITIES) {
      upsertCity.run(city.name, city.lat, city.lng);
    }
    db.exec("DELETE FROM city_distances");
    for (const row of cityDistances()) {
      insertDistance.run(row.from, row.to, row.km);
    }
  })();

  db.pragma("user_version = 60");
}

/**
 * v61: fuera las columnas muertas del envío y la entrega presencial.
 *
 * La v55 dejó de usar el envío postal y la v57 la entrega con código, pero las
 * columnas se quedaron «para no borrar lo que se guardó»: ahí siguen las
 * direcciones postales históricas (cifradas desde la v44) y los códigos de
 * entrega (en claro). Ninguna consulta las lee, así que conservarlas es
 * retención sin finalidad. Se van; quien necesite ese historial lo tiene en las
 * copias de seguridad.
 */
function migrateToV61(db: Db) {
  const dead = [
    "handover_office_id",
    "handover_set_at",
    "handover_code",
    "handover_method",
    "ship_kind",
    "ship_number",
    "ship_station",
    "ship_street",
    "ship_postal_code",
    "ship_city",
    "ship_set_at",
  ];
  const present = new Set(
    (db.pragma("table_info(requests)") as { name: string }[]).map((column) => column.name),
  );
  // Los nombres son constantes de esta función, no entrada externa.
  for (const column of dead) {
    if (present.has(column)) db.exec(`ALTER TABLE requests DROP COLUMN ${column}`);
  }
  db.pragma("user_version = 61");
}

/**
 * v62: la fecha de aceptación y la respuesta de la otra parte en una incidencia.
 *
 * `accepted_at` permite medir los 60 días para abrir una incidencia desde la
 * aceptación real, no desde la solicitud. La respuesta se guarda en el mismo
 * informe para que moderación oiga a las dos partes sin crear otro sistema.
 */
function migrateToV62(db: Db) {
  const columns = (table: string) =>
    (db.pragma(`table_info(${table})`) as { name: string }[]).map((column) => column.name);

  const requestColumns = columns("requests");
  if (!requestColumns.includes("accepted_at")) {
    db.exec("ALTER TABLE requests ADD COLUMN accepted_at TEXT");
    // Las solicitudes ya aceptadas o completadas no tienen una fecha exacta:
    // `updated_at` es la mejor aproximación disponible.
    db.exec(`
      UPDATE requests
         SET accepted_at = updated_at
       WHERE accepted_at IS NULL AND status IN ('accepted', 'completed')
    `);
  }

  const reportColumns = columns("reports");
  if (!reportColumns.includes("response")) {
    db.exec("ALTER TABLE reports ADD COLUMN response TEXT NOT NULL DEFAULT ''");
  }
  if (!reportColumns.includes("response_by")) {
    db.exec("ALTER TABLE reports ADD COLUMN response_by TEXT");
  }
  if (!reportColumns.includes("response_at")) {
    db.exec("ALTER TABLE reports ADD COLUMN response_at TEXT");
  }
  db.exec(
    "CREATE INDEX IF NOT EXISTS reports_target ON reports(target_type, target_id, status)",
  );
  db.pragma("user_version = 62");
}

/**
 * Bases anteriores a v2 guardaban `neighborhood`; el resto del código usa
 * `city` desde la v7.
 */
function renameLegacyCityColumns(db: Db) {
  const columns = (table: string) =>
    (db.pragma(`table_info(${table})`) as { name: string }[]).map((column) => column.name);
  for (const table of ["users", "listings"]) {
    let names: string[];
    try {
      names = columns(table);
    } catch {
      continue;
    }
    if (names.length === 0) continue;
    if (names.includes("neighborhood") && !names.includes("city")) {
      db.exec(`ALTER TABLE ${table} RENAME COLUMN neighborhood TO city`);
    }
  }
}
/**
 * v63: el directorio de claves se compromete en una instantánea firmada.
 *
 * La transparencia del catálogo ya permitía detectar que el contenido público
 * se reescribió. Faltaba lo mismo para las claves: un servidor podía enseñar
 * una clave distinta a cada parte y nada lo delataba. La instantánea guarda la
 * raíz de Merkle del directorio (cuenta, ranura, huella y fecha) y su firma;
 * el contenido se guarda comprimido para poder dar una **prueba de inclusión**
 * a cada cuenta sin publicar el directorio entero.
 */
function migrateToV63(db: Db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS key_snapshots (
      id TEXT PRIMARY KEY,
      created_at TEXT NOT NULL,
      item_count INTEGER NOT NULL,
      merkle_root TEXT NOT NULL,
      previous_root TEXT,
      payload BLOB,
      signature TEXT,
      public_key TEXT,
      signer TEXT
    );

    CREATE INDEX IF NOT EXISTS key_snapshots_created ON key_snapshots(created_at);
  `);
  db.pragma("user_version = 63");
}

/**
 * v64: quita `(AT)` de las ciudades austríacas que no se confunden.
 *
 * La marca nació para separar homónimos, pero se aplicaba a todas: «Wien (AT)»
 * no aclara nada y ocupa el nombre que la persona escribió. Se conserva solo en
 * Baden y Linz, que también existen en Alemania. Los perfiles y los ejemplares
 * guardados con la marca se renombran aquí, y la clave de búsqueda —que lleva
 * la ciudad— se recalcula para no quedar desfasada.
 */
function migrateToV64(db: Db) {
  const AMBIGUOUS = new Set(["baden", "linz"]);
  const candidatos = new Set<string>();
  for (const [tabla, columna] of [
    ["cities", "name"],
    ["listings", "city"],
    ["users", "city"],
  ] as const) {
    const filas = db
      .prepare(`SELECT DISTINCT ${columna} AS valor FROM ${tabla} WHERE ${columna} LIKE '% (AT)'`)
      .all() as { valor: string }[];
    for (const fila of filas) candidatos.add(fila.valor);
  }
  const renames = [...candidatos]
    .map((viejo) => ({ viejo, nuevo: viejo.slice(0, -" (AT)".length) }))
    .filter(({ nuevo }) => !AMBIGUOUS.has(normalizeText(nuevo)));

  if (renames.length > 0) {
    db.transaction(() => {
      for (const { viejo, nuevo } of renames) {
        db.prepare("UPDATE cities SET name = ? WHERE name = ?").run(nuevo, viejo);
        db.prepare("UPDATE city_distances SET from_name = ? WHERE from_name = ?").run(nuevo, viejo);
        db.prepare("UPDATE city_distances SET to_name = ? WHERE to_name = ?").run(nuevo, viejo);
        db.prepare("UPDATE users SET city = ? WHERE city = ?").run(nuevo, viejo);
        const anuncios = db
          .prepare(
            `SELECT l.id, b.title, b.author FROM listings l
               JOIN books b ON b.id = l.book_id
              WHERE l.city = ?`,
          )
          .all(viejo) as { id: string; title: string; author: string }[];
        db.prepare("UPDATE listings SET city = ? WHERE city = ?").run(nuevo, viejo);
        const actualizar = db.prepare("UPDATE listings SET search_key = ? WHERE id = ?");
        for (const anuncio of anuncios) {
          actualizar.run(normalizeText(`${anuncio.title} ${anuncio.author} ${nuevo}`), anuncio.id);
        }
      }
    })();
  }
  db.pragma("user_version = 64");
}

/**
 * v65: se retiran los grupos de lectura.
 *
 * La funcionalidad no encajaba en el proyecto: un club era a la vez foro,
 * encuesta, préstamo rotatorio, control de asistencia y objeto de moderación, y
 * mantenía cinco subsistemas con sus propias reglas. Se elimina entera, y con
 * ella sus datos.
 *
 * La migración es deliberadamente destructiva: dejar las tablas sin uso sería
 * peor que borrarlas, porque seguirían guardando texto libre de personas que ya
 * no pueden verlo ni reclamarlo. Las copias cifradas anteriores a esta versión
 * son la única vuelta atrás, y por eso el despliegue hace una antes de migrar.
 *
 * Se borran primero las hijas para no depender del orden de `ON DELETE CASCADE`
 * y se elimina lo que apuntaba a un club y se quedaría sin destino: las
 * denuncias de ese tipo (no se podrían resolver ni mostrar), los avisos con su
 * enlace y los contadores de visitas. La tabla de esos contadores se va con
 * ellas, porque no la escribe nadie más.
 */
function migrateToV65(db: Db) {
  db.transaction(() => {
    db.prepare("DELETE FROM reports WHERE target_type IN ('club', 'club_post')").run();
    // Los avisos de club enlazan a `/clubes/…`, que ya no existe: se quedaban en
    // la campana como un enlace roto. Se distinguen por el enlace, no solo por
    // el tipo, porque algunos se guardaron con otro tipo y el mismo destino.
    db.prepare(
      "DELETE FROM notifications WHERE type = 'club' OR link LIKE '/clubes%'",
    ).run();

    // De la hoja a la raíz. `IF EXISTS` deja la migración re-ejecutable si una
    // instalación a medio camino se quedó sin alguna tabla.
    for (const tabla of [
      "club_post_likes",
      "club_posts",
      "club_poll_votes",
      "club_poll_options",
      "club_polls",
      "club_attendance",
      "club_loans",
      "club_members",
      "clubs",
    ]) {
      db.exec(`DROP TABLE IF EXISTS ${tabla}`);
    }

    // `product_events` nació para medir los clubes y no lo escribe nadie más:
    // sus dos únicos tipos eran `club_view` y `club_post_notice`. Una tabla que
    // guarda actividad con `user_id` y ya no recibe filas es solo una
    // obligación de borrado y una promesa en la política de privacidad; se va
    // entera, con la columna `club_id` dentro.
    db.exec("DROP TABLE IF EXISTS product_events");
  })();

  db.pragma("user_version = 65");
}

/**
 * Limpia las filas que se quedaron sin padre.
 *
 * Una copia de esta base no se podía restaurar en limpio porque dos filas —una
 * etiqueta y una entrada del muro— apuntaban a un ejemplar que ya no existía:
 * `foreign_key_check` las marcaba y con ellas fallaban `db:verify` y
 * `db:restore-drill`, que es justo la red que se comprueba antes de una
 * migración destructiva. La aplicación no borra ejemplares (retirar una copia
 * es `status = 'removed'`), así que no hay un borrado que arreglar: se limpia
 * lo que ya estaba roto y queda red para el día en que una restauración a
 * medias deje restos.
 *
 * Solo se tocan tablas derivadas: etiquetas, favoritos, «me gusta», sobres
 * cifrados, marcas de leído, elementos de lista, avisos de disponibilidad y el
 * muro. Se pueden recalcular o no significan nada sin su padre. El historial de
 * un intercambio (`requests`, `messages`, `reviews`, `reports`, `appeals`,
 * `admin_audit`) no se toca aunque una referencia esté rota: borrarlo
 * destruiría la memoria de otras personas para dejar una comprobación limpia.
 * Tampoco las tablas que apuntan a `users`, que nunca se borra: una cuenta
 * eliminada se anonimiza en su sitio.
 */
function migrateToV66(db: Db) {
  db.transaction(() => {
    // Etiquetas, favoritos y «me gusta»: derivados del ejemplar o del comentario.
    db.prepare("DELETE FROM listing_tags WHERE listing_id NOT IN (SELECT id FROM listings)").run();
    db.prepare("DELETE FROM favorites WHERE listing_id NOT IN (SELECT id FROM listings)").run();
    db.prepare(
      "DELETE FROM book_comment_likes WHERE comment_id NOT IN (SELECT id FROM book_comments)",
    ).run();

    // Sobres cifrados: sin el mensaje no hay nada que descifrar.
    db.prepare(
      "DELETE FROM message_envelopes WHERE message_id NOT IN (SELECT id FROM messages)",
    ).run();
    db.prepare(
      "DELETE FROM dm_message_envelopes WHERE message_id NOT IN (SELECT id FROM dm_messages)",
    ).run();

    // Marcas de leído y de archivo de un hilo o un intercambio que ya no está.
    db.prepare("DELETE FROM dm_reads WHERE thread_id NOT IN (SELECT id FROM dm_threads)").run();
    db.prepare("DELETE FROM request_reads WHERE request_id NOT IN (SELECT id FROM requests)").run();
    db.prepare(
      "DELETE FROM request_archives WHERE request_id NOT IN (SELECT id FROM requests)",
    ).run();

    // Listas, avisos y estados de lectura de un libro que ya no está.
    db.prepare(
      "DELETE FROM reading_list_items WHERE book_id NOT IN (SELECT id FROM books) OR list_id NOT IN (SELECT id FROM reading_lists)",
    ).run();
    db.prepare("DELETE FROM book_wants WHERE book_id NOT IN (SELECT id FROM books)").run();
    db.prepare("DELETE FROM reading_states WHERE book_id NOT IN (SELECT id FROM books)").run();

    // El muro: una entrada sin el ejemplar o el intercambio no se puede mostrar,
    // así que solo quedaba como enlace roto.
    db.prepare(
      "DELETE FROM events WHERE (listing_id IS NOT NULL AND listing_id NOT IN (SELECT id FROM listings)) OR (request_id IS NOT NULL AND request_id NOT IN (SELECT id FROM requests))",
    ).run();
  })();

  db.pragma("user_version = 66");
}

/**
 * v67: retirada de la cola de redes sociales.
 *
 * Las dos tablas de la cola social ya no se leen ni se escriben. Se eliminan
 * para no dejar datos huérfanos ni esquema que nadie mantiene.
 */
function migrateToV67(db: Db) {
  db.exec(`
    DROP TABLE IF EXISTS social_outbox;
    DROP TABLE IF EXISTS social_likes;
  `);
  db.pragma("user_version = 67");
}

/**
 * v68: muestras periódicas para el panel de estadísticas.
 *
 * El panel nativo necesita algo de histórico para dibujar tendencias, pero no
 * justifica Prometheus ni Grafana en una instancia única. El cron de
 * mantenimiento guarda una foto cada 15 minutos; el payload va en JSON porque
 * las métricas cambian con el tiempo y no merecen una columna por cada una.
 */
function migrateToV68(db: Db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS metrics_samples (
      id TEXT PRIMARY KEY,
      created_at TEXT NOT NULL,
      payload TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS metrics_samples_created
      ON metrics_samples(created_at);
  `);
  db.pragma("user_version = 68");
}

/**
 * v69: cierre persistente de la lista de primeros pasos.
 *
 * La tarjeta se descartaba solo en `localStorage`, así que volvía a aparecer al
 * entrar desde otro navegador. La marca vive ahora en la cuenta; el aviso local
 * se conserva como respaldo para quien ya la había cerrado antes de la v69.
 */
function migrateToV69(db: Db) {
  const columns = (db.pragma("table_info(users)") as { name: string }[]).map(
    (column) => column.name,
  );
  if (!columns.includes("onboarding_checklist_dismissed_at")) {
    db.exec("ALTER TABLE users ADD COLUMN onboarding_checklist_dismissed_at TEXT");
  }
  db.pragma("user_version = 69");
}

/**
 * v70: registro de dispositivos y sus claves de un solo uso.
 *
 * El protocolo v2 necesita una identidad **por dispositivo**, no por ranura de
 * plataforma: publicar desde otro navegador ya no sustituye la clave anterior.
 * La tabla guarda solo material público (identidad Curve25519, firma Ed25519);
 * las claves privadas no salen del dispositivo.
 *
 * `bundle_signature` y `signature` son firmas Ed25519 del propio dispositivo
 * sobre su paquete y sobre cada clave de un solo uso. libolm no las firma, así
 * que son lo único que impide que el servidor cambie la clave que entrega y se
 * quede en medio del establecimiento. Las claves de un solo uso se entregan de
 * una en una y se borran en la misma transacción, así que el servidor no puede
 * reutilizarlas.
 */
function migrateToV70(db: Db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS device_keys (
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      device_id TEXT NOT NULL,
      identity_key TEXT NOT NULL,
      signing_key TEXT NOT NULL,
      bundle_signature TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      revoked_at TEXT,
      PRIMARY KEY (user_id, device_id)
    );

    CREATE INDEX IF NOT EXISTS device_keys_user ON device_keys(user_id);

    CREATE TABLE IF NOT EXISTS device_one_time_keys (
      user_id TEXT NOT NULL,
      device_id TEXT NOT NULL,
      key_id TEXT NOT NULL,
      key TEXT NOT NULL,
      signature TEXT NOT NULL,
      created_at TEXT NOT NULL,
      PRIMARY KEY (user_id, device_id, key_id),
      FOREIGN KEY (user_id, device_id) REFERENCES device_keys(user_id, device_id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS device_one_time_keys_pending
      ON device_one_time_keys(user_id, device_id, created_at);
  `);

  // Una base que ya tenía la tabla de una versión de desarrollo anterior de
  // esta misma migración no gana la columna con `IF NOT EXISTS`: se añade aquí,
  // como en las demás, para que la escalera sea idempotente de verdad.
  const columnas = (db.pragma("table_info(device_keys)") as { name: string }[]).map(
    (columna) => columna.name,
  );
  if (columnas.length > 0 && !columnas.includes("bundle_signature")) {
    db.exec("ALTER TABLE device_keys ADD COLUMN bundle_signature TEXT NOT NULL DEFAULT ''");
  }
  db.pragma("user_version = 70");
}

/**
 * v71: los sobres del protocolo v2 caben en las tablas que ya hay.
 *
 * Un mensaje siempre fue «una fila por mensaje y un sobre por destinatario»; lo
 * que cambia con v2 es que el destinatario es un **dispositivo** y el cuerpo es
 * un mensaje de libolm, no un AES-GCM. Se añade `protocol` (1 = v1 por ranura,
 * 2 = v2 por dispositivo) y `type` (pre-clave o mensaje del ratchet) en vez de
 * duplicar tablas: así el hilo, los no leídos, los avisos, la exportación y la
 * purga siguen valiendo para los dos formatos sin tocar nada más.
 */
function migrateToV71(db: Db) {
  // Se comprueba antes de añadir: una base restaurada de una copia ya migrada, o
  // una instalación nueva que nace con el esquema completo, traen las columnas.
  const addColumn = (table: string, column: string, definition: string) => {
    const columns = db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[];
    if (columns.some((existing) => existing.name === column)) return;
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  };
  addColumn("message_envelopes", "protocol", "INTEGER NOT NULL DEFAULT 1");
  addColumn("message_envelopes", "type", "INTEGER");
  addColumn("dm_message_envelopes", "protocol", "INTEGER NOT NULL DEFAULT 1");
  addColumn("dm_message_envelopes", "type", "INTEGER");
  db.pragma("user_version = 71");
}

/**
 * v72: qué dispositivo firmó cada mensaje, aparte de la clave de v1.
 *
 * `key_id` guarda la **ranura de v1** y el AAD de v1 se calcula con ella: al
 * meter ahí el dispositivo de v2, un envío dual dejaba el sobre v1 ilegible para
 * cualquier cliente antiguo. Son dos datos distintos y van en dos columnas.
 */
function migrateToV72(db: Db) {
  const addColumn = (table: string, column: string, definition: string) => {
    const columns = db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[];
    if (columns.some((existing) => existing.name === column)) return;
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  };
  addColumn("messages", "sender_device_id", "TEXT");
  addColumn("dm_messages", "sender_device_id", "TEXT");
  db.pragma("user_version = 72");
}

/**
 * v73: registro **append-only** del directorio de claves.
 *
 * Antes, la lista firmada se reconstruía desde el estado actual: una rotación
 * cambiaba una hoja en su sitio y el árbol nuevo dejaba de ser una extensión del
 * anterior, así que no podía existir prueba de consistencia entre dos raíces.
 * Con un registro que solo crece, la raíz nueva contiene a la vieja y se puede
 * demostrar sin enseñar el árbol entero.
 *
 * Se rellena con lo que hay hoy (una entrada por ranura y por dispositivo) para
 * que la primera instantánea después de migrar no salga vacía.
 */
function migrateToV73(db: Db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS key_directory_log (
      seq INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id TEXT NOT NULL,
      slot TEXT NOT NULL,
      line TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS key_directory_log_slot
      ON key_directory_log(user_id, slot, seq);
  `);

  const empty = db.prepare("SELECT 1 AS hay FROM key_directory_log LIMIT 1").get() as
    | { hay: number }
    | undefined;
  if (empty) {
    db.pragma("user_version = 73");
    return;
  }

  const insert = db.prepare(
    "INSERT INTO key_directory_log (user_id, slot, line, created_at) VALUES (?, ?, ?, ?)",
  );
  db.transaction(() => {
    const slots = db
      .prepare("SELECT user_id, platform, key_id, updated_at FROM user_keys ORDER BY user_id, platform")
      .all() as { user_id: string; platform: string; key_id: string; updated_at: string }[];
    for (const row of slots) {
      insert.run(
        row.user_id,
        row.platform,
        slotDirectoryLine({
          userId: row.user_id,
          platform: row.platform,
          keyId: row.key_id,
          updatedAt: row.updated_at,
        }),
        row.updated_at,
      );
    }
    const devices = db
      .prepare(
        "SELECT user_id, device_id, identity_key, signing_key, updated_at, revoked_at FROM device_keys ORDER BY user_id, device_id",
      )
      .all() as {
      user_id: string;
      device_id: string;
      identity_key: string;
      signing_key: string;
      updated_at: string;
      revoked_at: string | null;
    }[];
    for (const row of devices) {
      insert.run(
        row.user_id,
        `device:${row.device_id}`,
        deviceDirectoryLine({
          userId: row.user_id,
          deviceId: row.device_id,
          identityKey: row.identity_key,
          signingKey: row.signing_key,
          updatedAt: row.updated_at,
          revokedAt: row.revoked_at,
        }),
        row.updated_at,
      );
    }
  })();
  db.pragma("user_version = 73");
}

/**
 * v74: la hoja del dispositivo incluye la clave de firma.
 *
 * v73 publicaba `cuenta|device:<id>|identidad|fecha|revocado`. La firma Ed25519
 * se quedaba fuera del compromiso: el servidor podía cambiar solo esa clave en
 * la lista de dispositivos, el cliente la fijaba en el primer prekey y los
 * envíos posteriores fallaban. La hoja pasa a llevar las dos claves juntas.
 *
 * Las bases que ya estaban en v73 conservan sus líneas de cinco campos (el
 * registro es append-only). Se añade una línea nueva con el formato actual para
 * cada dispositivo, de modo que la última línea —la que leen las pruebas— sea
 * la que ata las dos claves.
 */
function migrateToV74(db: Db) {
  const last = db.prepare(
    "SELECT line FROM key_directory_log WHERE user_id = ? AND slot = ? ORDER BY seq DESC LIMIT 1",
  );
  const insert = db.prepare(
    "INSERT INTO key_directory_log (user_id, slot, line, created_at) VALUES (?, ?, ?, ?)",
  );
  const devices = db
    .prepare(
      "SELECT user_id, device_id, identity_key, signing_key, updated_at, revoked_at FROM device_keys ORDER BY user_id, device_id",
    )
    .all() as {
    user_id: string;
    device_id: string;
    identity_key: string;
    signing_key: string;
    updated_at: string;
    revoked_at: string | null;
  }[];
  db.transaction(() => {
    for (const row of devices) {
      const slot = `device:${row.device_id}`;
      const line = deviceDirectoryLine({
        userId: row.user_id,
        deviceId: row.device_id,
        identityKey: row.identity_key,
        signingKey: row.signing_key,
        updatedAt: row.updated_at,
        revokedAt: row.revoked_at,
      });
      const previous = last.get(row.user_id, slot) as { line: string } | undefined;
      if (previous?.line === line) continue;
      insert.run(row.user_id, slot, line, row.updated_at);
    }
  })();
  db.pragma("user_version = 74");
}

/**
 * v75: tombstone de claves de un solo uso ya reclamadas.
 *
 * `claimOneTimeKey` borraba la fila al entregarla. Si el cliente perdía la
 * respuesta y reintentaba la publicación, la misma clave volvía a estar
 * disponible. Una clave de un solo uso no se puede reutilizar: se guarda el
 * identificador reclamado y las publicaciones posteriores lo ignoran.
 */
function migrateToV75(db: Db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS device_one_time_keys_used (
      user_id TEXT NOT NULL,
      device_id TEXT NOT NULL,
      key_id TEXT NOT NULL,
      claimed_at TEXT NOT NULL,
      PRIMARY KEY (user_id, device_id, key_id),
      FOREIGN KEY (user_id, device_id) REFERENCES device_keys(user_id, device_id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS device_one_time_keys_used_at
      ON device_one_time_keys_used(user_id, device_id, claimed_at);
  `);
  db.pragma("user_version = 75");
}

/**
 * v76: cambio de correo y códigos de recuperación del segundo factor.
 *
 * `pending_email` guarda la dirección nueva hasta que se abre el enlace que se
 * manda a esa misma dirección: así una sesión robada no puede cambiar el correo
 * (y con él la recuperación de la cuenta) sin acceso al buzón.
 *
 * Los códigos de recuperación se guardan **hasheados**: valen una vez y sirven
 * para entrar cuando se pierde la aplicación de autenticación. `used_at` marca
 * el que ya se gastó.
 */
function migrateToV76(db: Db) {
  const userColumns = (db.pragma("table_info(users)") as { name: string }[]).map(
    (column) => column.name,
  );
  if (!userColumns.includes("pending_email")) {
    db.exec("ALTER TABLE users ADD COLUMN pending_email TEXT");
  }
  db.exec(`
    CREATE TABLE IF NOT EXISTS totp_recovery_codes (
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      code_hash TEXT NOT NULL,
      created_at TEXT NOT NULL,
      used_at TEXT,
      PRIMARY KEY (user_id, code_hash)
    );
    CREATE INDEX IF NOT EXISTS totp_recovery_codes_user
      ON totp_recovery_codes(user_id, used_at);
  `);
  db.pragma("user_version = 76");
}

/**
 * v77: propiedad de la obra e índices por ciudad.
 *
 * La ficha (`books`) y la portada se comparten entre todas las copias, así que
 * no puede editarlas cualquiera que publique un ejemplar con el mismo ISBN:
 * `created_by` fija quién dio de alta la obra. Las bases antiguas se rellenan
 * con quien publicó la primera copia, que es la regla que se aplicaba hasta
 * ahora. Se añaden además índices para los filtros frecuentes por ciudad.
 */
function migrateToV77(db: Db) {
  const columns = (db.pragma("table_info(books)") as { name: string }[]).map((column) => column.name);
  if (!columns.includes("created_by")) {
    db.exec("ALTER TABLE books ADD COLUMN created_by TEXT REFERENCES users(id)");
  }
  db.exec(`
    UPDATE books
       SET created_by = (
         SELECT owner_id FROM listings
          WHERE listings.book_id = books.id
          ORDER BY listings.created_at ASC, listings.rowid ASC
          LIMIT 1
       )
     WHERE created_by IS NULL
       AND EXISTS (SELECT 1 FROM listings WHERE listings.book_id = books.id);
    CREATE INDEX IF NOT EXISTS users_city ON users(city);
    CREATE INDEX IF NOT EXISTS listings_city_status ON listings(city, status);
  `);
  db.pragma("user_version = 77");
}

/**
 * v78: idempotencia de mensajes.
 *
 * El cliente puede mandar un `clientMessageId`; si el envío se reintenta tras
 * un timeout, el servidor devuelve el mensaje ya guardado en vez de duplicarlo.
 * El índice es parcial para no afectar a los clientes antiguos, que no lo envían.
 */
function migrateToV78(db: Db) {
  for (const table of ["messages", "dm_messages"]) {
    const columns = (db.pragma(`table_info(${table})`) as { name: string }[]).map(
      (column) => column.name,
    );
    if (!columns.includes("client_message_id")) {
      db.exec(`ALTER TABLE ${table} ADD COLUMN client_message_id TEXT`);
    }
  }
  db.exec(`
    CREATE UNIQUE INDEX IF NOT EXISTS messages_sender_client_id
      ON messages(sender_id, client_message_id)
      WHERE client_message_id IS NOT NULL;
    CREATE UNIQUE INDEX IF NOT EXISTS dm_messages_sender_client_id
      ON dm_messages(sender_id, client_message_id)
      WHERE client_message_id IS NOT NULL;
  `);
  db.pragma("user_version = 78");
}

/**
 * v79: idempotencia acotada a la conversación.
 *
 * Un `client_message_id` debe ser único por remitente **dentro de un hilo**: dos
 * conversaciones pueden reutilizar el mismo id sin devolver el mensaje ajeno.
 */
function migrateToV79(db: Db) {
  db.exec(`
    DROP INDEX IF EXISTS messages_sender_client_id;
    DROP INDEX IF EXISTS dm_messages_sender_client_id;
    CREATE UNIQUE INDEX IF NOT EXISTS messages_request_sender_client_id
      ON messages(request_id, sender_id, client_message_id)
      WHERE client_message_id IS NOT NULL;
    CREATE UNIQUE INDEX IF NOT EXISTS dm_messages_thread_sender_client_id
      ON dm_messages(thread_id, sender_id, client_message_id)
      WHERE client_message_id IS NOT NULL;
  `);
  db.pragma("user_version = 79");
}

function migrateToV80(db: Db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS book_identifiers (
      id TEXT PRIMARY KEY,
      book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
      scheme TEXT NOT NULL,
      value TEXT NOT NULL,
      url TEXT,
      source TEXT,
      created_at TEXT NOT NULL,
      UNIQUE (scheme, value)
    );
    CREATE INDEX IF NOT EXISTS book_identifiers_book ON book_identifiers(book_id);

    CREATE TABLE IF NOT EXISTS entities (
      id TEXT PRIMARY KEY,
      kind TEXT NOT NULL,
      preferred_name TEXT NOT NULL,
      sort_name TEXT,
      wikidata_id TEXT,
      gnd_id TEXT,
      orcid TEXT,
      isni TEXT,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS entities_name ON entities(sort_name, preferred_name);

    CREATE TABLE IF NOT EXISTS book_contributors (
      book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
      entity_id TEXT NOT NULL REFERENCES entities(id) ON DELETE CASCADE,
      role TEXT NOT NULL,
      position INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (book_id, entity_id, role)
    );
    CREATE INDEX IF NOT EXISTS book_contributors_book ON book_contributors(book_id, position);

    CREATE TABLE IF NOT EXISTS saved_searches (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      query_json TEXT NOT NULL,
      last_run_at TEXT,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS saved_searches_user ON saved_searches(user_id, created_at DESC);

    CREATE TABLE IF NOT EXISTS metadata_reports (
      id TEXT PRIMARY KEY,
      book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
      reporter_id TEXT REFERENCES users(id) ON DELETE SET NULL,
      reason TEXT NOT NULL,
      details TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'open',
      created_at TEXT NOT NULL,
      resolved_at TEXT,
      resolved_by TEXT REFERENCES users(id) ON DELETE SET NULL
    );
    CREATE INDEX IF NOT EXISTS metadata_reports_status ON metadata_reports(status, created_at DESC);

    CREATE TABLE IF NOT EXISTS newsletter_subscriptions (
      id TEXT PRIMARY KEY,
      user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
      email TEXT NOT NULL UNIQUE,
      status TEXT NOT NULL DEFAULT 'pending',
      token_hash TEXT NOT NULL,
      token_expires_at TEXT NOT NULL,
      unsubscribe_token_hash TEXT,
      created_at TEXT NOT NULL,
      confirmed_at TEXT,
      unsubscribed_at TEXT
    );
    CREATE INDEX IF NOT EXISTS newsletter_subscriptions_status ON newsletter_subscriptions(status, created_at DESC);
  `);
  db.pragma("user_version = 80");
}

function migrateToV81(db: Db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS search_misses (
      day TEXT NOT NULL,
      query_key TEXT NOT NULL,
      query_text TEXT NOT NULL,
      hits INTEGER NOT NULL DEFAULT 0,
      first_seen_at TEXT NOT NULL,
      last_seen_at TEXT NOT NULL,
      PRIMARY KEY (day, query_key)
    );
    CREATE INDEX IF NOT EXISTS search_misses_day ON search_misses(day);
  `);
  db.pragma("user_version = 81");
}

function migrateToV82(db: Db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS book_identifiers_v82 (
      id TEXT PRIMARY KEY,
      book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
      scheme TEXT NOT NULL,
      value TEXT NOT NULL,
      url TEXT,
      source TEXT,
      created_at TEXT NOT NULL,
      UNIQUE (book_id, scheme, value)
    );
    INSERT OR IGNORE INTO book_identifiers_v82
      (id, book_id, scheme, value, url, source, created_at)
      SELECT id, book_id, scheme, value, url, source, created_at FROM book_identifiers;
    DROP TABLE book_identifiers;
    ALTER TABLE book_identifiers_v82 RENAME TO book_identifiers;
    CREATE INDEX IF NOT EXISTS book_identifiers_book ON book_identifiers(book_id);
  `);
  db.pragma("user_version = 82");
}

function migrateToV83(db: Db) {
  const columns = db.pragma("table_info(saved_searches)") as { name: string }[];
  if (!columns.some((column) => column.name === "last_run_listing_id")) {
    db.exec("ALTER TABLE saved_searches ADD COLUMN last_run_listing_id TEXT");
  }
  // Facetas y filtros: columnas de baja cardinalidad que se agrupan a menudo.
  db.exec(`
    CREATE INDEX IF NOT EXISTS books_category ON books(category);
    CREATE INDEX IF NOT EXISTS books_language ON books(language);
    CREATE INDEX IF NOT EXISTS listings_condition_status ON listings(condition, status);
  `);
  db.pragma("user_version = 83");
}

function migrateToV84(db: Db) {
  // Antes de imponer la unicidad, se conserva el aviso más antiguo de cada
  // pareja (persona, ejemplar). Así una base con duplicados históricos puede
  // subir sin bloquearse.
  db.exec(`
    DELETE FROM notifications
     WHERE type = 'want'
       AND listing_id IS NOT NULL
       AND rowid NOT IN (
         SELECT MIN(rowid)
           FROM notifications
          WHERE type = 'want' AND listing_id IS NOT NULL
          GROUP BY user_id, listing_id
       );
    CREATE UNIQUE INDEX IF NOT EXISTS notifications_want_listing
      ON notifications(user_id, listing_id)
      WHERE type = 'want' AND listing_id IS NOT NULL;
  `);
  db.pragma("user_version = 84");
}

function migrateToV85(db: Db) {
  // Índices para consultas calientes y para el borrado/exportación de cuenta.
  // Todos son idempotentes y cubren filtros que hoy recorrían la tabla entera.
  db.exec(`
    CREATE INDEX IF NOT EXISTS events_actor_created
      ON events(actor_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS requests_updated
      ON requests(updated_at DESC);
    CREATE INDEX IF NOT EXISTS notifications_user_created
      ON notifications(user_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS reviews_author
      ON reviews(author_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS blocks_blocked
      ON blocks(blocked_id);
    CREATE INDEX IF NOT EXISTS dm_reads_user
      ON dm_reads(user_id);
    CREATE INDEX IF NOT EXISTS book_comment_likes_user
      ON book_comment_likes(user_id);
    CREATE INDEX IF NOT EXISTS newsletter_token_hash
      ON newsletter_subscriptions(token_hash);
    CREATE INDEX IF NOT EXISTS newsletter_unsubscribe_token_hash
      ON newsletter_subscriptions(unsubscribe_token_hash);
    CREATE INDEX IF NOT EXISTS books_created
      ON books(created_at DESC);
    CREATE INDEX IF NOT EXISTS listings_owner_book
      ON listings(owner_id, book_id);
    CREATE INDEX IF NOT EXISTS follows_follower_created
      ON follows(follower_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS book_comments_status_root
      ON book_comments(status, parent_id, created_at DESC);
  `);
  db.pragma("user_version = 85");
}

export function migrate(db: Db) {
  db.pragma("journal_mode = WAL");
  db.pragma("busy_timeout = 5000");
  // Las páginas se leen mapeadas en memoria en vez de copiarse en cada consulta.
  // 256 MB cubren de sobra una base de este tamaño; el valor es una propiedad
  // de la conexión y no cambia el fichero.
  db.pragma("mmap_size = 268435456");
  db.pragma("foreign_keys = ON");
  // SQLite no borra el contenido de una fila eliminada: la marca como libre y
  // la deja en el fichero. Con `secure_delete` los bytes se sobrescriben con
  // ceros, así que un borrado de cuenta o de mensaje no deja rastro en las
  // páginas libres (ni en una copia del .db). Cuesta algo de escritura y esta
  // base es pequeña.
  db.pragma("secure_delete = ON");

  const version = userVersion(db);
  // Una base más nueva que el código no se toca: es lo que ocurre tras un
  // rollback de imagen y seguir leyendo produciría errores de columnas. Fallar
  // aquí obliga a restaurar el backup o a volver a la imagen que corresponde.
  if (version > SCHEMA_VERSION) {
    throw new Error(
      `La base de datos está en la versión ${version}, más nueva que la que entiende este código (${SCHEMA_VERSION}). ` +
        "Restaura una copia anterior o vuelve a desplegar la imagen que migró la base.",
    );
  }
  if (version === SCHEMA_VERSION) {
    // Una base que ya está en la versión actual puede tener filas restauradas o
    // escritas sin `search_key` (intervención manual, backup, corte a mitad del
    // backfill). Se repara de forma barata sin repetir la escalera.
    const missing = db
      .prepare("SELECT 1 FROM listings WHERE search_key = '' LIMIT 1")
      .get();
    if (missing) backfillSearchKeys(db);
    return;
  }

  renameLegacyCityColumns(db);

  if (userVersion(db) < 2) {
    const legacy = hasLegacyTables(db);

  // Recrear tablas requiere desactivar claves foráneas fuera de la transacción.
  db.pragma("foreign_keys = OFF");
  try {
    db.transaction(() => {
      if (legacy) {
        db.exec(LEGACY_UPGRADE);
      } else {
        db.exec(SCHEMA_V2);
      }
      db.exec(`
        CREATE TABLE IF NOT EXISTS reports (
          id TEXT PRIMARY KEY,
          reporter_id TEXT NOT NULL REFERENCES users(id),
          target_type TEXT NOT NULL,
          target_id TEXT NOT NULL,
          reason TEXT NOT NULL,
          details TEXT NOT NULL DEFAULT '',
          status TEXT NOT NULL DEFAULT 'open',
          created_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS blocks (
          blocker_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          blocked_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          created_at TEXT NOT NULL,
          PRIMARY KEY (blocker_id, blocked_id)
        );
        CREATE TABLE IF NOT EXISTS auth_attempts (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          attempt_key TEXT NOT NULL,
          created_at TEXT NOT NULL
        );
      `);
      if (legacy) {
        // La columna solo falta en bases antiguas.
        const hasSeenColumn = (db.pragma("table_info(users)") as { name: string }[]).some(
          (column) => column.name === "notifications_seen_at",
        );
        if (!hasSeenColumn) {
          db.exec("ALTER TABLE users ADD COLUMN notifications_seen_at TEXT");
        }
      }
      db.exec(INDEXES);
      db.pragma("user_version = 2");
    })();
  } finally {
    db.pragma("foreign_keys = ON");
  }
  }

  if (userVersion(db) < 3) db.transaction(() => migrateToV3(db))();
  if (userVersion(db) < 4) db.transaction(() => migrateToV4(db))();
  if (userVersion(db) < 5) db.transaction(() => migrateToV5(db))();
  if (userVersion(db) < 6) db.transaction(() => migrateToV6(db))();
  if (userVersion(db) < 7) db.transaction(() => migrateToV7(db))();
  if (userVersion(db) < 8) db.transaction(() => migrateToV8(db))();
  if (userVersion(db) < 9) db.transaction(() => migrateToV9(db))();
  if (userVersion(db) < 10) db.transaction(() => migrateToV10(db))();
  if (userVersion(db) < 11) db.transaction(() => migrateToV11(db))();
  if (userVersion(db) < 12) db.transaction(() => migrateToV12(db))();
  if (userVersion(db) < 13) db.transaction(() => migrateToV13(db))();
  if (userVersion(db) < 14) db.transaction(() => migrateToV14(db))();
  if (userVersion(db) < 15) db.transaction(() => migrateToV15(db))();
  if (userVersion(db) < 16) db.transaction(() => migrateToV16(db))();
  if (userVersion(db) < 17) db.transaction(() => migrateToV17(db))();
  if (userVersion(db) < 18) db.transaction(() => migrateToV18(db))();
  if (userVersion(db) < 19) db.transaction(() => migrateToV19(db))();
  if (userVersion(db) < 20) db.transaction(() => migrateToV20(db))();
  if (userVersion(db) < 21) db.transaction(() => migrateToV21(db))();
  if (userVersion(db) < 22) db.transaction(() => migrateToV22(db))();
  if (userVersion(db) < 23) db.transaction(() => migrateToV23(db))();
  if (userVersion(db) < 24) db.transaction(() => migrateToV24(db))();
  if (userVersion(db) < 25) db.transaction(() => migrateToV25(db))();
  if (userVersion(db) < 26) db.transaction(() => migrateToV26(db))();
  if (userVersion(db) < 27) db.transaction(() => migrateToV27(db))();
  if (userVersion(db) < 28) db.transaction(() => migrateToV28(db))();
  if (userVersion(db) < 29) db.transaction(() => migrateToV29(db))();
  if (userVersion(db) < 30) db.transaction(() => migrateToV30(db))();
  if (userVersion(db) < 31) db.transaction(() => migrateToV31(db))();
  if (userVersion(db) < 32) db.transaction(() => migrateToV32(db))();
  if (userVersion(db) < 33) db.transaction(() => migrateToV33(db))();
  if (userVersion(db) < 34) db.transaction(() => migrateToV34(db))();
  if (userVersion(db) < 35) db.transaction(() => migrateToV35(db))();
  if (userVersion(db) < 36) db.transaction(() => migrateToV36(db))();
  if (userVersion(db) < 37) db.transaction(() => migrateToV37(db))();
  if (userVersion(db) < 38) db.transaction(() => migrateToV38(db))();
  if (userVersion(db) < 39) db.transaction(() => migrateToV39(db))();
  if (userVersion(db) < 40) db.transaction(() => migrateToV40(db))();
  if (userVersion(db) < 41) db.transaction(() => migrateToV41(db))();
  if (userVersion(db) < 42) db.transaction(() => migrateToV42(db))();
  if (userVersion(db) < 43) db.transaction(() => migrateToV43(db))();
  if (userVersion(db) < 44) db.transaction(() => migrateToV44(db))();
  if (userVersion(db) < 45) db.transaction(() => migrateToV45(db))();
  if (userVersion(db) < 46) db.transaction(() => migrateToV46(db))();
  if (userVersion(db) < 47) db.transaction(() => migrateToV47(db))();
  if (userVersion(db) < 48) db.transaction(() => migrateToV48(db))();
  if (userVersion(db) < 49) db.transaction(() => migrateToV49(db))();
  if (userVersion(db) < 50) db.transaction(() => migrateToV50(db))();
  if (userVersion(db) < 51) db.transaction(() => migrateToV51(db))();
  if (userVersion(db) < 52) db.transaction(() => migrateToV52(db))();
  if (userVersion(db) < 53) db.transaction(() => migrateToV53(db))();
  if (userVersion(db) < 54) db.transaction(() => migrateToV54(db))();
  if (userVersion(db) < 55) db.transaction(() => migrateToV55(db))();
  if (userVersion(db) < 56) db.transaction(() => migrateToV56(db))();
  if (userVersion(db) < 57) db.transaction(() => migrateToV57(db))();
  if (userVersion(db) < 58) db.transaction(() => migrateToV58(db))();
  if (userVersion(db) < 59) db.transaction(() => migrateToV59(db))();
  if (userVersion(db) < 60) db.transaction(() => migrateToV60(db))();
  if (userVersion(db) < 61) db.transaction(() => migrateToV61(db))();
  if (userVersion(db) < 62) db.transaction(() => migrateToV62(db))();
  if (userVersion(db) < 63) db.transaction(() => migrateToV63(db))();
  if (userVersion(db) < 64) db.transaction(() => migrateToV64(db))();
  if (userVersion(db) < 65) db.transaction(() => migrateToV65(db))();
  if (userVersion(db) < 66) db.transaction(() => migrateToV66(db))();
  if (userVersion(db) < 67) db.transaction(() => migrateToV67(db))();
  if (userVersion(db) < 68) db.transaction(() => migrateToV68(db))();
  if (userVersion(db) < 69) db.transaction(() => migrateToV69(db))();
  if (userVersion(db) < 70) db.transaction(() => migrateToV70(db))();
  if (userVersion(db) < 71) db.transaction(() => migrateToV71(db))();
  if (userVersion(db) < 72) db.transaction(() => migrateToV72(db))();
  if (userVersion(db) < 73) db.transaction(() => migrateToV73(db))();
  if (userVersion(db) < 74) db.transaction(() => migrateToV74(db))();
  if (userVersion(db) < 75) db.transaction(() => migrateToV75(db))();
  if (userVersion(db) < 76) db.transaction(() => migrateToV76(db))();
  if (userVersion(db) < 77) db.transaction(() => migrateToV77(db))();
  if (userVersion(db) < 78) db.transaction(() => migrateToV78(db))();
  if (userVersion(db) < 79) db.transaction(() => migrateToV79(db))();
  if (userVersion(db) < 80) db.transaction(() => migrateToV80(db))();
  if (userVersion(db) < 81) db.transaction(() => migrateToV81(db))();
  if (userVersion(db) < 82) db.transaction(() => migrateToV82(db))();
  if (userVersion(db) < 83) db.transaction(() => migrateToV83(db))();
  if (userVersion(db) < 84) db.transaction(() => migrateToV84(db))();
  if (userVersion(db) < 85) db.transaction(() => migrateToV85(db))();
  if (userVersion(db) < 86) db.transaction(() => migrateToV86(db))();

  backfillSearchKeys(db);
}


/**
 * v86: checkpoint monotónico del estado v2 por dispositivo.
 *
 * El servidor guarda el mayor `stateGeneration` publicado. El cliente compara
 * ese valor al cargar; un estado local anterior no se acepta silenciosamente.
 * No sustituye a una raíz externa de confianza, pero detecta restauraciones
 * locales frente al servidor.
 */
function migrateToV86(db: Db) {
  const columnas = (db.pragma("table_info(device_keys)") as { name: string }[]).map(
    (columna) => columna.name,
  );
  if (columnas.length > 0 && !columnas.includes("state_generation")) {
    db.exec(
      "ALTER TABLE device_keys ADD COLUMN state_generation INTEGER NOT NULL DEFAULT 0",
    );
  }
  db.pragma("user_version = 86");
}
