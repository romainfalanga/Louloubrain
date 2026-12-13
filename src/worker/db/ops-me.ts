/** Ce qui concerne la personne connectée : ses contributions et les rebonds qu'elle a reçus. */
import { excerpt } from "../../shared/text";
import type { ActivityItem, MyActivity, MyContribution, NodeStatus, Role } from "../../shared/types";
import { requireUser, type Cx } from "./core";

interface ReceivedRow {
  id: string;
  body: string;
  anchor_quote: string | null;
  created_at: number;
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

export const meOps = {
  "me.activity"(cx: Cx): MyActivity {
    const user = requireUser(cx);

    const received = cx.store
      .all<ReceivedRow>(
        `SELECT child.id, child.body, child.anchor_quote, child.created_at, child.author_id,
                u.pseudo AS author_pseudo, u.role AS author_role,
                parent.body AS parent_body, t.slug, t.title
         FROM contributions parent
         JOIN contributions child ON child.parent_id = parent.id
         JOIN topics t ON t.id = child.topic_id
         LEFT JOIN users u ON u.id = child.author_id
         WHERE parent.author_id = ? AND parent.status = 'published' AND child.status = 'published'
           AND IFNULL(child.author_id, '') <> ? AND t.status <> 'draft'
         ORDER BY child.created_at DESC LIMIT 40`,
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
          fresh: row.created_at > user.activity_seen_at,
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

    // La pastille de nouveautés repart de zéro.
    if (user.unread > 0) {
      cx.store.run("UPDATE users SET unread = 0, activity_seen_at = ? WHERE id = ?", cx.now, user.id);
    }
    return { received, contributions };
  },
};
