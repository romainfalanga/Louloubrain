/**
 * Registre des opérations de la base.
 * Chaque opération a un schéma qui vérifie ce que le navigateur envoie avant toute lecture ou écriture.
 */
import { z } from "zod";
import { LIMITS } from "../../shared/limits";
import { KEY_PATTERN } from "../../shared/validation";
import type { Cx } from "./core";
import { adminOps } from "./ops-admin";
import { authOps } from "./ops-auth";
import { meOps } from "./ops-me";
import { nodeOps } from "./ops-nodes";
import { topicOps } from "./ops-topics";

export const handlers = { ...authOps, ...topicOps, ...nodeOps, ...adminOps, ...meOps };

type Handlers = typeof handlers;
export type OpName = keyof Handlers;
type ArgsOf<K extends OpName> = Handlers[K] extends (cx: Cx, args: infer A) => unknown ? A : never;
/** Une opération sans paramètre n'a pas de schéma. */
type Schemas = { [K in OpName]: unknown extends ArgsOf<K> ? null : z.ZodType<ArgsOf<K>> };

const id = z.string().regex(/^[0-9A-Za-z]{12}$/, "Identifiant invalide.");
const slug = z
  .string()
  .max(80)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "Adresse de sujet invalide.");
const key = z.string().regex(KEY_PATTERN, "Mot de passe invalide.");
const looseKey = z.string().max(100);
const pseudo = z.string().max(80);
const email = z.string().max(254);
const title = z.string().max(600);
const longText = z.string().max(LIMITS.bodyMax * 4, "Ton texte est trop long.");
const secretToken = z.string().min(16).max(200);
const topicStatus = z.enum(["draft", "open", "closed"]);

const anchor = z.object({
  start: z.number().int().min(-1).max(1_000_000),
  end: z.number().int().min(-1).max(1_000_000),
  quote: z.string().min(1).max(LIMITS.quoteMax * 2),
});

export const schemas: Schemas = {
  "site.get": null,
  "site.avatar": null,
  "setup.create": z.object({ setupToken: z.string().min(1).max(200), pseudo, email, key }),

  "auth.register": z.object({ pseudo, email, key, code: z.string().max(100).default("") }),
  "auth.login": z.object({ email, key: looseKey }),
  "auth.logout": null,
  "auth.changePassword": z.object({ currentKey: looseKey, newKey: key }),
  "auth.deleteAccount": z.object({ key: looseKey }),
  "auth.resetInfo": z.object({ resetToken: secretToken }),
  "auth.resetComplete": z.object({ resetToken: secretToken, key }),

  "me.activity": null,
  "me.seen": z.object({ until: z.number().int().min(0).max(1e14) }),

  "topics.list": null,
  "topics.get": z.object({ slug }),
  "topics.create": z.object({
    title,
    intro: longText.default(""),
    status: topicStatus.default("draft"),
    premoderated: z.boolean().default(false),
  }),
  "topics.update": z.object({
    id,
    title: title.optional(),
    intro: longText.optional(),
    status: topicStatus.optional(),
    premoderated: z.boolean().optional(),
  }),
  "topics.delete": z.object({ id }),

  "nodes.create": z.object({
    slug,
    parentId: id.nullable().default(null),
    body: longText,
    anchor: anchor.nullable().default(null),
  }),
  "nodes.edit": z.object({ id, body: longText }),
  "nodes.delete": z.object({ id }),
  "admin.nodes.revise": z.object({ id, body: longText }),
  "nodes.heart": z.object({ id, on: z.boolean() }),
  "nodes.report": z.object({ id, reason: z.string().max(LIMITS.reasonMax * 4).default("") }),
  "nodes.moderate": z.object({ id, action: z.enum(["hide", "publish", "feature", "unfeature"]) }),

  "admin.overview": null,
  "admin.reports.resolve": z.object({ id }),
  "admin.users.list": z.object({
    q: z.string().max(100).default(""),
    offset: z.coerce.number().int().min(0).max(10_000_000).default(0),
  }),
  "admin.users.update": z.object({
    id,
    role: z.enum(["member", "moderator", "admin"]).optional(),
    status: z.enum(["active", "banned"]).optional(),
    hideContent: z.boolean().optional(),
  }),
  "admin.users.resetLink": z.object({ id }),
  "admin.settings.get": null,
  "admin.settings.set": z.object({
    registration: z.enum(["open", "code", "closed"]),
    accessCode: z.string().max(64),
    links: z.object({
      twitch: z.string().max(400),
      discord: z.string().max(400),
      linktree: z.string().max(400),
    }),
  }),
  "admin.avatar.set": z.object({
    data: z
      .string()
      .max(400_000, "Cette image est trop lourde.")
      .regex(/^[A-Za-z0-9+/]+={0,2}$/, "Image illisible."),
  }),
  "admin.avatar.clear": null,
};

export function isOpName(name: string): name is OpName {
  return Object.hasOwn(handlers, name);
}
