/** Ce qui concerne la personne connectée : ses contributions et les rebonds qu'elle a reçus. */
import { excerpt } from "../../shared/text";
import type { ActivityItem, MyActivity, MyContribution, NodeStatus, Role } from "../../shared/types";
import { requireUser, type Cx } from "./core";

interface ReceivedRow {
  id: string;
  body: string;
  anchor_quote: string | null;
  created_at: number;
  published_at: number | null;
  author_id: string | null;
  author_pseudo: string | null;
  author_role: Role | null;
  parent_body: string;
  slug: string;
  title: string;
}

interface OwnRow {
  id: string;
  body: string;
  status: NodeStatus;
  created_at: number;
  slug: string;
  title: string;
  rebounds: number;
}

/**
 * Rebonds visibles reçus par une personne : écrits par quelqu'un d'autre sous l'un de ses textes publiés.
 * La même condition sert à les lister et à les compter.
 */
const RECEIVED_FROM = `
  FROM contributions parent
  JOIN contributions child ON child.parent_id = parent.id
  JOIN topics t ON t.id = child.topic_id
  LEFT JOIN users u ON u.id = child.author_id
  WHERE parent.author_id = ? AND parent.status = 'published' AND child.status = 'published'
    AND IFNULL(child.author_id, '') <> ? AND t.status <> 'draft'`;

export const meOps = {
  /** Lecture seule : la page peut être chargée deux fois de suite sans que les nouveautés disparaissent. */
  "me.activity"(cx: Cx): MyActivity {
    const user = requireUser(cx);

    const received = cx.store
      .all<ReceivedRow>(
        `SELECT child.id, child.body, child.anchor_quote, child.created_at, child.published_at, child.author_id,
                u.pseudo AS author_pseudo, u.role AS author_role,
                parent.body AS parent_body, t.slug, t.title
         ${RECEIVED_FROM}
         ORDER BY IFNULL(child.published_at, child.created_at) DESC LIMIT 40`,
        user.id,
        user.id,
      )
      .map(
        (row): ActivityItem => ({
          id: row.id,
          topic: { slug: row.slug, title: row.title },
          author:
            row.author_id && row.author_pseudo
              ? { id: row.author_id, pseudo: row.author_pseudo, role: row.author_role ?? "member" }
              : null,
          excerpt: excerpt(row.body, 220),
          quote: row.anchor_quote ? excerpt(row.anchor_quote, 160) : null,
          myExcerpt: excerpt(row.parent_body, 120),
          createdAt: row.created_at,
          fresh: (row.published_at ?? row.created_at) > user.activity_seen_at,
        }),
      );

    const contributions = cx.store
      .all<OwnRow>(
        `SELECT c.id, c.body, c.status, c.created_at, t.slug, t.title,
                (SELECT COUNT(*) FROM contributions x WHERE x.parent_id = c.id AND x.status = 'published') AS rebounds
         FROM contributions c JOIN topics t ON t.id = c.topic_id
         WHERE c.author_id = ?
         ORDER BY c.created_at DESC LIMIT 60`,
        user.id,
      )
      .map(
        (row): MyContribution => ({
          id: row.id,
          topic: { slug: row.slug, title: row.title },
          excerpt: excerpt(row.body, 180),
          status: row.status,
          createdAt: row.created_at,
          rebounds: row.rebounds,
        }),
      );

    return { received, contributions, seenUntil: cx.now };
  },

  /**
   * La personne a vu ses rebonds reçus jusqu'à l'instant `until`, celui que lui a donné la liste.
   * Un rebond arrivé depuis reste nouveau, et la pastille le compte encore.
   */
  "me.seen"(cx: Cx, args: { until: number }): { unread: number } {
    const user = requireUser(cx);
    const seenAt = Math.max(user.activity_seen_at, Math.min(args.until, cx.now));
    const unread = cx.store.scalar(
      `SELECT COUNT(*) ${RECEIVED_FROM} AND IFNULL(child.published_at, child.created_at) > ?`,
      user.id,
      user.id,
      seenAt,
    );
    if (seenAt !== user.activity_seen_at || unread !== user.unread) {
      cx.store.run("UPDATE users SET unread = ?, activity_seen_at = ? WHERE id = ?", unread, seenAt, user.id);
    }
    return { unread };
  },
};
