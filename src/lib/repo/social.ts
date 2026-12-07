import { getDb } from "../db";
import { ApiError } from "../errors";
import type { ActivityView, ConversationView, ReaderView } from "../domain";
import { blockPair, isBlocked, nowIso, userCity } from "./shared";
import { getUserById } from "./users";
import { notify } from "./notifications";
import {
  COMMENT_FILTER,
  COMMENT_SELECT,
  toConversationView,
  type CommentRow,
  type CommentViewer,
} from "./comments";

export function blockUser(blockerId: string, blockedId: string): void {
  if (blockerId === blockedId) throw new ApiError(409, "No puedes bloquearte a ti mismo.");
  if (!getUserById(blockedId)) throw new ApiError(404, "La persona no existe.");
  const db = getDb();
  db.transaction(() => {
    db.prepare(
      "INSERT OR IGNORE INTO blocks (blocker_id, blocked_id, created_at) VALUES (?, ?, ?)",
    ).run(blockerId, blockedId, nowIso());
    // Un bloqueo también rompe el seguimiento en los dos sentidos.
    db.prepare(
      "DELETE FROM follows WHERE (follower_id = ? AND followed_id = ?) OR (follower_id = ? AND followed_id = ?)",
    ).run(blockerId, blockedId, blockedId, blockerId);
  })();
}

export function unblockUser(blockerId: string, blockedId: string): void {
  getDb().prepare("DELETE FROM blocks WHERE blocker_id = ? AND blocked_id = ?").run(blockerId, blockedId);
}

/* ------------------------------ seguimiento ------------------------------- */

/** Contadores de seguimiento (solo cuentas activas). */
function followCounts(userId: string): { followers: number; following: number } {
  const db = getDb();
  const followers = (
    db
      .prepare(
        `SELECT COUNT(*) AS value FROM follows f
         JOIN users u ON u.id = f.follower_id
         WHERE f.followed_id = ? AND u.is_suspended = 0`,
      )
      .get(userId) as { value: number }
  ).value;
  const following = (
    db
      .prepare(
        `SELECT COUNT(*) AS value FROM follows f
         JOIN users u ON u.id = f.followed_id
         WHERE f.follower_id = ? AND u.is_suspended = 0`,
      )
      .get(userId) as { value: number }
  ).value;
  return { followers, following };
}

export function getFollowState(
  userId: string,
  viewerId: string | null,
): { followers: number; following: number; isFollowing: boolean } {
  const counts = followCounts(userId);
  if (!viewerId || viewerId === userId) return { ...counts, isFollowing: false };
  const row = getDb()
    .prepare("SELECT 1 FROM follows WHERE follower_id = ? AND followed_id = ?")
    .get(viewerId, userId);
  return { ...counts, isFollowing: Boolean(row) };
}

export function setFollow(
  followerId: string,
  followedId: string,
  follow: boolean,
): { following: boolean; followers: number } {
  if (followerId === followedId) {
    throw new ApiError(409, "No puedes seguirte a ti mismo.");
  }
  const target = getUserById(followedId);
  if (!target || target.isSuspended) throw new ApiError(404, "La persona no existe.");
  if (isBlocked(followerId, followedId) || isBlocked(followedId, followerId)) {
    throw new ApiError(409, "No puedes seguir a esa persona.");
  }

  const db = getDb();
  let created = false;
  db.transaction(() => {
    if (follow) {
      const result = db
        .prepare(
          "INSERT OR IGNORE INTO follows (follower_id, followed_id, created_at) VALUES (?, ?, ?)",
        )
        .run(followerId, followedId, nowIso());
      created = result.changes > 0;
      if (created) {
        // Alternar seguir/dejar de seguir no puede convertirse en una máquina
        // de avisos: como mucho uno por persona y día.
        const recent = db
          .prepare(
            `SELECT 1 FROM notifications
              WHERE user_id = ? AND type = 'follow' AND link = ?
                AND created_at > strftime('%Y-%m-%dT%H:%M:%fZ','now','-1 day')
              LIMIT 1`,
          )
          .get(followedId, `/u/${followerId}`);
        if (!recent) {
          const author = getUserById(followerId);
          notify({
            userId: followedId,
            type: "follow",
            title: `${author?.signAs === "community" ? "Comunidad" : (author?.name ?? "Alguien")} empezó a seguirte`,
            body: "Verás sus novedades en la pestaña «Siguiendo» de la comunidad.",
            link: `/u/${followerId}`,
            private: true,
          });
        }
      }
    } else {
      db.prepare("DELETE FROM follows WHERE follower_id = ? AND followed_id = ?").run(
        followerId,
        followedId,
      );
    }
  })();

  const { followers } = followCounts(followedId);
  return { following: follow, followers };
}

type ReaderRow = {
  id: string;
  name: string;
  city: string;
  bio: string;
  city_precision: string;
  profile_visibility: string;
  published: number;
  followers: number;
  is_following: number;
};

/** Directorio de lectores activos de la región, con búsqueda y filtro de ciudad. */
export function listReaders(options: {
  viewerId: string | null;
  city?: string | null;
  q?: string;
  sort?: "followers" | "near" | "active";
  page?: number;
  pageSize?: number;
}): { readers: ReaderView[]; total: number; hasMore: boolean } {
  const db = getDb();
  const pageSize = Math.min(Math.max(options.pageSize ?? 12, 1), 48);
  const page = Math.max(1, options.page ?? 1);
  const viewerId = options.viewerId ?? "";
  const city = options.city ?? null;
  const like = `%${(options.q ?? "").trim().replace(/[%_]/g, "")}%`;
  const viewerCity = options.viewerId ? (userCity(options.viewerId) ?? "") : "";
  const sort = options.sort ?? "followers";

  const where = `
    u.is_suspended = 0
    AND u.email NOT LIKE 'deleted-%'
    AND u.id <> @viewerId
    -- «Solo yo» significa solo yo: ese perfil no aparece en el directorio.
    AND u.profile_visibility <> 'private'
    AND (
      EXISTS (SELECT 1 FROM listings l WHERE l.owner_id = u.id AND l.status <> 'removed')
      OR EXISTS (SELECT 1 FROM book_comments c WHERE c.author_id = u.id AND c.status = 'visible')
    )
    AND (@city IS NULL OR (u.city = @city AND u.city_precision <> 'hidden'))
    AND (@like = '%%' OR unaccent(u.name) LIKE unaccent(@like))
    AND NOT EXISTS (
      SELECT 1 FROM blocks bl
      WHERE (bl.blocker_id = @viewerId AND bl.blocked_id = u.id)
         OR (bl.blocker_id = u.id AND bl.blocked_id = @viewerId)
    )
  `;

  // Los libros de quien mira son los mismos para todas las filas: se calculan
  // una vez y la subconsulta solo compara contra esa lista, en vez de repetir
  // el auto-join de ejemplares por cada lector.
  const viewerBooks = JSON.stringify(
    options.viewerId
      ? (
          db
            .prepare(
              "SELECT DISTINCT book_id FROM listings WHERE owner_id = ? AND status <> 'removed'",
            )
            .all(options.viewerId) as { book_id: string }[]
        ).map((row) => row.book_id)
      : [],
  );
  const params = { viewerId, city, like, viewerCity, viewerBooks };
  const total = (
    db
      .prepare(`SELECT COUNT(*) AS value FROM users u WHERE ${where}`)
      .get(params) as { value: number }
  ).value;

  const withDistance = sort === "near" && Boolean(viewerCity);
  const distanceJoin = withDistance
    ? "LEFT JOIN city_distances rd ON rd.from_name = @viewerCity AND rd.to_name = u.city AND u.city_precision <> 'hidden'"
    : "";
  const distanceExpr = withDistance ? "rd.km" : "NULL";

  const rows = db
    .prepare(
      `SELECT u.id, u.name, u.city, u.bio, u.city_precision, u.profile_visibility,
              (SELECT COUNT(*) FROM listings l
                WHERE l.owner_id = u.id AND l.status = 'available') AS published,
              (SELECT COUNT(*) FROM follows f WHERE f.followed_id = u.id) AS followers,
              CASE WHEN EXISTS (
                SELECT 1 FROM follows f2
                 WHERE f2.follower_id = @viewerId AND f2.followed_id = u.id
              ) THEN 1 ELSE 0 END AS is_following,
              CASE WHEN EXISTS (
                SELECT 1 FROM follows f3
                 WHERE f3.follower_id = u.id AND f3.followed_id = @viewerId
              ) THEN 1 ELSE 0 END AS is_followed_by,
              ${distanceExpr} AS distance_km,
              (SELECT COUNT(DISTINCT theirs.book_id)
                 FROM listings theirs
                WHERE theirs.owner_id = u.id AND theirs.status <> 'removed'
                  AND theirs.book_id IN (SELECT value FROM json_each(@viewerBooks))) AS shared_books,
              (SELECT MAX(x) FROM (
                 SELECT MAX(l2.created_at) AS x FROM listings l2
                  WHERE l2.owner_id = u.id AND l2.status <> 'removed'
                 UNION ALL
                 SELECT MAX(c2.created_at) FROM book_comments c2
                  WHERE c2.author_id = u.id AND c2.status = 'visible'
              )) AS last_active
       FROM users u
       ${distanceJoin}
       WHERE ${where}
       ORDER BY ${
         withDistance
           ? "CASE WHEN rd.km IS NULL THEN 1 ELSE 0 END, rd.km ASC, followers DESC"
           : sort === "active"
             ? "last_active DESC, followers DESC"
             : "followers DESC, published DESC, u.name COLLATE NOCASE ASC"
       }
       LIMIT @limit OFFSET @offset`,
    )
    .all({ ...params, limit: pageSize, offset: (page - 1) * pageSize }) as {
    id: string;
    name: string;
    city: string;
    city_precision: string;
    bio: string;
    published: number;
    followers: number;
    is_following: number;
    is_followed_by: number;
    distance_km: number | null;
    shared_books: number;
    last_active: string | null;
    profile_visibility: string;
  }[];

  return {
    readers: rows.map((row) => {
      const restricted = row.profile_visibility === "followers" && !row.is_following;
      return {
      user: {
        id: row.id,
        name: row.name,
        // Quien prefiere no enseñar su ciudad tampoco aparece con ella aquí,
        // y un perfil reservado no la revela a quien no lo sigue.
        city: restricted || row.city_precision === "hidden" ? "" : row.city,
        bio: restricted ? "" : row.bio,
      },
      published: row.published,
      followers: row.followers,
      isFollowing: Boolean(row.is_following),
      isMe: false,
      // Si la persona oculta su ciudad, la distancia también se oculta.
      distanceKm: restricted || row.city_precision === "hidden" ? null : row.distance_km,
      // El solapamiento de estanterías solo se enseña con seguimiento mutuo:
      // sin él delata qué libros tiene una persona que no los ha compartido.
      sharedBooks:
        row.is_following && row.is_followed_by ? row.shared_books : 0,
      // Solo el mes: el día exacto permite reconstruir horarios y ausencias.
      lastActiveAt: row.last_active ? `${row.last_active.slice(0, 7)}-01T00:00:00.000Z` : null,
      };
    }),
    total,
    hasMore: page * pageSize < total,
  };
}

/**
 * Personas que siguen a `userId` o a las que `userId` sigue, con la misma
 * información que el directorio para poder seguirlas desde ahí.
 */
export function listFollowEdges(
  userId: string,
  kind: "followers" | "following",
  viewerId: string | null,
): ReaderView[] {
  const viewer = viewerId ?? "";
  const rows =
    kind === "followers"
      ? (getDb()
          .prepare(
            `SELECT u.id, u.name, u.city, u.bio, u.city_precision, u.profile_visibility,
                    (SELECT COUNT(*) FROM listings l
                      WHERE l.owner_id = u.id AND l.status = 'available') AS published,
                    (SELECT COUNT(*) FROM follows f2 WHERE f2.followed_id = u.id) AS followers,
                    CASE WHEN EXISTS (
                      SELECT 1 FROM follows f3
                       WHERE f3.follower_id = @viewer AND f3.followed_id = u.id
                    ) THEN 1 ELSE 0 END AS is_following
             FROM follows f
             JOIN users u ON u.id = f.follower_id
             WHERE f.followed_id = @userId AND u.is_suspended = 0
               AND ${blockPair("@viewer", "u.id")}
             ORDER BY f.created_at DESC
             LIMIT 100`,
          )
          .all({ userId, viewer }) as ReaderRow[])
      : (getDb()
          .prepare(
            `SELECT u.id, u.name, u.city, u.bio, u.city_precision, u.profile_visibility,
                    (SELECT COUNT(*) FROM listings l
                      WHERE l.owner_id = u.id AND l.status = 'available') AS published,
                    (SELECT COUNT(*) FROM follows f2 WHERE f2.followed_id = u.id) AS followers,
                    CASE WHEN EXISTS (
                      SELECT 1 FROM follows f3
                       WHERE f3.follower_id = @viewer AND f3.followed_id = u.id
                    ) THEN 1 ELSE 0 END AS is_following
             FROM follows f
             JOIN users u ON u.id = f.followed_id
             WHERE f.follower_id = @userId AND u.is_suspended = 0
               AND ${blockPair("@viewer", "u.id")}
             ORDER BY f.created_at DESC
             LIMIT 100`,
          )
          .all({ userId, viewer }) as ReaderRow[]);

  return rows.map((row) => {
    // La misma regla que la ficha del perfil: «solo yo» y «solo seguidores»
    // no enseñan ciudad ni biografía, y la ciudad oculta no se revela nunca a
    // terceros. Sin esto, la pestaña de seguidores era una puerta trasera.
    const restricted =
      row.id !== viewerId &&
      (row.profile_visibility === "private" ||
        (row.profile_visibility === "followers" && !row.is_following));
    return {
      user: {
        id: row.id,
        name: row.name,
        city:
          restricted || (row.city_precision === "hidden" && row.id !== viewerId)
            ? ""
            : row.city,
        bio: restricted ? "" : row.bio,
      },
      published: row.published,
      followers: row.followers,
      isFollowing: Boolean(row.is_following),
      isMe: row.id === viewerId,
      distanceKm: null,
      sharedBooks: 0,
      lastActiveAt: null,
    };
  });
}

/** Actividad reciente de las cuentas que sigue una persona. */
export function listFollowingActivity(viewerId: string, limit = 8): ActivityView[] {
  const rows = getDb()
    .prepare(
      `SELECT e.id, e.type, e.created_at, e.listing_id, u.name AS actor, u.sign_as AS actor_sign_as, b.title
       FROM events e
       JOIN users u ON u.id = e.actor_id
       JOIN listings l ON l.id = e.listing_id
       JOIN books b ON b.id = l.book_id
       WHERE l.status <> 'removed' AND u.is_suspended = 0
         AND e.actor_id IN (SELECT followed_id FROM follows WHERE follower_id = @viewerId)
         AND ${blockPair("@viewerId", "e.actor_id")}
         AND ${blockPair("@viewerId", "l.owner_id")}
       ORDER BY e.created_at DESC, e.rowid DESC
       LIMIT @take`,
    )
    .all({ viewerId, take: Math.min(Math.max(limit, 1), 30) }) as {
    id: string;
    type: ActivityView["type"];
    created_at: string;
    listing_id: string;
    actor: string;
    actor_sign_as: string;
    title: string;
  }[];

  return rows.map((row) => ({
    id: row.id,
    type: row.type,
    actor: row.actor_sign_as === "community" ? "" : row.actor,
    title: row.title,
    listingId: row.listing_id,
    createdAt: row.created_at,
  }));
}

/** Comentarios recientes de las cuentas que sigue una persona. */
export function listFollowingComments(viewerId: string, limit = 4): ConversationView[] {
  const rows = getDb()
    .prepare(
      `${COMMENT_SELECT}
       WHERE c.parent_id IS NULL AND c.status = 'visible' AND ${COMMENT_FILTER}
         AND c.author_id IN (SELECT followed_id FROM follows WHERE follower_id = @viewerId)
       ORDER BY c.created_at DESC, c.rowid DESC
       LIMIT @take`,
    )
    .all({ viewerId, take: Math.min(Math.max(limit, 1), 20) }) as CommentRow[];

  return rows.map(toConversationView);
}

/**
 * Muro del perfil: actividad propia. Con `viewerId` se respeta el bloqueo, de
 * modo que la persona bloqueada no ve el muro de quien la bloqueó.
 */
export function listUserActivity(
  userId: string,
  limit = 8,
  viewerId: string | null = null,
): ActivityView[] {
  const rows = getDb()
    .prepare(
      `SELECT e.id, e.type, e.created_at, e.listing_id, u.name AS actor, u.sign_as AS actor_sign_as, b.title
       FROM events e
       JOIN users u ON u.id = e.actor_id
       JOIN listings l ON l.id = e.listing_id
       JOIN books b ON b.id = l.book_id
       WHERE e.actor_id = @userId AND l.status <> 'removed' AND u.is_suspended = 0
         AND ${blockPair("@viewerId", "e.actor_id")}
         AND ${blockPair("@viewerId", "l.owner_id")}
       ORDER BY e.created_at DESC, e.rowid DESC
       LIMIT @take`,
    )
    .all({ userId, viewerId, take: Math.min(Math.max(limit, 1), 30) }) as {
    id: string;
    type: ActivityView["type"];
    created_at: string;
    listing_id: string;
    actor: string;
    actor_sign_as: string;
    title: string;
  }[];

  return rows.map((row) => ({
    id: row.id,
    type: row.type,
    actor: row.actor_sign_as === "community" ? "" : row.actor,
    title: row.title,
    listingId: row.listing_id,
    createdAt: row.created_at,
  }));
}

/** Muro del perfil: comentarios publicados por una cuenta. */
export function listAuthorComments(
  userId: string,
  viewer: CommentViewer,
  limit = 10,
): ConversationView[] {
  const viewerId = viewer?.id ?? "";
  const rows = getDb()
    .prepare(
      `${COMMENT_SELECT}
       WHERE c.parent_id IS NULL AND c.status <> 'hidden' AND ${COMMENT_FILTER}
         AND c.author_id = @authorId
       ORDER BY c.created_at DESC, c.rowid DESC
       LIMIT @take`,
    )
    .all({ viewerId, authorId: userId, take: Math.min(Math.max(limit, 1), 40) }) as CommentRow[];

  return rows.map(toConversationView);
}

