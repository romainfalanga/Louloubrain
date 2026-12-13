/** Sujets de réflexion : liste, lecture complète, création, modification, suppression. */
import { reanchor } from "../../shared/anchors";
import { LIMITS } from "../../shared/limits";
import { normalizeBody, normalizeLine, slugify } from "../../shared/text";
import type { NodeDTO, TopicDTO, TopicMine, TopicStatus } from "../../shared/types";
import {
  fail,
  isStaff,
  logModeration,
  Raw,
  REVIEW_SELECT,
  requireAdmin,
  TOPIC_SELECT,
  toNodeDTO,
  toTopicDTO,
  type Cx,
  type NodeRow,
  type TopicRow,
} from "./core";
import { newId } from "./crypto";

function checkTitle(raw: string): string {
  const title = normalizeLine(raw);
  if (title.length < LIMITS.titleMin) throw fail.badRequest("Le titre est trop court.");
  if (title.length > LIMITS.titleMax) throw fail.badRequest(`Le titre ne peut pas dépasser ${LIMITS.titleMax} caractères.`);
  return title;
}

function checkIntro(raw: string): string {
  const intro = normalizeBody(raw);
  if (intro.length > LIMITS.introMax) {
    throw fail.badRequest(`La présentation ne peut pas dépasser ${LIMITS.introMax} caractères.`);
  }
  return intro;
}

/** Adresse lisible et unique pour un nouveau sujet. */
function freeSlug(cx: Cx, title: string): string {
  const base = slugify(title);
  for (let n = 1; n < 200; n++) {
    const slug = n === 1 ? base : `${base}-${n}`;
    if (!cx.store.first("SELECT 1 FROM topics WHERE slug = ?", slug)) return slug;
  }
  return `${base}-${newId(6).toLowerCase()}`;
}

/** Ce que la personne connectée a de particulier sur ce sujet : ses soutiens, ses signalements, ses textes non publics. */
function readMine(cx: Cx, topicId: string): TopicMine {
  const mine: TopicMine = { hearts: [], reported: [], nodes: [], staffNodes: [] };
  const user = cx.viewer;
  if (!user) return mine;

  mine.hearts = cx.store
    .all<{ id: string }>(
      `SELECT h.contribution_id AS id FROM hearts h
       JOIN contributions c ON c.id = h.contribution_id
       WHERE h.user_id = ? AND c.topic_id = ?`,
      user.id,
      topicId,
    )
    .map((row) => row.id);
  mine.reported = cx.store
    .all<{ id: string }>(
      `SELECT r.contribution_id AS id FROM reports r
       JOIN contributions c ON c.id = r.contribution_id
       WHERE r.reporter_id = ? AND c.topic_id = ?`,
      user.id,
      topicId,
    )
    .map((row) => row.id);

  const offline = cx.store.all<NodeRow>(
    `${REVIEW_SELECT} WHERE c.topic_id = ? AND c.status IN ('pending', 'hidden') ORDER BY c.created_at`,
    topicId,
  );
  const staff = isStaff(user);
  for (const row of offline) {
    const dto: NodeDTO = toNodeDTO(row);
    if (row.author_id === user.id) mine.nodes.push(dto);
    else if (staff) mine.staffNodes.push(dto);
  }
  return mine;
}

export const topicOps = {
  "topics.list"(cx: Cx): { topics: TopicDTO[] } {
    const staff = isStaff(cx.viewer);
    const rows = cx.store.all<TopicRow>(
      `${TOPIC_SELECT} ${staff ? "" : "WHERE t.status <> 'draft'"}
       ORDER BY CASE t.status WHEN 'open' THEN 0 WHEN 'draft' THEN 1 ELSE 2 END, t.created_at DESC`,
    );
    return { topics: rows.map(toTopicDTO) };
  },

  /** Tout un sujet en une seule réponse : le navigateur n'a plus rien à demander pour le parcourir. */
  "topics.get"(cx: Cx, args: { slug: string }): Raw {
    const head = cx.store.first<{ id: string; status: TopicStatus; seq: number }>(
      "SELECT id, status, seq FROM topics WHERE slug = ?",
      args.slug,
    );
    if (!head || (head.status === "draft" && !isStaff(cx.viewer))) throw fail.notFound("Ce sujet n'existe pas.");
    const view = cx.cache.get(head.id);
    if (!view) throw fail.notFound("Ce sujet n'existe pas.");
    const mine = readMine(cx, head.id);
    return new Raw(
      `{"snapshot":${cx.cache.json(view)},"mine":${JSON.stringify(mine)},"online":${cx.online(head.id)},"seq":${head.seq}}`,
    );
  },

  "topics.create"(
    cx: Cx,
    args: { title: string; intro: string; status: TopicStatus; premoderated: boolean },
  ): TopicDTO {
    const admin = requireAdmin(cx);
    const title = checkTitle(args.title);
    const intro = checkIntro(args.intro);
    const row: TopicRow = {
      id: newId(),
      slug: freeSlug(cx, title),
      title,
      intro,
      status: args.status,
      premoderated: args.premoderated ? 1 : 0,
      created_by: admin.id,
      created_at: cx.now,
      updated_at: cx.now,
      n_reflections: 0,
      n_replies: 0,
      last_activity_at: null,
      seq: 0,
      author_pseudo: admin.pseudo,
      author_role: admin.role,
    };
    cx.store.run(
      `INSERT INTO topics (id, slug, title, intro, status, premoderated, created_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      row.id,
      row.slug,
      row.title,
      row.intro,
      row.status,
      row.premoderated,
      row.created_by,
      row.created_at,
      row.updated_at,
    );
    logModeration(cx, "creer_sujet", row.id, row.title);
    return toTopicDTO(row);
  },

  "topics.update"(
    cx: Cx,
    args: { id: string; title?: string; intro?: string; status?: TopicStatus; premoderated?: boolean },
  ): TopicDTO {
    requireAdmin(cx);
    const current = cx.store.first<TopicRow>("SELECT * FROM topics WHERE id = ?", args.id);
    if (!current) throw fail.notFound("Ce sujet n'existe plus.");
    const title = args.title === undefined ? current.title : checkTitle(args.title);
    const intro = args.intro === undefined ? current.intro : checkIntro(args.intro);
    const status = args.status ?? current.status;
    const premoderated = args.premoderated === undefined ? current.premoderated : args.premoderated ? 1 : 0;

    cx.store.run(
      "UPDATE topics SET title = ?, intro = ?, status = ?, premoderated = ?, updated_at = ? WHERE id = ?",
      title,
      intro,
      status,
      premoderated,
      cx.now,
      current.id,
    );

    // Les réflexions ancrées sur un passage de la présentation suivent le nouveau texte.
    let anchorsMoved = false;
    if (intro !== current.intro) {
      const anchored = cx.store.all<Pick<NodeRow, "id" | "anchor_start" | "anchor_end" | "anchor_quote">>(
        "SELECT id, anchor_start, anchor_end, anchor_quote FROM contributions WHERE topic_id = ? AND parent_id IS NULL AND anchor_quote IS NOT NULL",
        current.id,
      );
      for (const node of anchored) {
        const next = reanchor(intro, {
          start: node.anchor_start ?? -1,
          end: node.anchor_end ?? -1,
          quote: node.anchor_quote ?? "",
        });
        if (next.start !== node.anchor_start || next.end !== node.anchor_end) {
          cx.store.run(
            "UPDATE contributions SET anchor_start = ?, anchor_end = ? WHERE id = ?",
            next.start,
            next.end,
            node.id,
          );
          anchorsMoved = true;
        }
      }
    }
    if (status !== current.status) logModeration(cx, "statut_sujet", current.id, status);

    const view = cx.cache.rebuild(current.id);
    if (!view) throw fail.notFound("Ce sujet n'existe plus.");
    if (status === "draft" && current.status !== "draft") {
      // Le sujet n'est plus public : les personnes qui le lisent en sont averties.
      cx.emit(current.id, { t: "closed" });
    } else if (anchorsMoved || (current.status === "draft" && status !== "draft")) {
      cx.emit(current.id, { t: "reload" });
    } else {
      cx.emit(current.id, { t: "topic", topic: view.topic });
    }
    return view.topic;
  },

  "topics.delete"(cx: Cx, args: { id: string }): { ok: true } {
    requireAdmin(cx);
    const current = cx.store.first<TopicRow>("SELECT * FROM topics WHERE id = ?", args.id);
    if (!current) return { ok: true };
    cx.store.run(
      "DELETE FROM hearts WHERE contribution_id IN (SELECT id FROM contributions WHERE topic_id = ?)",
      current.id,
    );
    cx.store.run(
      "DELETE FROM reports WHERE contribution_id IN (SELECT id FROM contributions WHERE topic_id = ?)",
      current.id,
    );
    cx.store.run("DELETE FROM contributions WHERE topic_id = ?", current.id);
    cx.store.run("DELETE FROM topics WHERE id = ?", current.id);
    logModeration(cx, "supprimer_sujet", current.id, current.title);
    cx.cache.drop(current.id);
    cx.emit(current.id, { t: "closed" });
    return { ok: true };
  },
};
