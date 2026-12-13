/** Types échangés entre le serveur et le navigateur. */

export type Role = "member" | "moderator" | "admin";
export type TopicStatus = "draft" | "open" | "closed";
export type NodeStatus = "published" | "pending" | "hidden" | "deleted";
export type RegistrationMode = "open" | "code" | "closed";

export interface UserDTO {
  id: string;
  pseudo: string;
  role: Role;
}

export interface MeDTO extends UserDTO {
  email: string;
  createdAt: number;
  /** Rebonds reçus sur mes textes depuis ma dernière visite de la page d'activité. */
  unread: number;
  /** Pour l'équipe : textes en attente de validation et textes signalés. Toujours 0 pour un membre. */
  todo: number;
}

export interface SiteDTO {
  registration: RegistrationMode;
  needsSetup: boolean;
  /** Adresse de l'image de profil choisie dans les réglages, ou chaîne vide. */
  avatarUrl: string;
  links: { twitch: string; discord: string; linktree: string };
}

export interface SessionDTO {
  user: MeDTO | null;
  site: SiteDTO;
}

export interface TopicDTO {
  id: string;
  slug: string;
  title: string;
  intro: string;
  status: TopicStatus;
  premoderated: boolean;
  author: UserDTO | null;
  createdAt: number;
  updatedAt: number;
  reflections: number;
  replies: number;
  lastActivityAt: number | null;
}

/**
 * Passage ciblé par un rebond. Les positions se comptent en unités UTF-16,
 * comme les index des chaînes JavaScript, dans le texte du parent
 * (ou dans l'introduction du sujet pour une réflexion de premier niveau).
 * start = end = -1 quand le passage n'a pas pu être retrouvé après une modification.
 */
export interface Anchor {
  start: number;
  end: number;
  quote: string;
}

export interface NodeDTO {
  id: string;
  parentId: string | null;
  author: UserDTO | null;
  body: string;
  anchor: Anchor | null;
  status: NodeStatus;
  featured: boolean;
  hearts: number;
  createdAt: number;
  editedAt: number | null;
}

export interface TopicSnapshot {
  topic: TopicDTO;
  nodes: NodeDTO[];
}

export interface TopicMine {
  /** Identifiants des contributions que j'ai soutenues. */
  hearts: string[];
  /** Identifiants des contributions que j'ai signalées. */
  reported: string[];
  /** Mes contributions qui ne sont pas visibles publiquement (en attente ou masquées). */
  nodes: NodeDTO[];
  /** Pour l'équipe : toutes les contributions non publiques du sujet. */
  staffNodes: NodeDTO[];
}

export interface TopicResponse {
  snapshot: TopicSnapshot;
  mine: TopicMine;
  online: number;
  /** Numéro du dernier changement contenu dans cette réponse. */
  seq: number;
}

/** Une de mes contributions, dans la liste de mon compte. */
export interface MyContribution {
  id: string;
  topic: { slug: string; title: string };
  excerpt: string;
  status: NodeStatus;
  createdAt: number;
  rebounds: number;
}

/** Un rebond reçu sur un de mes textes. */
export interface ActivityItem {
  id: string;
  topic: { slug: string; title: string };
  author: UserDTO | null;
  excerpt: string;
  /** Passage de mon texte sur lequel porte le rebond, s'il y en a un. */
  quote: string | null;
  myExcerpt: string;
  createdAt: number;
  fresh: boolean;
}

export interface MyActivity {
  received: ActivityItem[];
  contributions: MyContribution[];
  /** Instant de cette lecture, à renvoyer au serveur pour dire jusqu'où les rebonds ont été vus. */
  seenUntil: number;
}

/** Événements poussés en direct par WebSocket. */
export type LiveEvent =
  | { t: "node"; node: NodeDTO }
  | { t: "gone"; id: string }
  | { t: "hearts"; id: string; hearts: number }
  | { t: "topic"; topic: TopicDTO }
  | { t: "online"; n: number }
  | { t: "reload" }
  | { t: "closed" };

/**
 * Ce qui circule réellement sur la connexion en direct.
 * `seq` numérote les changements d'un sujet, sans trou. Le nombre de personnes présentes n'en porte pas.
 * « hello » ouvre la connexion et dit où en est le sujet à cet instant.
 */
export type LiveMessage = (LiveEvent & { seq?: number }) | { t: "hello"; seq: number };

export interface ApiErrorBody {
  error: { code: string; message: string };
}

/* ---- Espace admin ---- */

export interface AdminStats {
  users: number;
  topics: number;
  contributions: number;
  pending: number;
  reports: number;
}

export interface QueueItem {
  node: NodeDTO;
  topic: { slug: string; title: string };
  parentExcerpt: string | null;
}

export interface ReportItem extends QueueItem {
  reports: { pseudo: string; reason: string; createdAt: number }[];
}

export interface AdminOverview {
  stats: AdminStats;
  pending: QueueItem[];
  reports: ReportItem[];
  hidden: QueueItem[];
}

export interface AdminUser {
  id: string;
  pseudo: string;
  email: string | null;
  role: Role;
  status: "active" | "banned";
  createdAt: number;
  lastSeenAt: number | null;
  contributions: number;
}

export interface AdminUsersPage {
  users: AdminUser[];
  total: number;
}

export interface AdminSettings {
  registration: RegistrationMode;
  accessCode: string;
  links: { twitch: string; discord: string; linktree: string };
}
