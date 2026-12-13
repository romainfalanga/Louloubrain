/**
 * Vue publique d'un sujet, gardée en mémoire dans le Durable Object.
 *
 * Charger un sujet lit toutes ses contributions. Pour ne pas relire la base à chaque visite,
 * on garde ici la vue déjà calculée et on la met à jour au fil des écritures.
 * Le Durable Object est le seul à écrire dans la base, donc cette vue reste exacte.
 * Elle est simplement recalculée si l'objet est redémarré.
 */
import type { NodeDTO, TopicDTO, TopicSnapshot } from "../../shared/types";
import { NODE_SELECT, TOPIC_SELECT, toNodeDTO, toTopicDTO, type NodeRow, type Store, type TopicRow } from "./core";

export interface TopicPublic {
  topic: TopicDTO;
  /** Contributions visibles de tous, de la plus ancienne à la plus récente. */
  nodes: NodeDTO[];
  byId: Map<string, NodeDTO>;
  /** Sérialisation prête à envoyer, recalculée seulement après un changement. */
  json: string | null;
}

export class TopicCache {
  private readonly topics = new Map<string, TopicPublic>();

  constructor(private readonly store: Store) {}

  /** Vue publique d'un sujet, ou null s'il n'existe pas. */
  get(topicId: string): TopicPublic | null {
    return this.topics.get(topicId) ?? this.rebuild(topicId);
  }

  /** Recalcule la vue depuis la base et remet les compteurs du sujet à jour. */
  rebuild(topicId: string): TopicPublic | null {
    const row = this.store.first<TopicRow>(`${TOPIC_SELECT} WHERE t.id = ?`, topicId);
    if (!row) {
      this.topics.delete(topicId);
      return null;
    }
    const rows = this.store.all<NodeRow>(`${NODE_SELECT} WHERE c.topic_id = ? ORDER BY c.created_at, c.depth, c.id`, topicId);

    // Une contribution n'est visible que si toute la chaîne de ses parents l'est aussi.
    const reachable = new Set<string>();
    for (const node of rows) {
      const shown = node.status === "published" || node.status === "deleted";
      const parentOk = node.parent_id === null || reachable.has(node.parent_id);
      if (shown && parentOk) reachable.add(node.id);
    }
    // Une contribution supprimée par son auteur ne reste affichée que si des rebonds en dépendent encore.
    const kept = new Set<string>();
    const hasKeptChild = new Set<string>();
    for (let i = rows.length - 1; i >= 0; i--) {
      const node = rows[i]!;
      if (!reachable.has(node.id)) continue;
      if (node.status === "published" || hasKeptChild.has(node.id)) {
        kept.add(node.id);
        if (node.parent_id !== null) hasKeptChild.add(node.parent_id);
      }
    }

    const nodes: NodeDTO[] = [];
    const byId = new Map<string, NodeDTO>();
    let reflections = 0;
    let replies = 0;
    let lastActivityAt: number | null = null;
    for (const node of rows) {
      if (!kept.has(node.id)) continue;
      const dto = toNodeDTO(node);
      nodes.push(dto);
      byId.set(dto.id, dto);
      if (node.status === "published") {
        if (node.parent_id === null) reflections++;
        else replies++;
        if (lastActivityAt === null || node.created_at > lastActivityAt) lastActivityAt = node.created_at;
      }
    }

    if (row.n_reflections !== reflections || row.n_replies !== replies || row.last_activity_at !== lastActivityAt) {
      this.store.run(
        "UPDATE topics SET n_reflections = ?, n_replies = ?, last_activity_at = ? WHERE id = ?",
        reflections,
        replies,
        lastActivityAt,
        topicId,
      );
      row.n_reflections = reflections;
      row.n_replies = replies;
      row.last_activity_at = lastActivityAt;
    }

    const view: TopicPublic = { topic: toTopicDTO(row), nodes, byId, json: null };
    this.topics.set(topicId, view);
    return view;
  }

  /** Texte JSON de la vue publique. */
  json(view: TopicPublic): string {
    if (view.json === null) {
      const snapshot: TopicSnapshot = { topic: view.topic, nodes: view.nodes };
      view.json = JSON.stringify(snapshot);
    }
    return view.json;
  }

  /** Ajoute une contribution qui vient d'être publiée, sans relire la base. */
  addPublished(topicId: string, node: NodeDTO): void {
    this.store.run(
      `UPDATE topics SET
         n_reflections = n_reflections + ?,
         n_replies = n_replies + ?,
         last_activity_at = ?
       WHERE id = ?`,
      node.parentId === null ? 1 : 0,
      node.parentId === null ? 0 : 1,
      node.createdAt,
      topicId,
    );
    const view = this.topics.get(topicId);
    if (!view) return;
    view.nodes.push(node);
    view.byId.set(node.id, node);
    if (node.parentId === null) view.topic.reflections++;
    else view.topic.replies++;
    view.topic.lastActivityAt = node.createdAt;
    view.json = null;
  }

  /**
   * Remplace une contribution déjà affichée (texte modifié, coup de cœur, suppression avec rebonds).
   * Les compteurs suivent si son statut a changé.
   */
  replace(topicId: string, node: NodeDTO): void {
    const view = this.topics.get(topicId) ?? this.rebuild(topicId);
    const previous = view?.byId.get(node.id);
    if (!view || !previous) return;
    const delta = (node.status === "published" ? 1 : 0) - (previous.status === "published" ? 1 : 0);
    const at = view.nodes.indexOf(previous);
    if (at !== -1) view.nodes[at] = node;
    view.byId.set(node.id, node);
    view.json = null;
    if (delta !== 0) this.adjust(topicId, view, node.parentId === null, delta);
  }

  /** Retire une contribution sans rebonds de la vue publique. */
  remove(topicId: string, nodeId: string): void {
    const view = this.topics.get(topicId) ?? this.rebuild(topicId);
    const previous = view?.byId.get(nodeId);
    if (!view || !previous) return;
    const at = view.nodes.indexOf(previous);
    if (at !== -1) view.nodes.splice(at, 1);
    view.byId.delete(nodeId);
    view.json = null;
    if (previous.status === "published") this.adjust(topicId, view, previous.parentId === null, -1);
  }

  /** Met les compteurs du sujet à jour après qu'une contribution a quitté ou rejoint les textes publiés. */
  private adjust(topicId: string, view: TopicPublic, isReflection: boolean, delta: number): void {
    if (isReflection) view.topic.reflections = Math.max(0, view.topic.reflections + delta);
    else view.topic.replies = Math.max(0, view.topic.replies + delta);
    // La dernière activité est la date du texte publié le plus récent, comme dans rebuild().
    let lastActivityAt: number | null = null;
    for (const node of view.nodes) {
      if (node.status === "published" && (lastActivityAt === null || node.createdAt > lastActivityAt)) {
        lastActivityAt = node.createdAt;
      }
    }
    view.topic.lastActivityAt = lastActivityAt;
    this.store.run(
      "UPDATE topics SET n_reflections = ?, n_replies = ?, last_activity_at = ? WHERE id = ?",
      view.topic.reflections,
      view.topic.replies,
      lastActivityAt,
      topicId,
    );
  }

  setHearts(topicId: string, nodeId: string, hearts: number): void {
    const view = this.topics.get(topicId);
    const node = view?.byId.get(nodeId);
    if (!view || !node) return;
    node.hearts = hearts;
    view.json = null;
  }

  drop(topicId: string): void {
    this.topics.delete(topicId);
  }

  clear(): void {
    this.topics.clear();
  }
}
