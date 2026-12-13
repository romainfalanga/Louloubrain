import { evictDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import type { NodeDTO, TopicResponse } from "../../src/shared/types";
import { admin, Browser, member, topic, type Account } from "./helpers";

async function post(who: Account, slug: string, body: string, parentId: string | null = null): Promise<NodeDTO> {
  const reply = await who.browser.post<NodeDTO>(`/api/topics/${slug}/nodes`, { body, parentId });
  expect(reply.status, JSON.stringify(reply.data)).toBe(200);
  return reply.data;
}

/** Redémarre la base : tout ce qu'elle gardait en mémoire est perdu, seules les données enregistrées restent. */
async function restartDatabase(): Promise<void> {
  await evictDurableObject(env.DB.get(env.DB.idFromName("main")));
}

describe("vue en mémoire d'un sujet", () => {
  it("reste identique à ce que la base recalcule après un redémarrage", async () => {
    const owner = await admin();
    const alice = await member();
    const bob = await member();
    const chloe = await member();
    const subject = await topic(owner);
    const read = async () => (await new Browser().get<TopicResponse>(`/api/topics/${subject.slug}`)).data.snapshot;

    // Une suite d'opérations de toutes sortes, chacune appliquée à la vue en mémoire sans relire la base.
    const a = await post(alice, subject.slug, "Réflexion A.");
    const b = await post(bob, subject.slug, "Réflexion B.");
    const a1 = await post(bob, subject.slug, "Rebond A1.", a.id);
    const a2 = await post(chloe, subject.slug, "Rebond A2.", a.id);
    const a11 = await post(alice, subject.slug, "Rebond A1.1.", a1.id);
    const b1 = await post(chloe, subject.slug, "Rebond B1.", b.id);
    await bob.browser.patch(`/api/nodes/${a2.id}`, { body: "Tentative refusée." });
    await chloe.browser.patch(`/api/nodes/${a2.id}`, { body: "Rebond A2, corrigé." });
    await alice.browser.post(`/api/nodes/${b.id}/heart`, { on: true });
    await chloe.browser.post(`/api/nodes/${b.id}/heart`, { on: true });
    await chloe.browser.post(`/api/nodes/${b.id}/heart`, { on: false });
    await owner.browser.post(`/api/nodes/${a.id}/moderate`, { action: "feature" });
    await bob.browser.delete(`/api/nodes/${a1.id}`); // garde une coquille : A1.1 en dépend
    await alice.browser.delete(`/api/nodes/${a11.id}`); // emporte la coquille de A1
    await owner.browser.post(`/api/nodes/${b1.id}/moderate`, { action: "hide" });
    await bob.browser.delete(`/api/nodes/${b.id}`); // B devient une coquille, sa branche est masquée
    await owner.browser.post(`/api/nodes/${b1.id}/moderate`, { action: "publish" });
    // La dernière opération retire le texte le plus récent : la date de dernière activité doit reculer.
    const c = await post(chloe, subject.slug, "Réflexion C.");
    await chloe.browser.delete(`/api/nodes/${c.id}`);

    const before = await read();
    expect(before.nodes.map((node) => node.id)).toEqual([a.id, b.id, a2.id, b1.id]);
    expect(before.topic).toMatchObject({ reflections: 1, replies: 2 });
    expect(before.topic.lastActivityAt).toBe(b1.createdAt);

    await restartDatabase();
    const after = await read();
    expect(after).toEqual(before);

    const listed = (await new Browser().get("/api/topics")).data.topics.find((t: { id: string }) => t.id === subject.id);
    expect(listed).toMatchObject({ reflections: 1, replies: 2, lastActivityAt: before.topic.lastActivityAt });
  });

  it("garde les sessions et les comptes après un redémarrage", async () => {
    const alice = await member();
    await restartDatabase();
    expect((await alice.browser.get("/api/session")).data.user.id).toBe(alice.id);
  });
});
