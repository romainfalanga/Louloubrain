import { describe, expect, it } from "vitest";
import { ancestorsOf, buildIndex, subtreeIds } from "../../src/shared/tree";
import type { NodeDTO, NodeStatus } from "../../src/shared/types";

let clock = 0;
function node(id: string, parentId: string | null, status: NodeStatus = "published"): NodeDTO {
  clock += 1;
  return {
    id,
    parentId,
    author: { id: "u1", pseudo: "Mina", role: "member" },
    body: `Texte ${id}`,
    anchor: null,
    status,
    featured: false,
    hearts: 0,
    createdAt: clock,
    editedAt: null,
  };
}

/**
 * a ─ b ─ d
 *   └ c (masqué) ─ e
 * f
 */
const nodes = [node("a", null), node("b", "a"), node("c", "a", "hidden"), node("d", "b"), node("e", "c"), node("f", null)];

describe("buildIndex", () => {
  const index = buildIndex(nodes);

  it("range les enfants sous leur parent, du plus ancien au plus récent", () => {
    expect(index.children.get(null)?.map((entry) => entry.id)).toEqual(["a", "f"]);
    expect(index.children.get("a")?.map((entry) => entry.id)).toEqual(["b", "c"]);
    expect(index.children.get("f")).toBeUndefined();
  });

  it("compte les rebonds publiés à tous les niveaux", () => {
    // b, d et e sont publiés ; c est masqué et ne compte pas lui-même.
    expect(index.descendants.get("a")).toBe(3);
    expect(index.descendants.get("b")).toBe(1);
    expect(index.descendants.get("f")).toBe(0);
  });

  it("garde l'ordre d'écriture même si les contributions arrivent dans le désordre", () => {
    const shuffled = buildIndex([...nodes].reverse());
    expect(shuffled.children.get(null)?.map((entry) => entry.id)).toEqual(["a", "f"]);
    expect(shuffled.children.get("a")?.map((entry) => entry.id)).toEqual(["b", "c"]);
  });

  it("laisse de côté une contribution dont le parent est inconnu", () => {
    const orphaned = buildIndex([node("x", "inconnu"), node("y", null)]);
    expect(orphaned.children.get(null)?.map((entry) => entry.id)).toEqual(["y"]);
    expect(orphaned.children.get("inconnu")).toBeUndefined();
    expect(orphaned.byId.has("x")).toBe(true);
  });

  it("ne garde qu'une version d'une contribution reçue deux fois", () => {
    const twice = buildIndex([node("z", null), { ...node("z", null), body: "Version récente" }]);
    expect(twice.children.get(null)).toHaveLength(1);
    expect(twice.byId.get("z")?.body).toBe("Version récente");
  });
});

describe("ancestorsOf", () => {
  const index = buildIndex(nodes);

  it("remonte de la réflexion d'origine au parent direct", () => {
    expect(ancestorsOf(index, "d").map((entry) => entry.id)).toEqual(["a", "b"]);
    expect(ancestorsOf(index, "a")).toEqual([]);
    expect(ancestorsOf(index, "inconnu")).toEqual([]);
  });

  it("ne tourne pas en rond sur des données incohérentes", () => {
    const loop = buildIndex([node("p", "q"), node("q", "p")]);
    expect(ancestorsOf(loop, "p").length).toBeLessThanOrEqual(2);
  });
});

describe("subtreeIds", () => {
  it("liste une contribution et tout ce qui en découle", () => {
    const index = buildIndex(nodes);
    expect(subtreeIds(index, "a").sort()).toEqual(["a", "b", "c", "d", "e"]);
    expect(subtreeIds(index, "f")).toEqual(["f"]);
  });
});
