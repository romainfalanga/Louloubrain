/**
 * LoulouBrainDB : la base de données du site.
 *
 * C'est un Durable Object unique, avec une base SQLite intégrée. Tout passe par lui :
 * une opération à la fois, dans une transaction. Il tient aussi les connexions WebSocket
 * des personnes qui lisent un sujet, pour leur pousser les nouveautés en direct.
 *
 * ATTENTION : ne jamais renommer ni supprimer cette classe dans wrangler.jsonc.
 * Cela effacerait toutes les données.
 */
import { DurableObject } from "cloudflare:workers";
import type { LiveEvent, LiveMessage } from "../../shared/types";
import { readSessionCookie } from "../cookies";
import { Fail, isStaff, Raw, Store, type Bindings, type CallCx, type Cx, type Memo } from "./core";
import { Gate, rateKey } from "./gate";
import { resolveViewer } from "./ops-auth";
import { handlers, isOpName, schemas } from "./ops";
import { MIGRATIONS } from "./schema";
import { TopicCache } from "./topic-cache";

export type CallResult =
  | {
      ok: true;
      /** Réponse déjà sérialisée, à renvoyer telle quelle. */
      json: string;
      /** Présent quand le cookie de session doit changer : nouveau jeton, ou null pour l'effacer. */
      session?: string | null;
    }
  | { ok: false; status: number; code: string; message: string };

const ONLINE_DELAY = 2500;
const MAX_VIEWERS_PER_TOPIC = 8000;
/** Le navigateur envoie « ping » toutes les 30 secondes. Sans nouvelles depuis ce délai, la connexion est perdue. */
const SILENT_AFTER = 100_000;
/** Durée pendant laquelle le dernier comptage des personnes présentes est réutilisé. */
const ONLINE_FRESH = 5000;

export class LoulouBrainDB extends DurableObject {
  private readonly store: Store;
  private readonly cache: TopicCache;
  private readonly memo: Memo = { users: null };
  private readonly gate = new Gate();
  private readonly onlineTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly onlineCounts = new Map<string, { n: number; at: number }>();

  constructor(ctx: DurableObjectState, env: Cloudflare.Env) {
    super(ctx, env);
    this.store = new Store(ctx.storage);
    this.cache = new TopicCache(this.store);
    this.migrate();
    // Les « ping » des navigateurs reçoivent leur « pong » sans réveiller l'objet.
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
  }

  /** Applique les migrations qui ne l'ont pas encore été. */
  private migrate(): void {
    const sql = this.ctx.storage.sql;
    sql.exec("CREATE TABLE IF NOT EXISTS _schema (version INTEGER NOT NULL)");
    const done = Number(sql.exec("SELECT IFNULL(MAX(version), 0) AS version FROM _schema").one().version);
    for (let index = done; index < MIGRATIONS.length; index++) {
      this.ctx.storage.transactionSync(() => {
        sql.exec(MIGRATIONS[index]!);
        sql.exec("INSERT INTO _schema (version) VALUES (?)", index + 1);
      });
    }
  }

  /**
   * Exécute une opération.
   * params vient de l'adresse de la requête, body est le JSON envoyé par le navigateur.
   * Rien de ce qui arrive ici n'est considéré comme sûr : le schéma de l'opération vérifie tout.
   */
  async call(callCx: CallCx, op: string, params: Record<string, string>, body: string | null): Promise<CallResult> {
    if (!isOpName(op)) return { ok: false, status: 404, code: "introuvable", message: "Opération inconnue." };
    const now = Date.now();
    if (!this.gate.allow(callCx.rate, callCx.visitor, now)) {
      return {
        ok: false,
        status: 429,
        code: "trop_rapide",
        message: "Doucement, tu vas un peu vite. Réessaie dans un instant.",
      };
    }

    let input: Record<string, unknown> = {};
    if (body) {
      try {
        const parsed: unknown = JSON.parse(body);
        if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) throw new Error("not an object");
        input = parsed as Record<string, unknown>;
      } catch {
        return { ok: false, status: 400, code: "invalide", message: "Requête illisible." };
      }
    }
    // Les paramètres de l'adresse l'emportent sur ceux du corps.
    Object.assign(input, params);

    let args: unknown;
    const schema = schemas[op];
    if (schema) {
      const checked = schema.safeParse(input);
      if (!checked.success) {
        const issue = checked.error.issues[0];
        const custom = issue && /[.!?]$/.test(issue.message) && !/^(Invalid|Too|Unrecognized)/.test(issue.message);
        return {
          ok: false,
          status: 400,
          code: "invalide",
          message: custom ? issue.message : "Requête invalide.",
        };
      }
      args = checked.data;
    }

    const pending: { topicId: string; event: LiveEvent; seq?: number }[] = [];
    let session: string | null | undefined;
    const run = handlers[op] as (cx: Cx, args: unknown) => unknown;
    let writesBefore = this.store.writes;

    try {
      // La session est lue hors transaction : la mise à jour de « dernière visite » reste acquise
      // même si l'opération échoue ensuite.
      const viewer = resolveViewer(this.store, callCx.token, now);
      writesBefore = this.store.writes;
      const cx: Cx = {
        store: this.store,
        cache: this.cache,
        memo: this.memo,
        env: this.env as unknown as Bindings,
        now,
        viewer,
        token: callCx.token,
        setSession: (token) => {
          session = token;
        },
        emit: (topicId, event) => {
          pending.push({ topicId, event });
        },
        online: (topicId) => this.online(topicId, now),
      };
      const data = this.ctx.storage.transactionSync(() => {
        const result = run(cx, args);
        // Chaque changement reçoit le numéro suivant de son sujet, dans la même transaction que le changement lui-même.
        for (const entry of pending) entry.seq = this.nextSeq(entry.topicId);
        return result;
      });
      for (const { topicId, event, seq } of pending) this.broadcast(topicId, event, seq);
      const json = data instanceof Raw ? data.json : JSON.stringify(data);
      return session === undefined ? { ok: true, json } : { ok: true, json, session };
    } catch (error) {
      // La transaction est annulée. Si l'opération avait déjà écrit, ce qui est gardé en mémoire
      // peut refléter des écritures qui n'existent plus : on repart de la base.
      if (this.store.writes !== writesBefore || !(error instanceof Fail)) {
        this.cache.clear();
        this.memo.users = null;
      }
      if (error instanceof Fail) {
        return { ok: false, status: error.status, code: error.code, message: error.message };
      }
      console.error(`[louloubrain] ${op} a échoué`, error);
      return { ok: false, status: 500, code: "erreur", message: "Une erreur est survenue. Réessaie dans un instant." };
    }
  }

  /**
   * Sonde de santé : la base répond, et dit où elle est hébergée.
   * La juridiction est celle que porte l'identifiant de l'objet lui-même. Elle est vide dans l'émulateur local.
   * Renvoie null quand le visiteur a dépassé sa limite de lectures.
   */
  health(visitor: string): { schema: number; jurisdiction: string | null } | null {
    if (!this.gate.allow("read", visitor, Date.now())) return null;
    return {
      schema: this.store.scalar("SELECT IFNULL(MAX(version), 0) FROM _schema"),
      jurisdiction: this.ctx.id.jurisdiction ?? null,
    };
  }

  /* ---- Direct : une connexion WebSocket par personne qui lit un sujet ---- */

  override async fetch(request: Request): Promise<Response> {
    if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") {
      return new Response("WebSocket attendu", { status: 426 });
    }
    if (!this.gate.allow("read", rateKey(request.headers.get("CF-Connecting-IP")), Date.now())) {
      return new Response("Trop de requêtes", { status: 429 });
    }
    const slug = new URL(request.url).searchParams.get("topic") ?? "";
    const topic = this.store.first<{ id: string; status: string; seq: number }>(
      "SELECT id, status, seq FROM topics WHERE slug = ?",
      slug,
    );
    const allowed =
      topic !== null &&
      (topic.status !== "draft" ||
        isStaff(resolveViewer(this.store, readSessionCookie(request.headers.get("Cookie")), Date.now())));
    if (!topic || !allowed) return new Response("Sujet introuvable", { status: 404 });
    const now = Date.now();
    if (
      this.ctx.getWebSockets(topic.id).length >= MAX_VIEWERS_PER_TOPIC &&
      this.countOnline(topic.id, now) >= MAX_VIEWERS_PER_TOPIC
    ) {
      return new Response("Trop de monde", { status: 503 });
    }

    const pair = new WebSocketPair();
    this.ctx.acceptWebSocket(pair[1], [topic.id]);
    // L'heure d'ouverture sert tant que le navigateur n'a pas encore envoyé son premier « ping ».
    pair[1].serializeAttachment({ at: now });
    // Le navigateur apprend où en est le sujet : s'il a chargé un état plus ancien, il recharge.
    const hello: LiveMessage = { t: "hello", seq: topic.seq };
    pair[1].send(JSON.stringify(hello));
    this.scheduleOnline(topic.id);
    return new Response(null, { status: 101, webSocket: pair[0] });
  }

  override webSocketMessage(ws: WebSocket): void {
    // Le navigateur n'a rien à dire sur ce canal, à part « ping » qui est traité automatiquement.
    this.dropSocket(ws, 1008, "message inattendu");
  }

  override webSocketClose(ws: WebSocket, code: number, reason: string): void {
    this.dropSocket(ws, code === 1005 || code === 1006 ? 1000 : code, reason);
  }

  override webSocketError(ws: WebSocket): void {
    this.dropSocket(ws, 1011, "erreur");
  }

  private dropSocket(ws: WebSocket, code: number, reason: string): void {
    const tags = this.ctx.getTags(ws);
    try {
      ws.close(code, reason);
    } catch {
      // Déjà fermée.
    }
    for (const topicId of tags) this.scheduleOnline(topicId);
  }

  /** Numéro du prochain changement d'un sujet. Vide si le sujet vient d'être supprimé. */
  private nextSeq(topicId: string): number | undefined {
    return this.store.first<{ seq: number }>("UPDATE topics SET seq = seq + 1 WHERE id = ? RETURNING seq", topicId)?.seq;
  }

  private broadcast(topicId: string, event: LiveEvent, seq?: number): void {
    const sockets = this.ctx.getWebSockets(topicId);
    if (sockets.length === 0) return;
    const message: LiveMessage = seq === undefined ? event : { ...event, seq };
    const text = JSON.stringify(message);
    for (const ws of sockets) {
      try {
        ws.send(text);
      } catch {
        // Connexion déjà fermée : elle sera retirée à sa fermeture.
      }
    }
  }

  /**
   * Compte les personnes qui lisent un sujet.
   * Une connexion coupée brutalement (téléphone qui perd le réseau, onglet endormi) ne prévient pas toujours.
   * On ne compte donc que celles qui ont donné signe de vie récemment, et on ferme les autres.
   */
  private countOnline(topicId: string, now: number): number {
    let count = 0;
    for (const ws of this.ctx.getWebSockets(topicId)) {
      if (ws.readyState !== WebSocket.READY_STATE_OPEN) continue;
      const pinged = this.ctx.getWebSocketAutoResponseTimestamp(ws)?.getTime() ?? 0;
      const opened = (ws.deserializeAttachment() as { at?: number } | null)?.at ?? 0;
      if (now - Math.max(pinged, opened) > SILENT_AFTER) {
        try {
          ws.close(1001, "connexion inactive");
        } catch {
          // Déjà fermée.
        }
        continue;
      }
      count++;
    }
    this.onlineCounts.set(topicId, { n: count, at: now });
    return count;
  }

  /** Nombre de personnes présentes, donné avec le sujet au chargement d'une page. */
  private online(topicId: string, now: number): number {
    const known = this.onlineCounts.get(topicId);
    if (known && now - known.at < ONLINE_FRESH) return known.n;
    const count = this.countOnline(topicId, now);
    // Le nombre a changé sans que personne ne se connecte ou ne parte : on prévient les personnes présentes.
    if (known && known.n !== count) this.scheduleOnline(topicId);
    return count;
  }

  /** Annonce le nombre de personnes présentes, au plus une fois toutes les quelques secondes par sujet. */
  private scheduleOnline(topicId: string): void {
    if (this.onlineTimers.has(topicId)) return;
    this.onlineTimers.set(
      topicId,
      setTimeout(() => {
        this.onlineTimers.delete(topicId);
        this.broadcast(topicId, { t: "online", n: this.countOnline(topicId, Date.now()) });
      }, ONLINE_DELAY),
    );
  }
}
