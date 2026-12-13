import { exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import type { LiveEvent, LiveMessage, NodeDTO, TopicResponse } from "../../src/shared/types";
import { admin, member, ORIGIN, topic, type Account } from "./helpers";

/** Ouvre la connexion en direct d'un sujet et collecte les événements reçus. */
async function listen(slug: string, who?: Account, origin = ORIGIN) {
  const headers: Record<string, string> = { Upgrade: "websocket", Origin: origin, "CF-Connecting-IP": "10.9.9.9" };
  if (who?.browser.cookie) headers.Cookie = who.browser.cookie;
  const response = await exports.default.fetch(new Request(`${ORIGIN}/api/live?topic=${slug}`, { headers }));
  const socket = response.webSocket;
  /** Événements reçus, chacun avec son numéro d'ordre s'il en porte un. Le message d'accueil est mis à part. */
  const events: (LiveEvent & { seq?: number })[] = [];
  const hellos: number[] = [];
  const raw: string[] = [];
  if (socket) {
    socket.accept();
    socket.addEventListener("message", (message) => {
      raw.push(String(message.data));
      if (message.data === "pong") return;
      const parsed = JSON.parse(String(message.data)) as LiveMessage;
      if (parsed.t === "hello") hellos.push(parsed.seq);
      else events.push(parsed);
    });
  }
  const until = async (test: (events: (LiveEvent & { seq?: number })[]) => boolean, label: string) => {
    for (let waited = 0; waited < 5000; waited += 20) {
      if (test(events)) return;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    throw new Error(`événement attendu non reçu : ${label} — reçus : ${JSON.stringify(events)}`);
  };
  return { status: response.status, socket, events, hellos, raw, until };
}

describe("direct", () => {
  it("pousse les nouvelles contributions, les soutiens et les suppressions à qui lit le sujet", async () => {
    const owner = await admin();
    const alice = await member();
    const subject = await topic(owner);
    const elsewhere = await topic(owner);
    const live = await listen(subject.slug);
    const other = await listen(elsewhere.slug);
    expect(live.status).toBe(101);

    const created = await alice.browser.post<NodeDTO>(`/api/topics/${subject.slug}/nodes`, { body: "Un texte poussé en direct." });
    await live.until((events) => events.some((event) => event.t === "node" && event.node.id === created.data.id), "node");

    await owner.browser.post(`/api/nodes/${created.data.id}/heart`, { on: true });
    await live.until((events) => events.some((event) => event.t === "hearts" && event.id === created.data.id && event.hearts === 1), "hearts");

    await owner.browser.post(`/api/nodes/${created.data.id}/moderate`, { action: "feature" });
    await live.until((events) => events.some((event) => event.t === "node" && event.node.featured), "feature");

    await alice.browser.delete(`/api/nodes/${created.data.id}`);
    await live.until((events) => events.some((event) => event.t === "gone" && event.id === created.data.id), "gone");

    await owner.browser.patch(`/api/topics/${subject.id}`, { status: "closed" });
    await live.until((events) => events.some((event) => event.t === "topic" && event.topic.status === "closed"), "topic");

    // Le nombre de personnes présentes est annoncé avec un léger différé.
    await live.until((events) => events.some((event) => event.t === "online" && event.n >= 1), "online");

    // Rien de tout cela n'est parvenu à qui lit un autre sujet.
    expect(other.events.filter((event) => event.t !== "online")).toEqual([]);

    // Un ping reçoit son pong.
    live.socket!.send("ping");
    for (let waited = 0; waited < 2000 && !live.raw.includes("pong"); waited += 20) {
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    expect(live.raw).toContain("pong");
    live.socket!.close(1000, "fin du test");
    other.socket!.close(1000, "fin du test");
  });

  it("ne diffuse pas une contribution en attente de validation", async () => {
    const owner = await admin();
    const alice = await member();
    const subject = await topic(owner, { premoderated: true });
    const live = await listen(subject.slug);

    const pending = await alice.browser.post<NodeDTO>(`/api/topics/${subject.slug}/nodes`, { body: "En attente de relecture." });
    expect(pending.data.status).toBe("pending");
    await owner.browser.post(`/api/nodes/${pending.data.id}/moderate`, { action: "publish" });
    await live.until((events) => events.some((event) => event.t === "reload"), "reload");
    expect(live.events.some((event) => event.t === "node")).toBe(false);
    live.socket!.close(1000, "fin du test");
  });

  it("compte les personnes présentes et suit les départs", async () => {
    const owner = await admin();
    const subject = await topic(owner);
    const first = await listen(subject.slug);
    const second = await listen(subject.slug);

    await first.until((events) => events.some((event) => event.t === "online" && event.n === 2), "deux personnes");
    const loaded = await owner.browser.get<{ online: number }>(`/api/topics/${subject.slug}`);
    expect(loaded.data.online).toBe(2);

    second.socket!.close(1000, "départ");
    await first.until((events) => events.at(-1)?.t === "online" && (events.at(-1) as { n: number }).n === 1, "une personne");
    const after = await owner.browser.get<{ online: number }>(`/api/topics/${subject.slug}`);
    expect(after.data.online).toBe(1);
    first.socket!.close(1000, "fin du test");
    // Chaque annonce part avec un différé de quelques secondes : le test en attend deux.
  }, 20_000);

  it("numérote les changements d'un sujet sans trou, et dit où il en est à l'ouverture", async () => {
    const owner = await admin();
    const alice = await member();
    const subject = await topic(owner);
    const elsewhere = await topic(owner);
    const seqOf = async (slug: string) => (await owner.browser.get<TopicResponse>(`/api/topics/${slug}`)).data.seq;
    expect(await seqOf(subject.slug)).toBe(0);

    const early = await listen(subject.slug);
    await early.until(() => early.hellos.length === 1, "accueil");
    expect(early.hellos).toEqual([0]);

    const created = await alice.browser.post<NodeDTO>(`/api/topics/${subject.slug}/nodes`, { body: "Premier changement." });
    await owner.browser.post(`/api/nodes/${created.data.id}/heart`, { on: true });
    await owner.browser.post(`/api/nodes/${created.data.id}/moderate`, { action: "feature" });
    await owner.browser.post(`/api/nodes/${created.data.id}/moderate`, { action: "hide" });
    await owner.browser.post(`/api/nodes/${created.data.id}/moderate`, { action: "publish" });
    await owner.browser.patch(`/api/topics/${subject.id}`, { title: "Un titre retouché pour le test" });
    await early.until((events) => events.some((event) => event.t === "topic"), "topic");

    const numbered = early.events.filter((event) => event.t !== "online");
    expect(numbered.map((event) => event.t)).toEqual(["node", "hearts", "node", "gone", "reload", "topic"]);
    expect(numbered.map((event) => event.seq)).toEqual([1, 2, 3, 4, 5, 6]);
    // Le nombre de personnes présentes ne compte pas comme un changement du sujet.
    expect(early.events.filter((event) => event.t === "online").every((event) => event.seq === undefined)).toBe(true);

    // L'état chargé et une connexion ouverte maintenant annoncent le même numéro.
    expect(await seqOf(subject.slug)).toBe(6);
    const late = await listen(subject.slug);
    await late.until(() => late.hellos.length === 1, "accueil tardif");
    expect(late.hellos).toEqual([6]);
    // Un refus ne consomme pas de numéro, et chaque sujet a sa propre numérotation.
    expect((await alice.browser.post(`/api/nodes/${created.data.id}/moderate`, { action: "hide" })).status).toBe(403);
    expect(await seqOf(subject.slug)).toBe(6);
    expect(await seqOf(elsewhere.slug)).toBe(0);

    early.socket!.close(1000, "fin du test");
    late.socket!.close(1000, "fin du test");
  });

  it("refuse un sujet inconnu, un brouillon pour le public et une page d'un autre site", async () => {
    const owner = await admin();
    const alice = await member();
    const draft = await topic(owner, { status: "draft" });
    const open = await topic(owner);

    expect((await listen("sujet-inexistant")).status).toBe(404);
    expect((await listen(draft.slug, alice)).status).toBe(404);
    const staff = await listen(draft.slug, owner);
    expect(staff.status).toBe(101);
    staff.socket!.close(1000, "fin du test");
    expect((await listen(open.slug, alice, "https://ailleurs.test")).status).toBe(403);
  });
});
