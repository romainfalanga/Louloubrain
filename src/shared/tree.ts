/** Parcours de l'arborescence d'un sujet. */
import type { NodeDTO } from "./types";

export interface TreeIndex {
  byId: Map<string, NodeDTO>;
  /** Enfants directs, du plus ancien au plus récent. La clé null désigne les réflexions du sujet. */
  children: Map<string | null, NodeDTO[]>;
  /** Nombre de rebonds publiés sous chaque contribution, à tous les niveaux. */
  descendants: Map<string, number>;
}

export function buildIndex(nodes: Iterable<NodeDTO>): TreeIndex {
  const byId = new Map<string, NodeDTO>();
  for (const node of nodes) byId.set(node.id, node);

  const children = new Map<string | null, NodeDTO[]>();
  for (const node of byId.values()) {
    // Une contribution dont le parent est introuvable n'est pas affichable.
    if (node.parentId !== null && !byId.has(node.parentId)) continue;
    const list = children.get(node.parentId);
    if (list) list.push(node);
    else children.set(node.parentId, [node]);
  }
  for (const list of children.values()) list.sort((a, b) => a.createdAt - b.createdAt || (a.id < b.id ? -1 : 1));

  const descendants = new Map<string, number>();
  const count = (id: string): number => {
    let total = 0;
    for (const child of children.get(id) ?? []) {
      total += (child.status === "published" ? 1 : 0) + count(child.id);
    }
    descendants.set(id, total);
    return total;
  };
  for (const root of children.get(null) ?? []) count(root.id);

  return { byId, children, descendants };
}

/** Chaîne des parents, de la réflexion d'origine jusqu'au parent direct. */
export function ancestorsOf(index: TreeIndex, id: string): NodeDTO[] {
  const chain: NodeDTO[] = [];
  let current = index.byId.get(id);
  const seen = new Set<string>();
  while (current && current.parentId !== null && !seen.has(current.parentId)) {
    seen.add(current.parentId);
    const parent = index.byId.get(current.parentId);
    if (!parent) break;
    chain.unshift(parent);
    current = parent;
  }
  return chain;
}

/** Identifiants d'une contribution et de tout ce qui en découle. */
export function subtreeIds(index: TreeIndex, id: string): string[] {
  const ids: string[] = [];
  const walk = (current: string) => {
    ids.push(current);
    for (const child of index.children.get(current) ?? []) walk(child.id);
  };
  walk(id);
  return ids;
}
