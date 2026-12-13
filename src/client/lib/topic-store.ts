/**
 * État d'un sujet dans le navigateur.
 *
 * Le sujet est chargé en une seule requête, puis tenu à jour par les événements reçus en direct.
 * Passer d'un texte à l'autre ou afficher l'arbre ne demande plus rien au serveur.
 *
 * Chaque changement d'un sujet porte un numéro d'ordre (`seq`), sans trou. L'état chargé dit jusqu'à quel
 * numéro il est à jour. Cela permet de ne rien perdre et de ne rien appliquer deux fois :
 * - un changement déjà contenu dans l'état chargé est ignoré ;
 * - un changement reçu pendant un chargement attend la réponse, puis est appliqué s'il est plus récent qu'elle ;
 * - un numéro sauté signale un changement manqué, et le sujet est rechargé.
 */
import { useSyncExternalStore } from "react";
import { buildIndex, subtreeIds, type TreeIndex } from "../../shared/tree";
import type { Anchor, LiveEvent, LiveMessage, MeDTO, NodeDTO, TopicDTO, TopicResponse } from "../../shared/types";
import { api, ApiError, errorMessage } from "./api";

export type TopicPhase = "loading" | "ready" | "missing" | "error" | "gone";

export interface TopicStats {
  reflections: number;
  replies: number;
}

interface Hooks {
  viewer(): MeDTO | null;
  /** Quelqu'un vient de rebondir sur un texte de la personne connectée. */
  onReplyToMe(node: NodeDTO, parent: NodeDTO): void;
}

/** Le serveur ferme une connexion restée muette 100 secondes : ce « ping » lui donne des nouvelles. */
const PING_EVERY = 30_000;
/** Passé ce délai sans rien recevoir, la connexion est considérée comme morte. */
const DEAD_AFTER = 75_000;
const RETRY_DELAYS = [1000, 2000, 5000, 10_000, 30_000];
/** Changements gardés en attente pendant un chargement. Au-delà, on recharge plutôt que de tout rejouer. */
const BACKLOG_MAX = 1000;

export class TopicStore {
  phase: TopicPhase = "loading";
  errorText = "";
  topic: TopicDTO | null = null;
  nodes = new Map<string, NodeDTO>();
  hearts = new Set<string>();
  reported = new Set<string>();
  online = 0;
  /** Vrai tant que la connexion en direct est ouverte. */
  live = false;

  private version = 0;
  private readonly listeners = new Set<() => void>();
  private index: { version: number; value: TreeIndex; stats: TopicStats } | null = null;
  private socket: WebSocket | null = null;
  private stopped = false;
  private attempts = 0;
  /** Numéro du dernier changement contenu dans l'état affiché. */
  private seq = 0;
  /** Chargements en cours, et numéro du dernier lancé : seule sa réponse est retenue. */
  private loads = 0;
  private ticket = 0;
  /** Changements reçus pendant un chargement, à appliquer une fois la réponse arrivée. */
  private backlog: LiveMessage[] = [];
  private overflowed = false;
  /** Heure du dernier message reçu du serveur. */
  private lastAlive = 0;
  private retryTimer: number | undefined;
  /** Vrai tant qu'une nouvelle tentative de connexion est programmée. */
  private retryPending = false;
  private pingTimer: number | undefined;
  private reloadTimer: number | undefined;

  constructor(
    readonly slug: string,
    private readonly hooks: Hooks,
  ) {}

  /* ---- Abonnement de React ---- */

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getVersion = (): number => this.version;

  private changed(): void {
    this.version++;
    for (const listener of this.listeners) listener();
  }

  /* ---- Cycle de vie ---- */

  start(): void {
    this.stopped = false;
    // La connexion en direct s'ouvre une fois le sujet chargé : inutile de la tenter pour un sujet qui n'existe pas.
    void this.load();
    document.addEventListener("visibilitychange", this.onVisibility);
  }

  stop(): void {
    this.stopped = true;
    document.removeEventListener("visibilitychange", this.onVisibility);
    window.clearTimeout(this.retryTimer);
    this.retryPending = false;
    window.clearTimeout(this.reloadTimer);
    this.backlog = [];
    this.overflowed = false;
    this.dropSocket();
  }

  /** Abandonne la connexion en cours, sans attendre que le navigateur la déclare fermée. */
  private dropSocket(): void {
    const socket = this.socket;
    this.socket = null;
    this.live = false;
    window.clearInterval(this.pingTimer);
    // Une connexion encore en cours d'ouverture est fermée dès qu'elle s'ouvre (voir connect).
    if (socket && socket.readyState === WebSocket.OPEN) socket.close(1000, "page quittée");
  }

  private onVisibility = (): void => {
    if (document.visibilityState !== "visible" || this.stopped || this.phase !== "ready") return;
    // Pendant que l'onglet dormait, la connexion a pu mourir sans que le navigateur le sache encore.
    if (this.socket && this.live && Date.now() - this.lastAlive > DEAD_AFTER) this.dropSocket();
    if (!this.socket) {
      window.clearTimeout(this.retryTimer);
      this.retryPending = false;
      this.connect();
    }
  };

  /** Charge le sujet entier. Appelé au départ, à la reconnexion et quand le serveur le demande. */
  async load(): Promise<void> {
    const ticket = ++this.ticket;
    this.loads++;
    try {
      const data = await api.get<TopicResponse>(`/api/topics/${encodeURIComponent(this.slug)}`);
      // Si un chargement plus récent est parti entre-temps, c'est sa réponse qui compte.
      if (this.stopped || ticket !== this.ticket) return;
      const nodes = new Map<string, NodeDTO>();
      for (const node of data.snapshot.nodes) nodes.set(node.id, node);
      for (const node of data.mine.nodes) nodes.set(node.id, node);
      for (const node of data.mine.staffNodes) nodes.set(node.id, node);
      this.nodes = nodes;
      this.topic = data.snapshot.topic;
      this.hearts = new Set(data.mine.hearts);
      this.reported = new Set(data.mine.reported);
      this.online = Math.max(data.online, this.live ? 1 : 0);
      this.seq = data.seq;
      this.phase = "ready";
      this.changed();
      // Si une nouvelle tentative est déjà programmée, on la laisse venir à son heure.
      if (!this.retryPending) this.connect();
    } catch (error) {
      if (this.stopped || ticket !== this.ticket) return;
      if (error instanceof ApiError && (error.status === 404 || error.status === 400)) {
        this.phase = this.phase === "ready" ? "gone" : "missing";
      } else if (this.phase !== "ready") {
        this.phase = "error";
        this.errorText = errorMessage(error);
      }
      this.changed();
    } finally {
      this.loads--;
      if (this.loads === 0 && !this.stopped) this.drain();
    }
  }

  /** Applique les changements reçus pendant le chargement. Ceux que la réponse contenait déjà sont ignorés. */
  private drain(): void {
    const waiting = this.backlog;
    this.backlog = [];
    if (this.phase !== "ready") return;
    if (this.overflowed) {
      this.overflowed = false;
      this.scheduleReload(1500);
      return;
    }
    for (const message of waiting) this.receive(message);
  }

  private scheduleReload(maxDelay: number): void {
    window.clearTimeout(this.reloadTimer);
    // Un délai tiré au hasard évite que tout le monde recharge au même instant.
    this.reloadTimer = window.setTimeout(() => void this.load(), Math.random() * maxDelay);
  }

  /* ---- Direct ---- */

  private connect(): void {
    if (this.stopped || this.socket || this.phase !== "ready") return;
    const scheme = window.location.protocol === "https:" ? "wss" : "ws";
    let socket: WebSocket;
    try {
      socket = new WebSocket(`${scheme}://${window.location.host}/api/live?topic=${encodeURIComponent(this.slug)}`);
    } catch {
      this.scheduleReconnect();
      return;
    }
    this.socket = socket;

    socket.addEventListener("open", () => {
      if (this.socket !== socket) {
        // La page a été quittée pendant l'ouverture.
        socket.close(1000, "page quittée");
        return;
      }
      this.attempts = 0;
      this.live = true;
      this.lastAlive = Date.now();
      // Le premier message du serveur (« hello ») dira si quelque chose a changé depuis le dernier chargement.
      window.clearInterval(this.pingTimer);
      this.pingTimer = window.setInterval(() => {
        if (this.socket !== socket) return;
        if (Date.now() - this.lastAlive > DEAD_AFTER) {
          // Plus aucune réponse : on repart sur une connexion neuve.
          this.dropSocket();
          this.scheduleReconnect();
          return;
        }
        if (socket.readyState === WebSocket.OPEN) socket.send("ping");
      }, PING_EVERY);
      this.changed();
    });

    socket.addEventListener("message", (message) => {
      if (this.socket !== socket) return;
      this.lastAlive = Date.now();
      if (typeof message.data !== "string" || message.data === "pong") return;
      let parsed: LiveMessage;
      try {
        parsed = JSON.parse(message.data) as LiveMessage;
      } catch {
        return; // message illisible : on l'ignore
      }
      this.receive(parsed);
    });

    socket.addEventListener("close", () => {
      if (this.socket !== socket) return;
      const opened = this.live;
      this.socket = null;
      this.live = false;
      window.clearInterval(this.pingTimer);
      this.changed();
      this.scheduleReconnect();
      // Le direct n'a pas pu s'ouvrir. En attendant la prochaine tentative, on se met à jour par un chargement,
      // qui dira aussi si le sujet existe encore.
      if (!opened && this.retryPending) void this.load();
    });
  }

  private scheduleReconnect(): void {
    if (this.stopped || this.phase !== "ready") return;
    if (document.visibilityState === "hidden") return; // on se reconnectera au retour sur l'onglet
    const delay = RETRY_DELAYS[Math.min(this.attempts, RETRY_DELAYS.length - 1)]!;
    this.attempts++;
    window.clearTimeout(this.retryTimer);
    this.retryPending = true;
    this.retryTimer = window.setTimeout(() => {
      this.retryPending = false;
      this.connect();
    }, delay + Math.random() * 500);
  }

  /** Reçoit un message du direct et décide s'il faut l'appliquer, l'attendre ou l'ignorer. */
  private receive(message: LiveMessage): void {
    // Ces deux-là ne dépendent pas de l'état chargé.
    if (message.t === "online" || message.t === "closed") {
      this.apply(message);
      return;
    }
    if (this.loads > 0) {
      // On ne sait pas encore si la réponse attendue contient ce changement.
      if (this.backlog.length < BACKLOG_MAX) this.backlog.push(message);
      else this.overflowed = true;
      return;
    }
    if (this.phase !== "ready") return;

    if (message.t === "hello") {
      // Des changements ont eu lieu entre le chargement et l'ouverture du direct (ou pendant une coupure).
      if (message.seq > this.seq) this.scheduleReload(400);
      return;
    }
    const { seq, ...event } = message;
    if (seq !== undefined) {
      if (seq <= this.seq) return; // déjà contenu dans l'état chargé
      // Un numéro sauté : un changement nous a échappé. On applique celui-ci et on recharge pour retrouver l'autre.
      if (seq > this.seq + 1) this.scheduleReload(800);
      this.seq = seq;
    }
    this.apply(event as LiveEvent);
  }

  private apply(event: LiveEvent): void {
    const viewer = this.hooks.viewer();
    switch (event.t) {
      case "node": {
        const known = this.nodes.has(event.node.id);
        this.nodes.set(event.node.id, event.node);
        if (!known && viewer && event.node.parentId && event.node.author?.id !== viewer.id) {
          const parent = this.nodes.get(event.node.parentId);
          if (parent?.author?.id === viewer.id) this.hooks.onReplyToMe(event.node, parent);
        }
        break;
      }
      case "gone": {
        const node = this.nodes.get(event.id);
        if (!node) return;
        const staff = viewer !== null && viewer.role !== "member";
        if (staff || (viewer !== null && node.author?.id === viewer.id)) {
          // L'équipe et l'auteur continuent de voir un texte masqué : on redemande leur version.
          this.scheduleReload(300);
          return;
        }
        for (const id of subtreeIds(this.tree(), event.id)) this.nodes.delete(id);
        break;
      }
      case "hearts": {
        const node = this.nodes.get(event.id);
        if (!node) return;
        this.nodes.set(event.id, { ...node, hearts: event.hearts });
        break;
      }
      case "topic":
        this.topic = event.topic;
        break;
      case "online":
        this.online = event.n;
        break;
      case "reload":
        this.scheduleReload(2500);
        return;
      case "closed":
        this.phase = "gone";
        break;
    }
    this.changed();
  }

  /* ---- Lecture ---- */

  /** Arborescence du sujet, recalculée seulement quand quelque chose a changé. */
  tree(): TreeIndex {
    return this.derived().value;
  }

  stats(): TopicStats {
    return this.derived().stats;
  }

  private derived(): { value: TreeIndex; stats: TopicStats } {
    if (!this.index || this.index.version !== this.version) {
      const value = buildIndex(this.nodes.values());
      const roots = value.children.get(null) ?? [];
      let reflections = 0;
      let replies = 0;
      for (const root of roots) {
        if (root.status === "published") reflections++;
        replies += value.descendants.get(root.id) ?? 0;
      }
      this.index = { version: this.version, value, stats: { reflections, replies } };
    }
    return this.index;
  }

  /* ---- Actions ---- */

  async create(input: { body: string; parentId: string | null; anchor: Anchor | null }): Promise<NodeDTO> {
    const node = await api.post<NodeDTO>(`/api/topics/${encodeURIComponent(this.slug)}/nodes`, input);
    this.nodes.set(node.id, node);
    this.changed();
    return node;
  }

  async edit(id: string, body: string): Promise<NodeDTO> {
    const node = await api.patch<NodeDTO>(`/api/nodes/${id}`, { body });
    this.nodes.set(node.id, node);
    this.changed();
    return node;
  }

  async remove(id: string): Promise<void> {
    await api.delete(`/api/nodes/${id}`);
    await this.load();
  }

  /** Soutien : affiché tout de suite, puis confirmé ou annulé selon la réponse du serveur. */
  async heart(id: string, on: boolean): Promise<void> {
    const node = this.nodes.get(id);
    if (!node || this.hearts.has(id) === on) return;
    const before = node.hearts;
    this.setHeart(id, on, Math.max(0, before + (on ? 1 : -1)));
    try {
      const result = await api.post<{ hearts: number }>(`/api/nodes/${id}/heart`, { on });
      this.setHeart(id, on, result.hearts);
    } catch (error) {
      this.setHeart(id, !on, before);
      throw error;
    }
  }

  private setHeart(id: string, on: boolean, hearts: number): void {
    const node = this.nodes.get(id);
    if (!node) return;
    const mine = new Set(this.hearts);
    if (on) mine.add(id);
    else mine.delete(id);
    this.hearts = mine;
    this.nodes.set(id, { ...node, hearts });
    this.changed();
  }

  async report(id: string, reason: string): Promise<void> {
    await api.post(`/api/nodes/${id}/report`, { reason });
    this.reported = new Set(this.reported).add(id);
    this.changed();
  }

  async moderate(id: string, action: "hide" | "publish" | "feature" | "unfeature"): Promise<void> {
    await api.post(`/api/nodes/${id}/moderate`, { action });
    await this.load();
  }
}

/** Fait suivre à un composant React tous les changements d'un sujet. */
export function useTopicVersion(store: TopicStore): number {
  return useSyncExternalStore(store.subscribe, store.getVersion);
}
