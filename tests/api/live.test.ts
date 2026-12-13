import { exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import type { LiveEvent, NodeDTO } from "../../src/shared/types";
import { admin, member, ORIGIN, topic, type Account } from "./helpers";

/** Ouvre la connexion en direct d'un sujet et collecte les événements reçus. */
async function listen(slug: string, who?: Account, origin = ORIGIN) {
  const headers: Record<string, string> = { Upgrade: "websocket", Origin: origin, "CF-Connecting-IP": "10.9.9.9" };
  if (who?.browser.cookie) headers.Cookie = who.browser.cookie;
  const response = await exports.default.fetch(new Request(`${ORIGIN}/api/live?topic=${slug}`, { headers }));
  const socket = response.webSocket;
  const events: LiveEvent[] = [];
  const raw: string[] = [];
  if (socket) {
    socket.accept();
    socket.addEventListener("message", (message) => {
      raw.push(String(message.data));
      if (message.data !== "pong") events.push(JSON.parse(String(message.data)) as LiveEvent);
    });
  }
  const until = async (test: (events: LiveEvent[]) => boolean, label: string) => {
    for (let waited = 0; waited < 5000; waited += 20) {
      if (test(events)) return;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    throw new Error(`événement attendu non reçu : ${label} — reçus : ${JSON.stringify(events)}`);
  };
  return { status: response.status, socket, events, raw, until };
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
