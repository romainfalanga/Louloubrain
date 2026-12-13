/** Réflexions et rebonds : création, modification, suppression, soutien, signalement, modération. */
import { resolveAnchor } from "../../shared/anchors";
import { LIMITS } from "../../shared/limits";
import { normalizeBody } from "../../shared/text";
import type { Anchor, NodeDTO } from "../../shared/types";
import {
  fail,
  isStaff,
  logModeration,
  NODE_SELECT,
  requireAdmin,
  requireStaff,
  requireUser,
  toNodeDTO,
  type Cx,
  type NodeRow,
  type TopicRow,
} from "./core";
import { newId } from "./crypto";

const MINUTE = 60_000;
const DAY = 24 * 3600 * 1000;

function loadNode(cx: Cx, id: string): NodeRow {
  const row = cx.store.first<NodeRow>(`${NODE_SELECT} WHERE c.id = ?`, id);
  if (!row) throw fail.notFound("Cette contribution n'existe plus.");
  return row;
}

function loadTopic(cx: Cx, id: string): TopicRow {
  const row = cx.store.first<TopicRow>("SELECT * FROM topics WHERE id = ?", id);
  if (!row) throw fail.notFound("Ce sujet n'existe plus.");
  return row;
}

function checkBody(raw: string): string {
  const body = normalizeBody(raw);
  if (body.length < LIMITS.bodyMin) throw fail.badRequest("Ton texte est vide.");
  if (body.length > LIMITS.bodyMax) {
    throw fail.badRequest(`Ton texte dépasse ${LIMITS.bodyMax} caractères. Raccourcis-le un peu.`);
  }
  return body;
}

type NodeHead = Pick<NodeRow, "id" | "topic_id" | "parent_id" | "status" | "hearts" | "author_id">;

/** Charge une contribution en vérifiant que la personne connectée peut la voir sur le site. */
function publicNode(cx: Cx, id: string): NodeHead {
  const node = cx.store.first<NodeHead>(
    "SELECT id, topic_id, parent_id, status, hearts, author_id FROM contributions WHERE id = ?",
    id,
  );
  const view = node ? cx.cache.get(node.topic_id) : null;
  const visible =
    node !== null &&
    view !== null &&
    node.status === "published" &&
    view.byId.has(node.id) &&
    (view.topic.status !== "draft" || isStaff(cx.viewer));
  if (!node || !visible) throw fail.notFound("Cette contribution n'existe plus.");
  return node;
}

/** Signale à l'auteur d'un texte qu'on vient de rebondir dessus. */
function notifyParentAuthor(cx: Cx, parentId: string | null, childAuthorId: string | null): void {
  if (!parentId) return;
  const parent = cx.store.first<{ author_id: string | null }>(
    "SELECT author_id FROM contributions WHERE id = ?",
    parentId,
  );
  if (parent?.author_id && parent.author_id !== childAuthorId) {
    cx.store.run("UPDATE users SET unread = unread + 1 WHERE id = ?", parent.author_id);
  }
}

function childCount(cx: Cx, id: string): number {
  return cx.store.scalar("SELECT COUNT(*) FROM contributions WHERE parent_id = ?", id);
}

function purgeRow(cx: Cx, id: string): void {
  cx.store.run("DELETE FROM hearts WHERE contribution_id = ?", id);
  cx.store.run("DELETE FROM reports WHERE contribution_id = ?", id);
  cx.store.run("DELETE FROM contributions WHERE id = ?", id);
}

/**
 * Efface le contenu d'une contribution.
 * Sans rebonds, la ligne disparaît, ainsi que les parents déjà effacés qui ne servaient plus qu'à la porter.
 * Avec des rebonds, on garde une coquille vide pour ne pas casser la branche.
 */
function eraseNode(cx: Cx, node: Pick<NodeRow, "id" | "parent_id" | "status">): { removed: string[]; shell: boolean } {
  if (childCount(cx, node.id) > 0) {
    // Une contribution masquée par la modération reste masquée, sinon sa branche redeviendrait visible.
    const status = node.status === "hidden" ? "hidden" : "deleted";
    cx.store.run(
      "UPDATE contributions SET status = ?, body = '', author_id = NULL, featured = 0, hearts = 0, edited_at = ? WHERE id = ?",
      status,
      cx.now,
      node.id,
    );
    cx.store.run("DELETE FROM hearts WHERE contribution_id = ?", node.id);
    cx.store.run("DELETE FROM reports WHERE contribution_id = ?", node.id);
    return { removed: [], shell: true };
  }
  const removed = [node.id];
  purgeRow(cx, node.id);
  let parentId = node.parent_id;
  while (parentId) {
    const parent = cx.store.first<Pick<NodeRow, "id" | "parent_id" | "status">>(
      "SELECT id, parent_id, status FROM contributions WHERE id = ?",
      parentId,
    );
    if (!parent || parent.status !== "deleted" || childCount(cx, parent.id) > 0) break;
    purgeRow(cx, parent.id);
    removed.push(parent.id);
    parentId = parent.parent_id;
  }
  return { removed, shell: false };
}

/** Retire tout ce qu'une personne a publié. Utilisé à la suppression de son compte. */
export function removeUserContent(cx: Cx, userId: string): void {
  const topics = new Set<string>();
  for (const row of cx.store.all<{ topic_id: string }>(
    `SELECT DISTINCT c.topic_id FROM hearts h JOIN contributions c ON c.id = h.contribution_id WHERE h.user_id = ?`,
    userId,
  )) {
    topics.add(row.topic_id);
  }
  cx.store.run(
    "UPDATE contributions SET hearts = MAX(0, hearts - 1) WHERE id IN (SELECT contribution_id FROM hearts WHERE user_id = ?)",
    userId,
  );
  cx.store.run("DELETE FROM hearts WHERE user_id = ?", userId);
  cx.store.run("DELETE FROM reports WHERE reporter_id = ?", userId);

  // Du plus profond au moins profond, pour que les branches vides se referment d'elles-mêmes.
  const own = cx.store.all<Pick<NodeRow, "id" | "parent_id" | "status" | "topic_id">>(
    "SELECT id, parent_id, status, topic_id FROM contributions WHERE author_id = ? ORDER BY depth DESC, created_at DESC",
    userId,
  );
  for (const node of own) {
    topics.add(node.topic_id);
    if (cx.store.first("SELECT 1 FROM contributions WHERE id = ?", node.id)) eraseNode(cx, node);
  }
  for (const topicId of topics) {
    cx.cache.rebuild(topicId);
    cx.emit(topicId, { t: "reload" });
  }
}

export const nodeOps = {
  "nodes.create"(
    cx: Cx,
    args: { slug: string; parentId: string | null; body: string; anchor: Anchor | null },
  ): NodeDTO {
    const user = requireUser(cx);
    const staff = isStaff(user);
    const topic = cx.store.first<TopicRow>("SELECT * FROM topics WHERE slug = ?", args.slug);
    if (!topic || (topic.status === "draft" && !staff)) throw fail.notFound("Ce sujet n'existe pas.");
    if (topic.status === "closed") {
      throw fail.forbidden("Ce sujet est clos. Il n'accepte plus de nouvelles contributions.");
    }
    const body = checkBody(args.body);

    if (!staff) {
      const lastMinute = cx.store.scalar(
        "SELECT COUNT(*) FROM contributions WHERE author_id = ? AND created_at > ?",
        user.id,
        cx.now - MINUTE,
      );
      if (lastMinute >= 6) throw fail.tooMany();
      const lastDay = cx.store.scalar(
        "SELECT COUNT(*) FROM contributions WHERE author_id = ? AND created_at > ?",
        user.id,
        cx.now - DAY,
      );
      if (lastDay >= 300) throw fail.tooMany("Tu as atteint la limite de contributions pour aujourd'hui.");
    }

    // Le texte auquel on répond : celui du parent, ou l'introduction du sujet.
    let depth = 0;
    let targetText = topic.intro;
    if (args.parentId) {
      const parent = cx.store.first<NodeRow>(
        "SELECT * FROM contributions WHERE id = ? AND topic_id = ?",
        args.parentId,
        topic.id,
      );
      const visible = cx.cache.get(topic.id)?.byId.has(args.parentId) ?? false;
      if (!parent || parent.status !== "published" || !visible) {
        throw fail.notFound("La contribution à laquelle tu réponds n'est plus disponible.");
      }
      depth = parent.depth + 1;
      if (depth > LIMITS.maxDepth) {
        throw fail.badRequest("Cette branche est déjà très profonde. Rebondis plutôt sur un texte situé plus haut.");
      }
      targetText = parent.body;
    }

    let anchor: Anchor | null = null;
    if (args.anchor) {
      anchor = resolveAnchor(targetText, args.anchor);
      if (!anchor) {
        throw fail.badRequest(
          "Le passage sélectionné est introuvable dans le texte. Recharge la page et réessaie.",
          "passage_introuvable",
        );
      }
    }

    // Un double envoi (double clic, connexion instable) ne crée pas de doublon.
    const twin = cx.store.first<NodeRow>(
      `${NODE_SELECT}
       WHERE c.author_id = ? AND c.topic_id = ? AND IFNULL(c.parent_id, '') = ? AND c.body = ? AND c.created_at > ?`,
      user.id,
      topic.id,
      args.parentId ?? "",
      body,
      cx.now - 30_000,
    );
    if (twin) return toNodeDTO(twin);

    const status = topic.premoderated === 1 && !staff ? "pending" : "published";
    const row: NodeRow = {
      id: newId(),
      topic_id: topic.id,
      parent_id: args.parentId,
      depth,
      author_id: user.id,
      body,
      anchor_start: anchor?.start ?? null,
      anchor_end: anchor?.end ?? null,
      anchor_quote: anchor?.quote ?? null,
      status,
      featured: 0,
      hearts: 0,
      created_at: cx.now,
      edited_at: null,
      published_at: status === "published" ? cx.now : null,
      author_pseudo: user.pseudo,
      author_role: user.role,
    };
    cx.store.run(
      `INSERT INTO contributions
         (id, topic_id, parent_id, depth, author_id, body, anchor_start, anchor_end, anchor_quote, status, created_at, published_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      row.id,
      row.topic_id,
      row.parent_id,
      row.depth,
      row.author_id,
      row.body,
      row.anchor_start,
      row.anchor_end,
      row.anchor_quote,
      row.status,
      row.created_at,
      row.published_at,
    );
    const dto = toNodeDTO(row);
    if (row.status === "published") {
      cx.cache.addPublished(topic.id, dto);
      cx.emit(topic.id, { t: "node", node: dto });
      notifyParentAuthor(cx, row.parent_id, user.id);
    }
    return dto;
  },

  "nodes.edit"(cx: Cx, args: { id: string; body: string }): NodeDTO {
    const user = requireUser(cx);
    const node = loadNode(cx, args.id);
    if (node.author_id !== user.id) throw fail.forbidden("Tu ne peux modifier que tes propres contributions.");
    if (node.status === "deleted") throw fail.notFound("Cette contribution n'existe plus.");
    const topic = loadTopic(cx, node.topic_id);
    if (topic.status === "draft" && !isStaff(user)) throw fail.notFound("Ce sujet n'existe pas.");
    if (topic.status === "closed") throw fail.forbidden("Ce sujet est clos.");
    if (node.status === "hidden") throw fail.forbidden("Cette contribution a été masquée par la modération.");
    if (childCount(cx, node.id) > 0) {
      throw fail.conflict("Quelqu'un a déjà rebondi sur ce texte. Il ne peut plus être modifié.", "verrouille");
    }
    const body = checkBody(args.body);
    const wasPublic = cx.cache.get(topic.id)?.byId.has(node.id) ?? false;

    // Dans un sujet validé avant publication, un texte modifié repasse par la validation.
    const status =
      node.status === "published" && topic.premoderated === 1 && !isStaff(user) ? "pending" : node.status;
    cx.store.run(
      "UPDATE contributions SET body = ?, edited_at = ?, status = ? WHERE id = ?",
      body,
      cx.now,
      status,
      node.id,
    );
    const dto = toNodeDTO({ ...node, body, edited_at: cx.now, status });
    if (wasPublic) {
      if (status === "published") {
        cx.cache.replace(topic.id, dto);
        cx.emit(topic.id, { t: "node", node: dto });
      } else {
        cx.cache.remove(topic.id, node.id);
        cx.emit(topic.id, { t: "gone", id: node.id });
      }
    }
    return dto;
  },

  /**
   * Correction d'un texte par l'administration, même quand on y a déjà rebondi.
   * Chaque passage cité par un rebond doit rester dans le nouveau texte : ses positions sont recalées.
   */
  "admin.nodes.revise"(cx: Cx, args: { id: string; body: string }): NodeDTO {
    requireAdmin(cx);
    const node = loadNode(cx, args.id);
    if (node.status === "deleted") throw fail.notFound("Cette contribution n'existe plus.");
    const body = checkBody(args.body);
    const shift = body.length - node.body.length;

    const children = cx.store.all<Pick<NodeRow, "id" | "anchor_start" | "anchor_end" | "anchor_quote">>(
      "SELECT id, anchor_start, anchor_end, anchor_quote FROM contributions WHERE parent_id = ? AND anchor_quote IS NOT NULL",
      node.id,
    );
    const moved = children.map((child) => {
      const start = Math.max(0, (child.anchor_start ?? 0) + shift);
      const end = Math.max(start, (child.anchor_end ?? 0) + shift);
      const anchor = resolveAnchor(body, { start, end, quote: child.anchor_quote ?? "" });
      if (!anchor) throw fail.conflict("Un passage cité par un rebond disparaîtrait de ce texte.", "verrouille");
      return { id: child.id, anchor };
    });

    cx.store.run("UPDATE contributions SET body = ?, edited_at = ? WHERE id = ?", body, cx.now, node.id);
    for (const { id, anchor } of moved) {
      cx.store.run(
        "UPDATE contributions SET anchor_start = ?, anchor_end = ?, anchor_quote = ? WHERE id = ?",
        anchor.start,
        anchor.end,
        anchor.quote,
        id,
      );
    }
    logModeration(cx, "corriger", node.id);

    const wasPublic = cx.cache.get(node.topic_id)?.byId.has(node.id) ?? false;
    const view = cx.cache.rebuild(node.topic_id);
    if (wasPublic && view) {
      for (const id of [node.id, ...moved.map((m) => m.id)]) {
        const dto = view.byId.get(id);
        if (dto) cx.emit(node.topic_id, { t: "node", node: dto });
      }
    }
    return toNodeDTO({ ...node, body, edited_at: cx.now });
  },

  "nodes.delete"(cx: Cx, args: { id: string }): { ok: true } {
    const user = requireUser(cx);
    const node = loadNode(cx, args.id);
    if (node.author_id !== user.id && user.role !== "admin") {
      throw fail.forbidden("Tu ne peux supprimer que tes propres contributions.");
    }
    if (node.status === "deleted") return { ok: true };
    const view = cx.cache.get(node.topic_id);
    const wasPublic = view?.byId.has(node.id) ?? false;

    const { removed, shell } = eraseNode(cx, node);
    if (!wasPublic) return { ok: true };
    if (shell) {
      const dto = toNodeDTO({ ...node, status: "deleted", body: "", author_id: null, featured: 0, hearts: 0 });
      cx.cache.replace(node.topic_id, dto);
      cx.emit(node.topic_id, { t: "node", node: dto });
    } else {
      for (const id of removed) cx.cache.remove(node.topic_id, id);
      const top = removed[removed.length - 1];
      if (top) cx.emit(node.topic_id, { t: "gone", id: top });
    }
    return { ok: true };
  },

  "nodes.heart"(cx: Cx, args: { id: string; on: boolean }): { hearts: number } {
    const user = requireUser(cx);
    const node = publicNode(cx, args.id);

    const written = args.on
      ? cx.store.run(
          "INSERT OR IGNORE INTO hearts (contribution_id, user_id, created_at) VALUES (?, ?, ?)",
          node.id,
          user.id,
          cx.now,
        )
      : cx.store.run("DELETE FROM hearts WHERE contribution_id = ? AND user_id = ?", node.id, user.id);
    if (written === 0) return { hearts: node.hearts };

    const hearts = Math.max(0, node.hearts + (args.on ? 1 : -1));
    cx.store.run("UPDATE contributions SET hearts = ? WHERE id = ?", hearts, node.id);
    cx.cache.setHearts(node.topic_id, node.id, hearts);
    cx.emit(node.topic_id, { t: "hearts", id: node.id, hearts });
    return { hearts };
  },

  "nodes.report"(cx: Cx, args: { id: string; reason: string }): { ok: true } {
    const user = requireUser(cx);
    const node = publicNode(cx, args.id);
    if (node.author_id === user.id) throw fail.badRequest("Tu ne peux pas signaler ta propre contribution.");
    const recent = cx.store.scalar(
      "SELECT COUNT(*) FROM reports WHERE reporter_id = ? AND created_at > ?",
      user.id,
      cx.now - 3600_000,
    );
    if (recent >= 20) throw fail.tooMany("Tu as déjà fait beaucoup de signalements. Réessaie plus tard.");
    cx.store.run(
      "INSERT OR IGNORE INTO reports (contribution_id, reporter_id, reason, created_at) VALUES (?, ?, ?, ?)",
      node.id,
      user.id,
      normalizeBody(args.reason).slice(0, LIMITS.reasonMax),
      cx.now,
    );
    return { ok: true };
  },

  "nodes.moderate"(
    cx: Cx,
    args: { id: string; action: "hide" | "publish" | "feature" | "unfeature" },
  ): { ok: true } {
    requireStaff(cx);
    const node = loadNode(cx, args.id);
    const wasPublic = cx.cache.get(node.topic_id)?.byId.has(node.id) ?? false;

    switch (args.action) {
      case "hide": {
        if (node.status === "hidden") return { ok: true };
        if (node.status === "deleted") throw fail.badRequest("Cette contribution a déjà été supprimée par son auteur.");
        cx.store.run("UPDATE contributions SET status = 'hidden', featured = 0 WHERE id = ?", node.id);
        cx.store.run(
          "UPDATE reports SET resolved_at = ?, resolved_by = ? WHERE contribution_id = ? AND resolved_at IS NULL",
          cx.now,
          cx.viewer?.id ?? null,
          node.id,
        );
        logModeration(cx, "masquer", node.id);
        cx.cache.rebuild(node.topic_id);
        if (wasPublic) cx.emit(node.topic_id, { t: "gone", id: node.id });
        return { ok: true };
      }
      case "publish": {
        if (node.status === "published" || node.status === "deleted") return { ok: true };
        // Une contribution effacée par son auteur pendant qu'elle était masquée ne revient que comme coquille vide.
        const status = node.body === "" && node.author_id === null ? "deleted" : "published";
        cx.store.run(
          "UPDATE contributions SET status = ?, published_at = IFNULL(published_at, ?) WHERE id = ?",
          status,
          cx.now,
          node.id,
        );
        logModeration(cx, node.status === "pending" ? "valider" : "republier", node.id);
        // L'auteur du texte parent est prévenu une seule fois, la première fois que le rebond devient visible.
        if (status === "published" && node.published_at === null) notifyParentAuthor(cx, node.parent_id, node.author_id);
        cx.cache.rebuild(node.topic_id);
        // Toute la branche peut réapparaître d'un coup : chacun recharge le sujet.
        cx.emit(node.topic_id, { t: "reload" });
        return { ok: true };
      }
      case "feature":
      case "unfeature": {
        if (node.status !== "published") throw fail.badRequest("Seule une contribution publiée peut être un coup de cœur.");
        const featured = args.action === "feature" ? 1 : 0;
        if (node.featured === featured) return { ok: true };
        cx.store.run("UPDATE contributions SET featured = ? WHERE id = ?", featured, node.id);
        logModeration(cx, featured ? "coup_de_coeur" : "retirer_coup_de_coeur", node.id);
        if (wasPublic) {
          const dto = toNodeDTO({ ...node, featured });
          cx.cache.replace(node.topic_id, dto);
          cx.emit(node.topic_id, { t: "node", node: dto });
        }
        return { ok: true };
      }
    }
  },
};
