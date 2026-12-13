/** Briques de base de la couche de données : accès SQL, erreurs, contexte d'une opération. */
import type { LiveEvent, MeDTO, NodeDTO, NodeStatus, Role, TopicDTO, TopicStatus, UserDTO } from "../../shared/types";
import type { RateClass } from "./gate";
import type { TopicCache } from "./topic-cache";

/* ---- Lignes telles qu'elles sont stockées ---- */

export interface UserRow {
  id: string;
  pseudo: string;
  pseudo_key: string;
  email: string;
  email_key: string;
  pass_hash: string;
  role: Role;
  status: "active" | "banned";
  created_at: number;
  last_seen_at: number | null;
  /** Nombre de rebonds reçus depuis la dernière visite de la page d'activité. */
  unread: number;
  activity_seen_at: number;
}

export interface TopicRow {
  id: string;
  slug: string;
  title: string;
  intro: string;
  status: TopicStatus;
  premoderated: number;
  created_by: string | null;
  created_at: number;
  updated_at: number;
  n_reflections: number;
  n_replies: number;
  last_activity_at: number | null;
  /** Numéro du dernier changement diffusé en direct pour ce sujet. */
  seq: number;
  /* jointure facultative sur l'auteur */
  author_pseudo?: string | null;
  author_role?: Role | null;
}

export interface NodeRow {
  id: string;
  topic_id: string;
  parent_id: string | null;
  depth: number;
  author_id: string | null;
  body: string;
  anchor_start: number | null;
  anchor_end: number | null;
  anchor_quote: string | null;
  status: NodeStatus;
  featured: number;
  hearts: number;
  created_at: number;
  edited_at: number | null;
  /** Date de première publication. Vide tant que le texte n'a jamais été visible. */
  published_at: number | null;
  /* jointure facultative sur l'auteur */
  author_pseudo?: string | null;
  author_role?: Role | null;
}

/* ---- Accès SQL ---- */

type SqlValue = string | number | null;

export class Store {
  /** Nombre d'écritures faites depuis la création de l'objet. Sert à savoir si une opération a écrit. */
  writes = 0;

  constructor(private readonly storage: DurableObjectStorage) {}

  all<T>(query: string, ...bindings: SqlValue[]): T[] {
    return this.storage.sql.exec(query, ...bindings).toArray() as T[];
  }

  first<T>(query: string, ...bindings: SqlValue[]): T | null {
    const rows = this.storage.sql.exec(query, ...bindings).toArray();
    return (rows[0] as T | undefined) ?? null;
  }

  /** Exécute une écriture et renvoie le nombre de lignes écrites. */
  run(query: string, ...bindings: SqlValue[]): number {
    const cursor = this.storage.sql.exec(query, ...bindings);
    cursor.toArray();
    this.writes++;
    return cursor.rowsWritten;
  }

  scalar(query: string, ...bindings: SqlValue[]): number {
    const row = this.first<Record<string, number>>(query, ...bindings);
    return row ? Number(Object.values(row)[0] ?? 0) : 0;
  }
}

/* ---- Erreurs métier, renvoyées telles quelles au navigateur ---- */

export class Fail extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

export const fail = {
  badRequest: (message: string, code = "invalide") => new Fail(400, code, message),
  unauthenticated: () => new Fail(401, "connexion_requise", "Connecte-toi pour continuer."),
  forbidden: (message = "Tu n'as pas le droit de faire ça.") => new Fail(403, "interdit", message),
  notFound: (message = "Introuvable.") => new Fail(404, "introuvable", message),
  conflict: (message: string, code = "conflit") => new Fail(409, code, message),
  tooMany: (message = "Doucement, tu vas un peu vite. Réessaie dans un instant.") => new Fail(429, "trop_rapide", message),
};

/* ---- Contexte d'une opération ---- */

export interface CallCx {
  /** Jeton de session lu dans le cookie, s'il y en a un. */
  token: string | null;
  /** Ce qui identifie le visiteur pour les limites de débit (voir rateKey). */
  visitor: string;
  /** Famille de la requête, qui fixe sa limite de débit. */
  rate: RateClass;
}

export interface Bindings {
  SETUP_TOKEN?: string;
}

/** Résultat déjà sérialisé en JSON, renvoyé tel quel au navigateur. */
export class Raw {
  constructor(readonly json: string) {}
}

/** Valeurs gardées en mémoire par l'objet pour éviter de relire la base. Remises à zéro au moindre doute. */
export interface Memo {
  /** Nombre de comptes, ou null s'il faut le recompter. */
  users: number | null;
}

export interface Cx {
  store: Store;
  cache: TopicCache;
  memo: Memo;
  env: Bindings;
  now: number;
  viewer: UserRow | null;
  /** Jeton de la session en cours, s'il y en a une. */
  token: string | null;
  /** Demande au Worker de poser un nouveau cookie de session, ou de l'effacer avec null. */
  setSession(token: string | null): void;
  /** Met un événement en attente. Il n'est diffusé que si l'opération réussit. */
  emit(topicId: string, event: LiveEvent): void;
  /** Nombre de personnes connectées en direct à un sujet. */
  online(topicId: string): number;
}

export function isStaff(user: UserRow | null): boolean {
  return user !== null && (user.role === "admin" || user.role === "moderator");
}

export function requireUser(cx: Cx): UserRow {
  if (!cx.viewer) throw fail.unauthenticated();
  return cx.viewer;
}

export function requireStaff(cx: Cx): UserRow {
  const user = requireUser(cx);
  if (!isStaff(user)) throw fail.forbidden();
  return user;
}

export function requireAdmin(cx: Cx): UserRow {
  const user = requireUser(cx);
  if (user.role !== "admin") throw fail.forbidden();
  return user;
}

export function logModeration(cx: Cx, action: string, target: string, detail = ""): void {
  cx.store.run(
    "INSERT INTO moderation_log (actor_id, action, target, detail, created_at) VALUES (?, ?, ?, ?, ?)",
    cx.viewer?.id ?? null,
    action,
    target,
    detail,
    cx.now,
  );
}

/* ---- Conversions vers les formes envoyées au navigateur ---- */

export function toUserDTO(row: Pick<UserRow, "id" | "pseudo" | "role">): UserDTO {
  return { id: row.id, pseudo: row.pseudo, role: row.role };
}

/** Ce qui attend l'équipe de modération. Les deux requêtes passent par des index partiels : elles ne lisent que ces lignes. */
export function moderationCounts(store: Store): { pending: number; reports: number } {
  return {
    pending: store.scalar(
      `SELECT COUNT(*) FROM contributions INDEXED BY contributions_review
       WHERE status IN ('pending', 'hidden') AND status = 'pending'`,
    ),
    reports: store.scalar(
      "SELECT COUNT(DISTINCT contribution_id) FROM reports INDEXED BY reports_open WHERE resolved_at IS NULL",
    ),
  };
}

export function toMeDTO(row: UserRow, store: Store): MeDTO {
  let todo = 0;
  if (row.role !== "member") {
    const counts = moderationCounts(store);
    todo = counts.pending + counts.reports;
  }
  return {
    id: row.id,
    pseudo: row.pseudo,
    role: row.role,
    email: row.email,
    createdAt: row.created_at,
    unread: row.unread,
    todo,
  };
}

export function toTopicDTO(row: TopicRow): TopicDTO {
  return {
    id: row.id,
    slug: row.slug,
    title: row.title,
    intro: row.intro,
    status: row.status,
    premoderated: row.premoderated === 1,
    author:
      row.created_by && row.author_pseudo
        ? { id: row.created_by, pseudo: row.author_pseudo, role: row.author_role ?? "admin" }
        : null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    reflections: row.n_reflections,
    replies: row.n_replies,
    lastActivityAt: row.last_activity_at,
  };
}

export function toNodeDTO(row: NodeRow): NodeDTO {
  const removed = row.status === "deleted";
  return {
    id: row.id,
    parentId: row.parent_id,
    author:
      !removed && row.author_id && row.author_pseudo
        ? { id: row.author_id, pseudo: row.author_pseudo, role: row.author_role ?? "member" }
        : null,
    body: removed ? "" : row.body,
    anchor:
      row.anchor_quote !== null
        ? { start: row.anchor_start ?? -1, end: row.anchor_end ?? -1, quote: row.anchor_quote }
        : null,
    status: row.status,
    featured: row.featured === 1,
    hearts: row.hearts,
    createdAt: row.created_at,
    editedAt: row.edited_at,
  };
}

export const NODE_SELECT = `
  SELECT c.*, u.pseudo AS author_pseudo, u.role AS author_role
  FROM contributions c LEFT JOIN users u ON u.id = c.author_id`;

/**
 * Même lecture, limitée aux contributions à examiner (en attente ou masquées).
 * Elle impose l'index contributions_review : la requête doit donc contenir la condition
 * c.status IN ('pending', 'hidden'), écrite exactement ainsi.
 */
export const REVIEW_SELECT = `
  SELECT c.*, u.pseudo AS author_pseudo, u.role AS author_role
  FROM contributions c INDEXED BY contributions_review LEFT JOIN users u ON u.id = c.author_id`;

export function countUsers(cx: Cx): number {
  cx.memo.users ??= cx.store.scalar("SELECT COUNT(*) FROM users");
  return cx.memo.users;
}

export const TOPIC_SELECT = `
  SELECT t.*, u.pseudo AS author_pseudo, u.role AS author_role
  FROM topics t LEFT JOIN users u ON u.id = t.created_by`;
