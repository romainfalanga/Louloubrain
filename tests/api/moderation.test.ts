import { describe, expect, it } from "vitest";
import type { AdminOverview, NodeDTO, SessionDTO, TopicResponse } from "../../src/shared/types";
import { admin, Browser, member, topic, type Account } from "./helpers";

async function load(who: Account | Browser, slug: string): Promise<TopicResponse> {
  const browser = who instanceof Browser ? who : who.browser;
  const reply = await browser.get<TopicResponse>(`/api/topics/${slug}`);
  expect(reply.status).toBe(200);
  return reply.data;
}

async function post(who: Account, slug: string, body: string, parentId: string | null = null): Promise<NodeDTO> {
  const reply = await who.browser.post<NodeDTO>(`/api/topics/${slug}/nodes`, { body, parentId });
  expect(reply.status, JSON.stringify(reply.data)).toBe(200);
  return reply.data;
}

const ids = (nodes: NodeDTO[]) => nodes.map((node) => node.id);

async function moderator(owner: Account): Promise<Account> {
  const account = await member("Modo");
  const promoted = await owner.browser.patch(`/api/admin/users/${account.id}`, { role: "moderator" });
  expect(promoted.status).toBe(200);
  return account;
}

describe("validation avant publication", () => {
  it("garde les contributions en attente jusqu'à leur validation", async () => {
    const owner = await admin();
    const alice = await member();
    const bob = await member();
    const subject = await topic(owner, { premoderated: true });

    const pending = await post(alice, subject.slug, "Un texte qui attend d'être relu.");
    expect(pending.status).toBe("pending");

    // Les autres ne le voient pas. Son autrice, si. L'équipe aussi.
    expect((await load(bob, subject.slug)).snapshot.nodes).toEqual([]);
    expect(ids((await load(alice, subject.slug)).mine.nodes)).toEqual([pending.id]);
    const staffView = await load(owner, subject.slug);
    expect(staffView.snapshot.nodes).toEqual([]);
    expect(ids(staffView.mine.staffNodes)).toEqual([pending.id]);
    expect((await load(bob, subject.slug)).mine.staffNodes).toEqual([]);

    // On ne peut ni soutenir ni rebondir sur un texte qui n'est pas publié.
    expect((await bob.browser.post(`/api/nodes/${pending.id}/heart`, { on: true })).status).toBe(404);
    expect((await bob.browser.post(`/api/topics/${subject.slug}/nodes`, { body: "Je rebondis.", parentId: pending.id })).status).toBe(404);

    const overview = (await owner.browser.get<AdminOverview>("/api/admin/overview")).data;
    expect(overview.pending.map((item) => item.node.id)).toContain(pending.id);
    expect(overview.stats.pending).toBeGreaterThanOrEqual(1);

    expect((await bob.browser.post(`/api/nodes/${pending.id}/moderate`, { action: "publish" })).status).toBe(403);
    expect((await owner.browser.post(`/api/nodes/${pending.id}/moderate`, { action: "publish" })).status).toBe(200);

    const after = await load(bob, subject.slug);
    expect(ids(after.snapshot.nodes)).toEqual([pending.id]);
    expect(after.snapshot.topic.reflections).toBe(1);
    expect((await load(alice, subject.slug)).mine.nodes).toEqual([]);

    // Les textes de l'équipe passent directement.
    expect((await post(owner, subject.slug, "Un mot de l'équipe.")).status).toBe("published");

    // Un texte modifié repasse par la validation.
    const edited = await alice.browser.patch<NodeDTO>(`/api/nodes/${pending.id}`, { body: "Un texte relu, puis modifié." });
    expect(edited.data.status).toBe("pending");
    expect(ids((await load(bob, subject.slug)).snapshot.nodes)).not.toContain(pending.id);
  });
});

describe("signalements", () => {
  it("arrivent à l'équipe, qui peut les classer ou masquer la contribution", async () => {
    const owner = await admin();
    const alice = await member();
    const bob = await member();
    const chloe = await member();
    const subject = await topic(owner);
    const root = await post(alice, subject.slug, "Un texte qui va être signalé.");
    const child = await post(bob, subject.slug, "Un rebond tout à fait correct.", root.id);
    const other = await post(alice, subject.slug, "Un autre texte signalé à tort.");

    expect((await alice.browser.post(`/api/nodes/${root.id}/report`, { reason: "Je me signale." })).status).toBe(400);
    expect((await bob.browser.post(`/api/nodes/${root.id}/report`, { reason: "Hors sujet et agressif." })).status).toBe(200);
    expect((await bob.browser.post(`/api/nodes/${root.id}/report`, { reason: "Encore moi." })).status).toBe(200);
    expect((await chloe.browser.post(`/api/nodes/${root.id}/report`, {})).status).toBe(200);
    expect((await chloe.browser.post(`/api/nodes/${other.id}/report`, { reason: "Pas d'accord." })).status).toBe(200);
    expect((await load(bob, subject.slug)).mine.reported).toEqual([root.id]);

    expect((await bob.browser.get("/api/admin/overview")).status).toBe(403);
    let overview = (await owner.browser.get<AdminOverview>("/api/admin/overview")).data;
    const item = overview.reports.find((report) => report.node.id === root.id)!;
    expect(item.reports).toHaveLength(2);
    expect(item.reports.map((report) => report.reason)).toContain("Hors sujet et agressif.");
    expect(item.topic.slug).toBe(subject.slug);

    // L'équipe voit dès son arrivée sur le site qu'il y a quelque chose à regarder. Les membres, non.
    const before = (await owner.browser.get<SessionDTO>("/api/session")).data.user!.todo;
    expect(before).toBeGreaterThanOrEqual(2);
    expect((await bob.browser.get<SessionDTO>("/api/session")).data.user!.todo).toBe(0);

    // Classer sans suite : le texte reste en ligne.
    expect((await owner.browser.post(`/api/admin/reports/${other.id}/resolve`)).status).toBe(200);
    expect((await owner.browser.get<SessionDTO>("/api/session")).data.user!.todo).toBe(before - 1);
    // Masquer : le texte et tout ce qui en découle disparaissent pour le public.
    expect((await owner.browser.post(`/api/nodes/${root.id}/moderate`, { action: "hide" })).status).toBe(200);

    overview = (await owner.browser.get<AdminOverview>("/api/admin/overview")).data;
    expect(overview.reports.map((report) => report.node.id)).not.toContain(root.id);
    expect(overview.reports.map((report) => report.node.id)).not.toContain(other.id);
    expect(overview.hidden.map((entry) => entry.node.id)).toContain(root.id);

    let view = await load(chloe, subject.slug);
    expect(ids(view.snapshot.nodes)).toEqual([other.id]);
    expect(view.snapshot.topic).toMatchObject({ reflections: 1, replies: 0 });
    expect(ids((await load(alice, subject.slug)).mine.nodes)).toEqual([root.id]);
    expect(ids((await load(owner, subject.slug)).mine.staffNodes)).toEqual([root.id]);
    expect((await alice.browser.patch(`/api/nodes/${root.id}`, { body: "Je tente de le réécrire." })).status).toBe(403);
    expect((await bob.browser.post(`/api/nodes/${child.id}/heart`, { on: true })).status).toBe(404);

    // Republier : la branche entière revient.
    expect((await owner.browser.post(`/api/nodes/${root.id}/moderate`, { action: "publish" })).status).toBe(200);
    view = await load(chloe, subject.slug);
    expect(ids(view.snapshot.nodes)).toEqual([root.id, child.id, other.id]);
    expect(view.snapshot.topic).toMatchObject({ reflections: 2, replies: 1 });
  });
});

describe("coups de cœur", () => {
  it("sont attribués par l'équipe", async () => {
    const owner = await admin();
    const alice = await member();
    const subject = await topic(owner);
    const root = await post(alice, subject.slug, "Une idée remarquable.");

    expect((await alice.browser.post(`/api/nodes/${root.id}/moderate`, { action: "feature" })).status).toBe(403);
    expect((await owner.browser.post(`/api/nodes/${root.id}/moderate`, { action: "feature" })).status).toBe(200);
    expect((await load(alice, subject.slug)).snapshot.nodes[0]!.featured).toBe(true);
    expect((await owner.browser.post(`/api/nodes/${root.id}/moderate`, { action: "unfeature" })).status).toBe(200);
    expect((await load(alice, subject.slug)).snapshot.nodes[0]!.featured).toBe(false);
  });
});

describe("équipe et membres", () => {
  it("donne à la modération ses pouvoirs, sans ceux de l'administration", async () => {
    const owner = await admin();
    const modo = await moderator(owner);
    const alice = await member();
    const subject = await topic(owner);
    const root = await post(alice, subject.slug, "Un texte à modérer.");

    expect((await load(alice, subject.slug)).snapshot.nodes[0]!.author!.role).toBe("member");
    const modoPost = await post(modo, subject.slug, "Un mot de la modération.");
    expect(modoPost.author!.role).toBe("moderator");

    expect((await modo.browser.post(`/api/nodes/${root.id}/moderate`, { action: "hide" })).status).toBe(200);
    expect((await modo.browser.get("/api/admin/overview")).status).toBe(200);
    expect((await modo.browser.post("/api/topics", { title: "Sujet de modo", intro: "" })).status).toBe(403);
    expect((await modo.browser.get("/api/admin/settings")).status).toBe(403);
    expect((await modo.browser.patch(`/api/admin/users/${alice.id}`, { role: "moderator" })).status).toBe(403);
    expect((await modo.browser.patch(`/api/admin/users/${owner.id}`, { status: "banned" })).status).toBe(403);
    expect((await modo.browser.delete(`/api/topics/${subject.id}`)).status).toBe(403);

    // La modération voit les membres, mais pas leurs adresses e-mail.
    const seenByModo = (await modo.browser.get(`/api/admin/users?q=${alice.pseudo}`)).data;
    expect(seenByModo.users).toHaveLength(1);
    expect(seenByModo.users[0].email).toBeNull();
    const seenByAdmin = (await owner.browser.get(`/api/admin/users?q=${alice.pseudo}`)).data;
    expect(seenByAdmin.users[0]).toMatchObject({ email: alice.email, contributions: 1 });
    expect((await alice.browser.get("/api/admin/users")).status).toBe(403);

    const page = (await owner.browser.get("/api/admin/users")).data;
    expect(page.total).toBeGreaterThanOrEqual(3);
    expect(page.users.length).toBeGreaterThanOrEqual(3);
  });

  it("protège le dernier compte administrateur", async () => {
    const owner = await admin();
    expect((await owner.browser.patch(`/api/admin/users/${owner.id}`, { role: "member" })).status).toBe(400);
    expect((await owner.browser.post("/api/auth/delete", { key: owner.key })).status).toBe(409);
    expect((await owner.browser.get("/api/session")).data.user.role).toBe("admin");
  });

  it("suspend un compte, ferme ses sessions et masque ses contributions sur demande", async () => {
    const owner = await admin();
    const troll = await member("Troll");
    const bob = await member();
    const subject = await topic(owner);
    const first = await post(troll, subject.slug, "Premier message pénible.");
    const reply = await post(bob, subject.slug, "Une réponse polie.", first.id);
    const second = await post(troll, subject.slug, "Second message pénible.");
    const kept = await post(bob, subject.slug, "Un texte sans rapport.");

    const banned = await owner.browser.patch(`/api/admin/users/${troll.id}`, { status: "banned", hideContent: true });
    expect(banned.status).toBe(200);
    expect(banned.data.status).toBe("banned");

    expect((await troll.browser.get("/api/session")).data.user).toBeNull();
    expect((await new Browser().post("/api/auth/login", { email: troll.email, key: troll.key })).status).toBe(403);
    const view = await load(bob, subject.slug);
    expect(ids(view.snapshot.nodes)).toEqual([kept.id]);
    expect(ids(view.snapshot.nodes)).not.toContain(reply.id);
    expect(ids(view.snapshot.nodes)).not.toContain(second.id);

    const restored = await owner.browser.patch(`/api/admin/users/${troll.id}`, { status: "active" });
    expect(restored.data.status).toBe("active");
    expect((await new Browser().post("/api/auth/login", { email: troll.email, key: troll.key })).status).toBe(200);
  });
});

describe("suppression d'un sujet", () => {
  it("emporte ses contributions", async () => {
    const owner = await admin();
    const alice = await member();
    const subject = await topic(owner);
    const root = await post(alice, subject.slug, "Un texte dans un sujet éphémère.");
    await owner.browser.post(`/api/nodes/${root.id}/heart`, { on: true });

    expect((await alice.browser.delete(`/api/topics/${subject.id}`)).status).toBe(403);
    expect((await owner.browser.delete(`/api/topics/${subject.id}`)).status).toBe(200);
    expect((await alice.browser.get(`/api/topics/${subject.slug}`)).status).toBe(404);
    expect((await alice.browser.post(`/api/nodes/${root.id}/heart`, { on: true })).status).toBe(404);
    const activity = (await alice.browser.get("/api/me/activity")).data;
    expect(activity.contributions.map((c: { id: string }) => c.id)).not.toContain(root.id);
  });
});

describe("image de profil du site", () => {
  // Plus petite image PNG valide : un pixel transparent.
  const PNG =
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";

  it("s'envoie depuis l'admin et se sert avec une adresse qui change à chaque image", async () => {
    const owner = await admin();
    const alice = await member();

    expect((await alice.browser.put("/api/admin/avatar", { data: PNG })).status).toBe(403);
    const notImage = await owner.browser.put("/api/admin/avatar", { data: btoa("<svg onload=alert(1)>") });
    expect(notImage.status).toBe(400);

    const saved = await owner.browser.put("/api/admin/avatar", { data: PNG });
    expect(saved.status).toBe(200);
    const url: string = saved.data.avatarUrl;
    expect(url).toMatch(/^\/api\/avatar\?v=\w+$/);
    expect((await new Browser().get("/api/session")).data.site.avatarUrl).toBe(url);

    const image = await new Browser().request("GET", url);
    expect(image.status).toBe(200);
    expect(image.headers.get("Content-Type")).toBe("image/png");
    expect(image.headers.get("Cache-Control")).toContain("immutable");

    expect((await owner.browser.delete("/api/admin/avatar")).status).toBe(200);
    expect((await new Browser().get("/api/session")).data.site.avatarUrl).toBe("");
    expect((await new Browser().request("GET", "/api/avatar")).status).toBe(404);
  });
});
