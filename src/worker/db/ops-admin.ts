/** Espace d'administration : file de modération, signalements, membres, réglages. */
import { excerpt, foldKey } from "../../shared/text";
import type {
  AdminOverview,
  AdminSettings,
  AdminUser,
  AdminUsersPage,
  QueueItem,
  ReportItem,
  Role,
} from "../../shared/types";
import {
  countUsers,
  fail,
  logModeration,
  requireAdmin,
  requireStaff,
  toNodeDTO,
  type Cx,
  type NodeRow,
  type UserRow,
} from "./core";
import { newId } from "./crypto";
import { createResetToken } from "./ops-auth";
import { adminCount, readAdminSettings, writeAdminSettings, writeSetting } from "./settings";

type QueueRow = NodeRow & { topic_slug: string; topic_title: string; parent_body: string | null };

const QUEUE_COLUMNS = `
  c.*, u.pseudo AS author_pseudo, u.role AS author_role,
  t.slug AS topic_slug, t.title AS topic_title, p.body AS parent_body`;
const QUEUE_JOINS = `
  JOIN topics t ON t.id = c.topic_id
  LEFT JOIN users u ON u.id = c.author_id
  LEFT JOIN contributions p ON p.id = c.parent_id`;

function toQueueItem(row: QueueRow): QueueItem {
  return {
    node: toNodeDTO(row),
    topic: { slug: row.topic_slug, title: row.topic_title },
    parentExcerpt: row.parent_body ? excerpt(row.parent_body, 200) : null,
  };
}

/** Contributions en attente ou masquées. La condition sur le statut est celle de l'index contributions_review. */
function readQueue(cx: Cx, status: "pending" | "hidden"): QueueItem[] {
  const order = status === "pending" ? "ASC" : "DESC";
  return cx.store
    .all<QueueRow>(
      `SELECT ${QUEUE_COLUMNS} FROM contributions c INDEXED BY contributions_review ${QUEUE_JOINS}
       WHERE c.status IN ('pending', 'hidden') AND c.status = ?
       ORDER BY c.created_at ${order} LIMIT 60`,
      status,
    )
    .map(toQueueItem);
}

function readReports(cx: Cx): ReportItem[] {
  const rows = cx.store.all<{ contribution_id: string; reason: string; created_at: number; pseudo: string | null }>(
    `SELECT r.contribution_id, r.reason, r.created_at, u.pseudo
     FROM reports r INDEXED BY reports_open LEFT JOIN users u ON u.id = r.reporter_id
     WHERE r.resolved_at IS NULL
     ORDER BY r.created_at DESC LIMIT 200`,
  );
  const byNode = new Map<string, ReportItem["reports"]>();
  for (const row of rows) {
    const list = byNode.get(row.contribution_id) ?? [];
    list.push({ pseudo: row.pseudo ?? "compte supprimé", reason: row.reason, createdAt: row.created_at });
    byNode.set(row.contribution_id, list);
  }
  const items: ReportItem[] = [];
  for (const [id, reports] of byNode) {
    const row = cx.store.first<QueueRow>(
      `SELECT ${QUEUE_COLUMNS} FROM contributions c ${QUEUE_JOINS} WHERE c.id = ?`,
      id,
    );
    if (row && row.status !== "deleted") items.push({ ...toQueueItem(row), reports });
  }
  return items;
}

function toAdminUser(row: UserRow & { contributions: number }, withEmail: boolean): AdminUser {
  return {
    id: row.id,
    pseudo: row.pseudo,
    email: withEmail ? row.email : null,
    role: row.role,
    status: row.status,
    createdAt: row.created_at,
    lastSeenAt: row.last_seen_at,
    contributions: row.contributions,
  };
}

const USER_COLUMNS = `u.*, (SELECT COUNT(*) FROM contributions c WHERE c.author_id = u.id) AS contributions`;

function checkLink(value: string, label: string): string {
  const link = value.trim();
  if (!link) return "";
  let url: URL;
  try {
    url = new URL(link);
  } catch {
    throw fail.badRequest(`Le lien ${label} n'est pas une adresse valide.`);
  }
  if (url.protocol !== "https:" || link.length > 300) {
    throw fail.badRequest(`Le lien ${label} doit commencer par https:// et rester court.`);
  }
  return url.toString();
}

/** Reconnaît le format d'une image à ses premiers octets. On ne se fie pas au type annoncé. */
function sniffImage(bytes: Uint8Array): string | null {
  const starts = (...signature: number[]) => signature.every((byte, i) => bytes[i] === byte);
  if (starts(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return "image/png";
  if (starts(0xff, 0xd8, 0xff)) return "image/jpeg";
  if (starts(0x52, 0x49, 0x46, 0x46) && bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50) {
    return "image/webp";
  }
  return null;
}

const AVATAR_MAX_BYTES = 200 * 1024;

export const adminOps = {
  "admin.overview"(cx: Cx): AdminOverview {
    requireStaff(cx);
    return {
      stats: {
        users: countUsers(cx),
        topics: cx.store.scalar("SELECT COUNT(*) FROM topics"),
        contributions: cx.store.scalar("SELECT IFNULL(SUM(n_reflections + n_replies), 0) FROM topics"),
        pending: cx.store.scalar(
          `SELECT COUNT(*) FROM contributions INDEXED BY contributions_review
           WHERE status IN ('pending', 'hidden') AND status = 'pending'`,
        ),
        reports: cx.store.scalar(
          "SELECT COUNT(DISTINCT contribution_id) FROM reports INDEXED BY reports_open WHERE resolved_at IS NULL",
        ),
      },
      pending: readQueue(cx, "pending"),
      reports: readReports(cx),
      hidden: readQueue(cx, "hidden"),
    };
  },

  /** Classe sans suite les signalements d'une contribution. */
  "admin.reports.resolve"(cx: Cx, args: { id: string }): { ok: true } {
    const staff = requireStaff(cx);
    cx.store.run(
      "UPDATE reports SET resolved_at = ?, resolved_by = ? WHERE contribution_id = ? AND resolved_at IS NULL",
      cx.now,
      staff.id,
      args.id,
    );
    logModeration(cx, "classer_signalement", args.id);
    return { ok: true };
  },

  "admin.users.list"(cx: Cx, args: { q: string; offset: number }): AdminUsersPage {
    const staff = requireStaff(cx);
    const withEmail = staff.role === "admin";
    const q = foldKey(args.q);
    if (!q) {
      const rows = cx.store.all<UserRow & { contributions: number }>(
        `SELECT ${USER_COLUMNS} FROM users u ORDER BY u.created_at DESC LIMIT 50 OFFSET ?`,
        args.offset,
      );
      return { users: rows.map((row) => toAdminUser(row, withEmail)), total: countUsers(cx) };
    }
    // Recherche par morceau de pseudo, et par e-mail pour l'administration.
    const pattern = `%${q.replace(/[\\%_]/g, (char) => `\\${char}`)}%`;
    const rows = cx.store.all<UserRow & { contributions: number }>(
      `SELECT ${USER_COLUMNS} FROM users u
       WHERE u.pseudo_key LIKE ? ESCAPE '\\' OR (? = 1 AND u.email_key LIKE ? ESCAPE '\\')
       ORDER BY u.created_at DESC LIMIT 50`,
      pattern,
      withEmail ? 1 : 0,
      pattern,
    );
    return { users: rows.map((row) => toAdminUser(row, withEmail)), total: rows.length };
  },

  "admin.users.update"(
    cx: Cx,
    args: { id: string; role?: Role; status?: "active" | "banned"; hideContent?: boolean },
  ): AdminUser {
    const actor = requireStaff(cx);
    const target = cx.store.first<UserRow>("SELECT * FROM users WHERE id = ?", args.id);
    if (!target) throw fail.notFound("Ce compte n'existe plus.");
    if (target.id === actor.id) throw fail.badRequest("Tu ne peux pas modifier ton propre compte ici.");

    const role = args.role ?? target.role;
    const status = args.status ?? target.status;
    if (role !== target.role) {
      if (actor.role !== "admin") throw fail.forbidden("Seule l'administration peut changer un rôle.");
      if (target.status === "banned" || status === "banned") {
        throw fail.badRequest("Un compte suspendu ne peut pas faire partie de l'équipe.");
      }
      if (target.role === "admin" && adminCount(cx.store) <= 1) {
        throw fail.conflict("Il doit rester au moins un compte administrateur.");
      }
    }
    if (status !== target.status) {
      if (target.role === "admin") throw fail.forbidden("Retire d'abord le rôle d'administration à ce compte.");
      if (actor.role !== "admin" && target.role !== "member") {
        throw fail.forbidden("Seule l'administration peut suspendre un membre de l'équipe.");
      }
    }

    if (role !== target.role) {
      cx.store.run("UPDATE users SET role = ? WHERE id = ?", role, target.id);
      logModeration(cx, "role", target.id, role);
      // Le rôle s'affiche à côté du pseudo dans chaque sujet : les vues en mémoire sont à refaire.
      cx.cache.clear();
    }
    if (status !== target.status) {
      cx.store.run("UPDATE users SET status = ? WHERE id = ?", status, target.id);
      logModeration(cx, status === "banned" ? "suspendre" : "retablir", target.id);
      if (status === "banned") cx.store.run("DELETE FROM sessions WHERE user_id = ?", target.id);
    }
    if (status === "banned" && args.hideContent) {
      const topics = cx.store.all<{ topic_id: string }>(
        "SELECT DISTINCT topic_id FROM contributions WHERE author_id = ? AND status IN ('published', 'pending')",
        target.id,
      );
      cx.store.run(
        "UPDATE contributions SET status = 'hidden', featured = 0 WHERE author_id = ? AND status IN ('published', 'pending')",
        target.id,
      );
      logModeration(cx, "masquer_tout", target.id);
      for (const { topic_id } of topics) {
        cx.cache.rebuild(topic_id);
        cx.emit(topic_id, { t: "reload" });
      }
    }

    const row = cx.store.first<UserRow & { contributions: number }>(
      `SELECT ${USER_COLUMNS} FROM users u WHERE u.id = ?`,
      target.id,
    );
    if (!row) throw fail.notFound("Ce compte n'existe plus.");
    return toAdminUser(row, actor.role === "admin");
  },

  /** Crée un lien pour qu'une personne choisisse un nouveau mot de passe. À lui transmettre en privé. */
  "admin.users.resetLink"(cx: Cx, args: { id: string }): { token: string; pseudo: string } {
    requireAdmin(cx);
    const target = cx.store.first<UserRow>("SELECT * FROM users WHERE id = ?", args.id);
    if (!target) throw fail.notFound("Ce compte n'existe plus.");
    const token = createResetToken(cx, target.id);
    logModeration(cx, "lien_mot_de_passe", target.id);
    return { token, pseudo: target.pseudo };
  },

  "admin.settings.get"(cx: Cx): AdminSettings {
    requireAdmin(cx);
    return readAdminSettings(cx.store);
  },

  "admin.settings.set"(cx: Cx, args: AdminSettings): AdminSettings {
    requireAdmin(cx);
    const accessCode = args.accessCode.trim();
    if (args.registration === "code" && accessCode.length < 4) {
      throw fail.badRequest("Choisis un code d'accès d'au moins 4 caractères.");
    }
    const settings: AdminSettings = {
      registration: args.registration,
      accessCode,
      links: {
        twitch: checkLink(args.links.twitch, "Twitch"),
        discord: checkLink(args.links.discord, "Discord"),
        linktree: checkLink(args.links.linktree, "Linktree"),
      },
    };
    writeAdminSettings(cx.store, settings);
    logModeration(cx, "reglages", "site");
    return settings;
  },

  /** Enregistre l'image de profil affichée sur le site. data est l'image encodée en base64. */
  "admin.avatar.set"(cx: Cx, args: { data: string }): { avatarUrl: string } {
    requireAdmin(cx);
    const bytes = Buffer.from(args.data, "base64");
    const type = sniffImage(bytes);
    if (!type) throw fail.badRequest("Cette image n'est pas dans un format accepté (PNG, JPEG ou WebP).");
    if (bytes.length > AVATAR_MAX_BYTES) throw fail.badRequest("Cette image est trop lourde.");
    cx.store.run(
      `INSERT INTO assets (key, type, data, updated_at) VALUES ('avatar', ?, ?, ?)
       ON CONFLICT (key) DO UPDATE SET type = excluded.type, data = excluded.data, updated_at = excluded.updated_at`,
      type,
      bytes.toString("base64"),
      cx.now,
    );
    const version = newId(8);
    writeSetting(cx.store, "avatar_version", version);
    return { avatarUrl: `/api/avatar?v=${version}` };
  },

  "admin.avatar.clear"(cx: Cx): { avatarUrl: string } {
    requireAdmin(cx);
    cx.store.run("DELETE FROM assets WHERE key = 'avatar'");
    writeSetting(cx.store, "avatar_version", "");
    return { avatarUrl: "" };
  },

  "site.avatar"(cx: Cx): { type: string; data: string } {
    const row = cx.store.first<{ type: string; data: string }>("SELECT type, data FROM assets WHERE key = 'avatar'");
    if (!row) throw fail.notFound();
    return row;
  },
};
