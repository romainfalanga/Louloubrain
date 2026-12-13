import { describe, expect, it } from "vitest";
import type { NodeDTO, TopicResponse } from "../../src/shared/types";
import { admin, Browser, member, tick, topic, unique, type Account } from "./helpers";

async function load(who: Account | Browser, slug: string): Promise<TopicResponse> {
  const browser = who instanceof Browser ? who : who.browser;
  const reply = await browser.get<TopicResponse>(`/api/topics/${slug}`);
  expect(reply.status).toBe(200);
  return reply.data;
}

async function post(
  who: Account,
  slug: string,
  body: string,
  parentId: string | null = null,
  anchor: { start: number; end: number; quote: string } | null = null,
): Promise<NodeDTO> {
  const reply = await who.browser.post<NodeDTO>(`/api/topics/${slug}/nodes`, { body, parentId, anchor });
  expect(reply.status, JSON.stringify(reply.data)).toBe(200);
  return reply.data;
}

describe("sujets", () => {
  it("ne peuvent être créés que par l'administration", async () => {
    const someone = await member();
    const refused = await someone.browser.post("/api/topics", { title: "Un sujet pirate", intro: "", status: "open" });
    expect(refused.status).toBe(403);
    const anonymous = await new Browser().post("/api/topics", { title: "Un sujet anonyme", intro: "", status: "open" });
    expect(anonymous.status).toBe(401);
  });

  it("ont une adresse lisible, unique et stable", async () => {
    const owner = await admin();
    const title = unique("Faut-il débattre à l'écrit ? ");
    const first = await topic(owner, { title });
    const second = await topic(owner, { title });
    expect(first.slug).toMatch(/^faut-il-debattre-a-l-ecrit-[a-z0-9]+$/);
    expect(second.slug).toBe(`${first.slug}-2`);

    const renamed = await owner.browser.patch(`/api/topics/${first.id}`, { title: "Un tout autre titre" });
    expect(renamed.status).toBe(200);
    expect(renamed.data.slug).toBe(first.slug);
    expect(renamed.data.title).toBe("Un tout autre titre");
  });

  it("restent invisibles tant qu'ils sont en brouillon", async () => {
    const owner = await admin();
    const someone = await member();
    const draft = await topic(owner, { status: "draft" });

    expect((await someone.browser.get(`/api/topics/${draft.slug}`)).status).toBe(404);
    expect((await owner.browser.get(`/api/topics/${draft.slug}`)).status).toBe(200);
    const listed = (await someone.browser.get("/api/topics")).data.topics.map((t: { id: string }) => t.id);
    expect(listed).not.toContain(draft.id);
    const refused = await someone.browser.post(`/api/topics/${draft.slug}/nodes`, { body: "Je passe en douce." });
    expect(refused.status).toBe(404);

    await owner.browser.patch(`/api/topics/${draft.id}`, { status: "open" });
    expect((await someone.browser.get(`/api/topics/${draft.slug}`)).status).toBe(200);
  });

  it("n'acceptent plus rien une fois clos, mais restent lisibles", async () => {
    const owner = await admin();
    const someone = await member();
    const subject = await topic(owner);
    const node = await post(someone, subject.slug, "Une réflexion avant la clôture.");
    await owner.browser.patch(`/api/topics/${subject.id}`, { status: "closed" });

    const refused = await someone.browser.post(`/api/topics/${subject.slug}/nodes`, { body: "Trop tard ?" });
    expect(refused.status).toBe(403);
    const edit = await someone.browser.patch(`/api/nodes/${node.id}`, { body: "Je réécris après coup." });
    expect(edit.status).toBe(403);
    const view = await load(new Browser(), subject.slug);
    expect(view.snapshot.topic.status).toBe("closed");
    expect(view.snapshot.nodes).toHaveLength(1);
  });
});

describe("arborescence de réflexion", () => {
  it("enchaîne une réflexion, un rebond sur un passage et un rebond sur l'ensemble", async () => {
    const owner = await admin();
    const alice = await member("Alice");
    const bob = await member("Bob");
    const chloe = await member("Chloe");
    const subject = await topic(owner);

    const text = "Je pense que le débat écrit laisse plus de temps pour réfléchir.\n\nÀ l'oral, on réagit trop vite.";
    const root = await post(alice, subject.slug, text);
    expect(root).toMatchObject({ parentId: null, anchor: null, status: "published", hearts: 0 });
    expect(root.author).toMatchObject({ id: alice.id, pseudo: alice.pseudo, role: "member" });

    const quote = "plus de temps pour réfléchir";
    const start = text.indexOf(quote);
    const onPassage = await post(bob, subject.slug, "Plus de temps, mais aussi moins de spontanéité.", root.id, {
      start,
      end: start + quote.length,
      quote,
    });
    expect(onPassage.parentId).toBe(root.id);
    expect(onPassage.anchor).toEqual({ start, end: start + quote.length, quote });

    const onWhole = await post(chloe, subject.slug, "Globalement d'accord avec toi.", root.id);
    expect(onWhole.anchor).toBeNull();

    const deeper = await post(alice, subject.slug, "La spontanéité compte, c'est vrai.", onPassage.id, {
      start: 20,
      end: 46,
      quote: "moins de spontanéité",
    });
    // Les positions envoyées étaient fausses : le serveur a retrouvé le passage par sa citation.
    const expectedStart = onPassage.body.indexOf("moins de spontanéité");
    expect(deeper.anchor).toEqual({ start: expectedStart, end: expectedStart + 20, quote: "moins de spontanéité" });

    const view = await load(new Browser(), subject.slug);
    expect(view.snapshot.nodes.map((node) => node.id)).toEqual([root.id, onPassage.id, onWhole.id, deeper.id]);
    expect(view.snapshot.topic).toMatchObject({ reflections: 1, replies: 3 });
    expect(view.snapshot.topic.lastActivityAt).toBe(deeper.createdAt);
    expect(view.mine).toEqual({ hearts: [], reported: [], nodes: [], staffNodes: [] });

    const listed = (await new Browser().get("/api/topics")).data.topics.find((t: { id: string }) => t.id === subject.id);
    expect(listed).toMatchObject({ reflections: 1, replies: 3 });
  });

  it("ancre une réflexion sur un passage de la présentation du sujet", async () => {
    const owner = await admin();
    const alice = await member();
    const intro = "Première idée à discuter.\nDeuxième idée, plus délicate.";
    const subject = await topic(owner, { intro });
    const quote = "Deuxième idée";
    const node = await post(alice, subject.slug, "Je commence par la deuxième.", null, {
      start: intro.indexOf(quote),
      end: intro.indexOf(quote) + quote.length,
      quote,
    });
    expect(node.anchor?.quote).toBe(quote);

    // La présentation change : le passage est retrouvé à sa nouvelle place.
    const moved = await owner.browser.patch(`/api/topics/${subject.id}`, {
      intro: "Un mot d'accueil ajouté au début.\n\n" + intro,
    });
    expect(moved.status).toBe(200);
    let view = await load(alice, subject.slug);
    const anchor = view.snapshot.nodes[0]!.anchor!;
    expect(view.snapshot.topic.intro.slice(anchor.start, anchor.end)).toBe(quote);

    // Le passage disparaît : la citation est gardée, sans position.
    await owner.browser.patch(`/api/topics/${subject.id}`, { intro: "Une présentation entièrement réécrite." });
    view = await load(alice, subject.slug);
    expect(view.snapshot.nodes[0]!.anchor).toEqual({ start: -1, end: -1, quote });
  });

  it("refuse un passage introuvable, un parent inconnu et un texte vide ou trop long", async () => {
    const owner = await admin();
    const alice = await member();
    const subject = await topic(owner);
    const other = await topic(owner);
    const root = await post(alice, subject.slug, "Un texte tout simple.");
    const url = `/api/topics/${subject.slug}/nodes`;

    const ghost = await alice.browser.post(url, {
      body: "Je cite un passage inventé.",
      parentId: root.id,
      anchor: { start: 0, end: 10, quote: "ce passage n'existe pas" },
    });
    expect(ghost.status).toBe(400);
    expect(ghost.data.error.code).toBe("passage_introuvable");

    const wrongTopic = await alice.browser.post(`/api/topics/${other.slug}/nodes`, { body: "Mauvais sujet.", parentId: root.id });
    expect(wrongTopic.status).toBe(404);
    const unknown = await alice.browser.post(url, { body: "Parent inconnu.", parentId: "abcdefABCDEF" });
    expect(unknown.status).toBe(404);
    expect((await alice.browser.post(url, { body: "   \n  " })).status).toBe(400);
    expect((await alice.browser.post(url, { body: "x".repeat(5001) })).status).toBe(400);
    expect((await new Browser().post(url, { body: "Sans compte." })).status).toBe(401);

    // Rien de tout cela n'a laissé de trace.
    expect((await load(alice, subject.slug)).snapshot.nodes).toHaveLength(1);
  });

  it("nettoie le texte reçu sans toucher à son contenu", async () => {
    const owner = await admin();
    const subject = await topic(owner);
    const node = await post(owner, subject.slug, "  Ligne un   \r\n\r\n\r\n\r\nLigne deux\u0000 <b>pas du HTML</b>  ");
    expect(node.body).toBe("Ligne un\n\nLigne deux <b>pas du HTML</b>");
  });

  it("ne crée pas de doublon quand le même texte est envoyé deux fois de suite", async () => {
    const owner = await admin();
    const alice = await member();
    const subject = await topic(owner);
    const first = await post(alice, subject.slug, "Le même texte, envoyé deux fois.");
    const second = await post(alice, subject.slug, "Le même texte, envoyé deux fois.");
    expect(second.id).toBe(first.id);
    expect((await load(alice, subject.slug)).snapshot.nodes).toHaveLength(1);
  });

  it("limite la cadence d'une même personne", async () => {
    const owner = await admin();
    const alice = await member();
    const subject = await topic(owner);
    for (let n = 1; n <= 6; n++) await post(alice, subject.slug, `Contribution numéro ${n}.`);
    const seventh = await alice.browser.post(`/api/topics/${subject.slug}/nodes`, { body: "Et une septième, trop vite." });
    expect(seventh.status).toBe(429);
  });
});

describe("modifier et supprimer", () => {
  it("permet de modifier son texte tant que personne n'a rebondi dessus", async () => {
    const owner = await admin();
    const alice = await member();
    const bob = await member();
    const subject = await topic(owner);
    const root = await post(alice, subject.slug, "Premier jet.");

    expect((await bob.browser.patch(`/api/nodes/${root.id}`, { body: "Je réécris le texte d'une autre." })).status).toBe(403);
    const edited = await alice.browser.patch<NodeDTO>(`/api/nodes/${root.id}`, { body: "Premier jet, corrigé." });
    expect(edited.status).toBe(200);
    expect(edited.data.body).toBe("Premier jet, corrigé.");
    expect(edited.data.editedAt).not.toBeNull();

    await post(bob, subject.slug, "Je rebondis.", root.id);
    const locked = await alice.browser.patch(`/api/nodes/${root.id}`, { body: "Je change tout après coup." });
    expect(locked.status).toBe(409);
    expect(locked.data.error.code).toBe("verrouille");
    expect((await load(bob, subject.slug)).snapshot.nodes[0]!.body).toBe("Premier jet, corrigé.");
  });

  it("laisse l'administration corriger un texte verrouillé en recalant les passages cités", async () => {
    const owner = await admin();
    const alice = await member();
    const bob = await member();
    const subject = await topic(owner);
    const root = await post(alice, subject.slug, "Une question d'abord ? Ensuite la vraie thèse du texte.");
    const quote = "la vraie thèse";
    const start = root.body.indexOf(quote);
    const child = await post(bob, subject.slug, "Je rebondis sur la thèse.", root.id, { start, end: start + quote.length, quote });

    expect((await alice.browser.put(`/api/admin/nodes/${root.id}`, { body: "Ensuite la vraie thèse du texte." })).status).toBe(403);
    const gone = await owner.browser.put(`/api/admin/nodes/${root.id}`, { body: "Un tout autre texte." });
    expect(gone.status).toBe(409);

    const fixed = await owner.browser.put<NodeDTO>(`/api/admin/nodes/${root.id}`, { body: "Ensuite la vraie thèse du texte." });
    expect(fixed.status).toBe(200);
    const nodes = (await load(bob, subject.slug)).snapshot.nodes;
    expect(nodes.find((n) => n.id === root.id)!.body).toBe("Ensuite la vraie thèse du texte.");
    expect(nodes.find((n) => n.id === child.id)!.anchor).toEqual({ start: 8, end: 8 + quote.length, quote });
  });

  it("supprime un texte sans rebond, et garde une coquille vide quand des rebonds en dépendent", async () => {
    const owner = await admin();
    const alice = await member();
    const bob = await member();
    const subject = await topic(owner);
    const root = await post(alice, subject.slug, "Une réflexion que je vais retirer.");
    const child = await post(bob, subject.slug, "Un rebond qui doit survivre.", root.id);
    await bob.browser.post(`/api/nodes/${root.id}/heart`, { on: true });

    expect((await bob.browser.delete(`/api/nodes/${root.id}`)).status).toBe(403);
    expect((await alice.browser.delete(`/api/nodes/${root.id}`)).status).toBe(200);

    let view = await load(bob, subject.slug);
    const shell = view.snapshot.nodes.find((node) => node.id === root.id)!;
    expect(shell).toMatchObject({ status: "deleted", body: "", author: null, hearts: 0 });
    expect(view.snapshot.nodes.find((node) => node.id === child.id)!.body).toBe("Un rebond qui doit survivre.");
    expect(view.snapshot.topic).toMatchObject({ reflections: 0, replies: 1 });
    expect(view.mine.hearts).toEqual([]);

    // Quand le dernier rebond part à son tour, la coquille vide disparaît avec lui.
    expect((await bob.browser.delete(`/api/nodes/${child.id}`)).status).toBe(200);
    view = await load(bob, subject.slug);
    expect(view.snapshot.nodes).toEqual([]);
    expect(view.snapshot.topic).toMatchObject({ reflections: 0, replies: 0 });
  });

  it("retire les contributions d'une personne qui supprime son compte", async () => {
    const owner = await admin();
    const alice = await member();
    const bob = await member();
    const subject = await topic(owner);
    const root = await post(alice, subject.slug, "Un texte d'Alice avec un rebond.");
    const leaf = await post(alice, subject.slug, "Un texte d'Alice sans rebond.");
    const child = await post(bob, subject.slug, "Le rebond de Bob.", root.id);
    await alice.browser.post(`/api/nodes/${child.id}/heart`, { on: true });

    expect((await alice.browser.post("/api/auth/delete", { key: bob.key })).status).toBe(403);
    expect((await alice.browser.post("/api/auth/delete", { key: alice.key })).status).toBe(200);
    expect((await alice.browser.get("/api/session")).data.user).toBeNull();
    expect((await new Browser().post("/api/auth/login", { email: alice.email, key: alice.key })).status).toBe(401);

    const view = await load(bob, subject.slug);
    expect(view.snapshot.nodes.map((node) => node.id)).toEqual([root.id, child.id]);
    expect(view.snapshot.nodes[0]).toMatchObject({ status: "deleted", body: "", author: null });
    expect(view.snapshot.nodes[1]!.hearts).toBe(0);
    expect(view.snapshot.nodes.some((node) => node.id === leaf.id)).toBe(false);
    expect(JSON.stringify(view)).not.toContain(alice.pseudo);
  });
});

describe("soutiens", () => {
  it("comptent une fois par personne et se retirent", async () => {
    const owner = await admin();
    const alice = await member();
    const bob = await member();
    const subject = await topic(owner);
    const root = await post(alice, subject.slug, "Un texte à soutenir.");
    const heart = (who: Account, on: boolean) => who.browser.post(`/api/nodes/${root.id}/heart`, { on });

    expect((await heart(bob, true)).data.hearts).toBe(1);
    expect((await heart(bob, true)).data.hearts).toBe(1);
    expect((await heart(alice, true)).data.hearts).toBe(2);
    expect((await load(bob, subject.slug)).mine.hearts).toEqual([root.id]);
    expect((await heart(bob, false)).data.hearts).toBe(1);
    expect((await heart(bob, false)).data.hearts).toBe(1);
    expect((await load(bob, subject.slug)).snapshot.nodes[0]!.hearts).toBe(1);
    expect((await new Browser().post(`/api/nodes/${root.id}/heart`, { on: true })).status).toBe(401);
  });
});

describe("rebonds reçus", () => {
  it("préviennent l'auteur du texte, et restent nouveaux tant qu'il ne les a pas vus", async () => {
    const owner = await admin();
    const alice = await member();
    const bob = await member();
    const subject = await topic(owner);
    const text = "Une idée d'Alice sur laquelle rebondir.";
    const root = await post(alice, subject.slug, text);
    await post(alice, subject.slug, "Alice se répond à elle-même.", root.id);
    expect((await alice.browser.get("/api/session")).data.user.unread).toBe(0);

    const reply = await post(bob, subject.slug, "Bob rebondit sur l'idée.", root.id, { start: 4, end: 16, quote: "idée d'Alice" });
    expect((await alice.browser.get("/api/session")).data.user.unread).toBe(1);
    expect((await bob.browser.get("/api/session")).data.user.unread).toBe(0);

    const activity = (await alice.browser.get("/api/me/activity")).data;
    expect(activity.received).toHaveLength(1);
    expect(activity.received[0]).toMatchObject({
      id: reply.id,
      fresh: true,
      quote: "idée d'Alice",
      excerpt: "Bob rebondit sur l'idée.",
      topic: { slug: subject.slug },
    });
    expect(activity.received[0].author.pseudo).toBe(bob.pseudo);
    expect(activity.contributions.map((c: { id: string }) => c.id)).toContain(root.id);
    expect(activity.contributions.find((c: { id: string }) => c.id === root.id).rebounds).toBe(2);

    // Lire la liste ne change rien : la relire tout de suite montre encore la nouveauté.
    expect((await alice.browser.get("/api/session")).data.user.unread).toBe(1);
    expect((await alice.browser.get("/api/me/activity")).data.received[0].fresh).toBe(true);

    // Un rebond arrive entre la lecture de la liste et le moment où Alice dit l'avoir vue.
    await tick();
    const late = await post(bob, subject.slug, "Bob ajoute une remarque.", root.id);
    expect((await alice.browser.get("/api/session")).data.user.unread).toBe(2);
    expect((await alice.browser.post("/api/me/activity/seen", { until: activity.seenUntil })).data).toEqual({ unread: 1 });
    expect((await alice.browser.get("/api/session")).data.user.unread).toBe(1);
    const second = (await alice.browser.get("/api/me/activity")).data;
    expect(second.received.map((item: { id: string; fresh: boolean }) => [item.id, item.fresh])).toEqual([
      [late.id, true],
      [reply.id, false],
    ]);
    expect((await alice.browser.post("/api/me/activity/seen", { until: second.seenUntil })).data).toEqual({ unread: 0 });
    expect((await alice.browser.get("/api/me/activity")).data.received.every((item: { fresh: boolean }) => !item.fresh)).toBe(true);
    // Un instant dans le futur ne fait pas passer pour vus les rebonds à venir.
    await alice.browser.post("/api/me/activity/seen", { until: Date.now() + 3_600_000 });
    await tick();
    await post(bob, subject.slug, "Bob revient encore.", root.id);
    expect((await alice.browser.get("/api/me/activity")).data.received[0].fresh).toBe(true);

    expect((await new Browser().get("/api/me/activity")).status).toBe(401);
    expect((await new Browser().post("/api/me/activity/seen", { until: 1 })).status).toBe(401);
    expect((await alice.browser.post("/api/me/activity/seen", { until: "hier" })).status).toBe(400);
  });

  it("d'un sujet relu avant publication ne sont annoncés qu'une fois validés", async () => {
    const owner = await admin();
    const alice = await member();
    const bob = await member();
    const subject = await topic(owner);
    const root = await post(alice, subject.slug, "Une idée d'Alice, avant la relecture.");
    await owner.browser.patch(`/api/topics/${subject.id}`, { premoderated: true });

    const reply = await post(bob, subject.slug, "Un rebond qui attend d'être relu.", root.id);
    expect(reply.status).toBe("pending");
    expect((await alice.browser.get("/api/session")).data.user.unread).toBe(0);
    // Alice consulte son compte pendant que le rebond attend : il n'y figure pas.
    const before = (await alice.browser.get("/api/me/activity")).data;
    expect(before.received).toHaveLength(0);
    await alice.browser.post("/api/me/activity/seen", { until: before.seenUntil });

    await tick();
    await owner.browser.post(`/api/nodes/${reply.id}/moderate`, { action: "publish" });
    expect((await alice.browser.get("/api/session")).data.user.unread).toBe(1);
    // Écrit avant sa dernière visite, mais publié après : il est bien nouveau pour elle.
    expect((await alice.browser.get("/api/me/activity")).data.received[0]).toMatchObject({ id: reply.id, fresh: true });

    // Masqué puis republié, il n'est pas annoncé une seconde fois.
    await owner.browser.post(`/api/nodes/${reply.id}/moderate`, { action: "hide" });
    await owner.browser.post(`/api/nodes/${reply.id}/moderate`, { action: "publish" });
    expect((await alice.browser.get("/api/session")).data.user.unread).toBe(1);

    // Un texte refusé d'abord, puis accepté, est annoncé à ce moment-là.
    const refused = await post(bob, subject.slug, "Un second rebond, d'abord refusé.", root.id);
    await owner.browser.post(`/api/nodes/${refused.id}/moderate`, { action: "hide" });
    expect((await alice.browser.get("/api/session")).data.user.unread).toBe(1);
    await owner.browser.post(`/api/nodes/${refused.id}/moderate`, { action: "publish" });
    expect((await alice.browser.get("/api/session")).data.user.unread).toBe(2);
  });
});
