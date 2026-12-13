/**
 * Parcours de bout en bout, joués dans un vrai navigateur contre un site LoulouBrain en marche.
 *
 *   npm run dev        dans un premier terminal
 *   npm run test:e2e   dans un second
 *
 * Le script crée un sujet et des comptes de test, joue les parcours des membres et de l'équipe,
 * puis efface ce qu'il a créé. Il refuse de tourner ailleurs que sur une adresse locale.
 *
 * Réglages possibles par variables d'environnement :
 *   E2E_BASE            adresse du site (http://localhost:5173 par défaut)
 *   E2E_ADMIN_EMAIL     compte administrateur à utiliser, créé par le script si le site est neuf
 *   E2E_ADMIN_PASSWORD
 *   E2E_SETUP_TOKEN     jeton d'installation (lu dans .dev.vars par défaut)
 *   E2E_HEADED=1        montre le navigateur
 */
import { pbkdf2Sync } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..", "..");
const outDir = join(here, "output");

const BASE = (process.env.E2E_BASE ?? "http://localhost:5173").replace(/\/$/, "");
if (!/^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(BASE)) {
  console.error(`Ce script crée et supprime des comptes et des sujets. Il ne tourne que sur une adresse locale, pas sur ${BASE}.`);
  process.exit(2);
}

let chromium;
try {
  ({ chromium } = createRequire(import.meta.url)("playwright"));
} catch {
  console.error("Playwright est introuvable. Installe-le avec : npm install --no-save playwright && npx playwright install chromium");
  process.exit(2);
}

function setupToken() {
  if (process.env.E2E_SETUP_TOKEN) return process.env.E2E_SETUP_TOKEN;
  const file = join(root, ".dev.vars");
  if (!existsSync(file)) return "";
  return /^SETUP_TOKEN=(.*)$/m.exec(readFileSync(file, "utf8"))?.[1]?.trim() ?? "";
}

/* ---- Données du parcours ---- */

const run = Date.now().toString(36).slice(-5);
const ADMIN = {
  pseudo: "Louloutic",
  email: process.env.E2E_ADMIN_EMAIL ?? "louloutic@example.test",
  password: process.env.E2E_ADMIN_PASSWORD ?? "motdepasse-admin-1",
};
const person = (name) => ({
  pseudo: `${name}-${run}`,
  email: `${name.toLowerCase()}-${run}@example.test`,
  password: `motdepasse-${name.toLowerCase()}-1`,
  /** Mots de passe précédents, pour le ménage si le parcours s'arrête au milieu d'un changement. */
  previous: [],
});
const changePassword = (who, next) => {
  who.previous.push(who.password);
  who.password = next;
};
const ANA = person("Ana");
const BOB = person("Bob");
const CLEO = person("Cleo");

const TOPIC = {
  title: `Parcours de test ${run}`,
  intro:
    "Qu'est-ce qui donne envie de revenir sur un stream ? Certains parlent de l'ambiance, d'autres des rendez-vous réguliers. Dis ce qui compte pour toi.",
  introPassage: "des rendez-vous réguliers",
};
const TEXT = {
  ana: "Pour moi, c'est d'abord l'ambiance du tchat. Quand les gens se répondent avec gentillesse, on a envie de rester. Le reste vient après.",
  anaPassage: "Quand les gens se répondent avec gentillesse",
  bob: "Oui, et la modération y est pour beaucoup. Un tchat bienveillant se construit avec des règles claires, dites dès le départ.",
  bobPassage: "des règles claires",
  anaDeep: "Lesquelles, par exemple ? J'aimerais bien lire deux ou trois règles qui marchent vraiment.",
  whole: "Merci pour cette réflexion, je la garde pour le prochain live.",
  wholeEdited: "Merci pour cette réflexion, je la garde précieusement pour le prochain live.",
  bobIntro: "Un horaire fixe aide à s'organiser. On sait quand se retrouver, et ça crée une habitude.",
  premoderated: "Ce texte attend la relecture de l'équipe avant d'être visible par tout le monde.",
  mobile: "Écrit depuis un téléphone, pour vérifier la barre du bas.",
  longTail: "Et voici un rebond de plus, publié tout au bout d'une longue liste.",
};

/* ---- Outils ---- */

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const problems = [];
const sessions = [];
let browser;

let visitors = 0;

async function open(name, options = {}) {
  // Chaque navigateur a sa propre adresse, comme autant de visiteurs différents : en local, sans cela,
  // tous partageraient la même limite de requêtes par minute. En production, Cloudflare écrit lui-même cet en-tête.
  visitors += 1;
  const context = await browser.newContext({
    viewport: { width: 1280, height: 900 },
    locale: "fr-FR",
    extraHTTPHeaders: { "CF-Connecting-IP": `10.77.${Math.floor(visitors / 250)}.${(visitors % 250) + 1}` },
    ...options,
  });
  await context.addInitScript(`window.__rangeOf = ${rangeOf.toString()};`);
  const page = await context.newPage();
  // `quiet` : nombre d'erreurs de chargement attendues (mauvais mot de passe, compte suspendu…).
  const session = { name, context, page, quiet: 0 };
  page.on("console", (message) => {
    const type = message.type();
    if (type !== "error" && type !== "warning") return;
    const text = message.text();
    if (session.quiet > 0 && text.startsWith("Failed to load resource")) return;
    problems.push(`${name} : [${type}] ${text}`);
  });
  page.on("pageerror", (error) => problems.push(`${name} : [exception] ${error.message}`));
  sessions.push(session);
  return session;
}

/** Le temps de `action`, les réponses d'erreur du serveur sont attendues et ne comptent pas comme des défauts. */
async function expectingRefusal(session, action) {
  session.quiet += 1;
  try {
    return await action();
  } finally {
    await sleep(150);
    session.quiet -= 1;
  }
}

async function see(locator, what, timeout = 10_000) {
  try {
    await locator.first().waitFor({ state: "visible", timeout });
  } catch {
    throw new Error(`Introuvable : ${what}`);
  }
}

async function gone(locator, what, timeout = 10_000) {
  try {
    await locator.first().waitFor({ state: "hidden", timeout });
  } catch {
    throw new Error(`Toujours visible : ${what}`);
  }
}

async function until(what, check, timeout = 10_000) {
  const end = Date.now() + timeout;
  let last;
  for (;;) {
    try {
      last = await check();
      if (last) return last;
    } catch (error) {
      last = error;
    }
    if (Date.now() > end) {
      throw new Error(`Jamais vérifié : ${what}${last instanceof Error ? ` (${last.message})` : ""}`);
    }
    await sleep(120);
  }
}

function equal(actual, expected, what) {
  if (actual !== expected) throw new Error(`${what} : attendu ${JSON.stringify(expected)}, obtenu ${JSON.stringify(actual)}`);
}

const go = (page, path) => page.goto(BASE + path, { waitUntil: "domcontentloaded" });
const toast = (page, text) => see(page.locator(".toast", { hasText: text }), `le message « ${text} »`);
const dialog = (page, title) => page.locator("dialog[open]", { has: page.locator(".dialog-title", { hasText: title }) });
const card = (page, text) => page.locator(".node-card", { hasText: text });
const pathOf = (page) => new URL(page.url()).pathname;

async function menu(scope, label, item) {
  await scope.getByRole("button", { name: label }).first().click();
  await scope.getByRole("menuitem", { name: item }).click();
}

/** Remplit la fenêtre d'écriture et publie. `quote` est le passage attendu en tête de la fenêtre. */
async function write(page, title, text, { quote, button = "Publier" } = {}) {
  const box = dialog(page, title);
  await see(box, `la fenêtre « ${title} »`);
  if (quote !== undefined) equal(await box.locator("blockquote.quote").innerText(), quote, "Passage repris dans la fenêtre");
  await box.getByLabel("Ton texte").fill(text);
  await box.getByRole("button", { name: button }).click();
  await gone(box, `la fenêtre « ${title} »`);
}

/**
 * Exécuté dans la page : plage du document qui couvre le passage `wanted` dans le texte de `element`.
 * Installé dans chaque page sous le nom window.__rangeOf.
 */
function rangeOf(element, wanted) {
  const from = (element.textContent ?? "").indexOf(wanted);
  if (from < 0) return null;
  const range = document.createRange();
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
  let seen = 0;
  let started = false;
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const length = node.nodeValue.length;
    if (!started && from < seen + length) {
      range.setStart(node, from - seen);
      started = true;
    }
    if (started && from + wanted.length <= seen + length) {
      range.setEnd(node, from + wanted.length - seen);
      return range;
    }
    seen += length;
  }
  return null;
}

/** Sélectionne à la souris, comme le ferait une personne, le passage `quote` du texte désigné. */
async function dragSelect(page, text, quote) {
  const points = await text.first().evaluate((element, wanted) => {
    element.scrollIntoView({ block: "center", behavior: "instant" });
    const range = window.__rangeOf(element, wanted);
    if (!range) return null;
    const rects = [...range.getClientRects()].filter((rect) => rect.width > 0);
    const first = rects[0];
    const last = rects[rects.length - 1];
    return { x1: first.left + 1, y1: first.top + first.height / 2, x2: last.right - 1, y2: last.top + last.height / 2 };
  }, quote);
  if (!points) throw new Error(`Le passage « ${quote} » n'est pas dans le texte affiché`);
  await page.mouse.move(points.x1, points.y1);
  await page.mouse.down();
  await page.mouse.move((points.x1 + points.x2) / 2, (points.y1 + points.y2) / 2, { steps: 5 });
  await page.mouse.move(points.x2, points.y2, { steps: 5 });
  await page.mouse.up();
}

async function register(page, who, code) {
  await see(page.getByRole("heading", { name: "Bienvenue" }), "la page d'inscription");
  await page.getByLabel("Pseudo").fill(who.pseudo);
  await page.getByLabel("Adresse e-mail").fill(who.email);
  await page.getByLabel("Mot de passe", { exact: true }).fill(who.password);
  if (code !== undefined) await page.getByLabel("Code d'accès").fill(code);
  await page.getByRole("checkbox").check();
  await page.getByRole("button", { name: "Créer mon compte" }).click();
}

async function login(page, who) {
  await see(page.getByRole("button", { name: "Me connecter" }), "la page de connexion");
  await page.getByLabel("Adresse e-mail").fill(who.email);
  await page.getByLabel("Mot de passe", { exact: true }).fill(who.password);
  await page.getByRole("button", { name: "Me connecter" }).click();
}

const signedInAs = (page, who) => see(page.locator(".nav-account", { hasText: who.pseudo }), `le compte ${who.pseudo} dans l'en-tête`);

/** La clé que le navigateur dérive du mot de passe et envoie à sa place (voir src/client/lib/kdf.ts). */
const keyOf = (email, password) =>
  pbkdf2Sync(password.normalize("NFKC"), `louloubrain:v1:${email.normalize("NFKC").trim().toLowerCase()}`, 600_000, 32, "sha256").toString(
    "base64url",
  );

/** Requête directe à l'API avec la session d'un navigateur. Sert au ménage, pas aux vérifications. */
async function api(session, method, path, data) {
  const response = await session.context.request.fetch(BASE + path, {
    method,
    headers: { Origin: BASE, ...(data === undefined ? {} : { "Content-Type": "application/json" }) },
    data: data === undefined ? undefined : JSON.stringify(data),
  });
  return { status: response.status(), body: await response.json().catch(() => null) };
}

/* ---- Déroulé ---- */

const steps = [];
const step = (title, action) => steps.push({ title, action });
const state = { slug: "", topicId: "", registration: "open", anaNode: "", bobNode: "", created: [] };
let admin, ana, bob, visitor;

step("L'accueil s'affiche et l'équipe se connecte", async () => {
  admin = await open("admin");
  await go(admin.page, "/");
  await see(admin.page.locator(".brand-name"), "l'en-tête du site");
  const { site } = (await api(admin, "GET", "/api/session")).body;
  if (site.needsSetup) {
    const token = setupToken();
    if (!token) throw new Error("Le site est neuf et le jeton d'installation est introuvable (E2E_SETUP_TOKEN ou .dev.vars)");
    await go(admin.page, `/installation#jeton=${encodeURIComponent(token)}`);
    await admin.page.getByLabel("Pseudo").fill(ADMIN.pseudo);
    await admin.page.getByLabel("Adresse e-mail").fill(ADMIN.email);
    await admin.page.getByLabel("Mot de passe", { exact: true }).fill(ADMIN.password);
    await admin.page.getByLabel("Confirme le mot de passe").fill(ADMIN.password);
    await admin.page.getByRole("button", { name: "Créer le compte administrateur" }).click();
    await until("l'arrivée dans l'administration", () => pathOf(admin.page) === "/admin");
  } else {
    await admin.page.getByRole("link", { name: "Connexion" }).click();
    await login(admin.page, ADMIN);
  }
  await see(admin.page.locator(".nav-account"), "le compte de l'équipe dans l'en-tête");
  await see(admin.page.getByRole("link", { name: /^Admin/ }), "le lien vers l'administration");
  // Restes d'un essai interrompu.
  for (const topic of (await api(admin, "GET", "/api/topics")).body?.topics ?? []) {
    if (/^Parcours de test [a-z0-9]{5}$/.test(topic.title)) await api(admin, "DELETE", `/api/topics/${topic.id}`);
  }
});

step("Un mauvais mot de passe est refusé", async () => {
  const guest = await open("mauvais mot de passe");
  await go(guest.page, "/connexion");
  await expectingRefusal(guest, async () => {
    await login(guest.page, { email: ADMIN.email, password: "ce-n-est-pas-le-bon" });
    await see(guest.page.locator(".notice-error"), "le message d'erreur de connexion");
  });
  equal(await guest.page.locator(".nav-account").count(), 0, "Compte connecté après un mauvais mot de passe");
  await guest.context.close();
});

step("Les inscriptions sont ouvertes", async () => {
  await go(admin.page, "/admin/reglages");
  const open_ = admin.page.getByRole("radio", { name: /^Ouvertes/ });
  await see(open_, "le choix « Ouvertes »");
  state.registration = (await admin.page.getByRole("radio", { name: /^Avec un code/ }).isChecked())
    ? "code"
    : (await admin.page.getByRole("radio", { name: /^Fermées/ }).isChecked())
      ? "closed"
      : "open";
  if (state.registration !== "open") {
    await open_.check();
    await admin.page.getByRole("button", { name: "Enregistrer les réglages" }).click();
    await toast(admin.page, "Réglages enregistrés.");
  }
});

step("L'équipe crée un sujet et l'ouvre", async () => {
  await go(admin.page, "/admin/sujets");
  await admin.page.getByRole("link", { name: "Nouveau sujet" }).first().click();
  await admin.page.getByLabel("Titre").fill(TOPIC.title);
  await admin.page.getByLabel("Présentation").fill(TOPIC.intro);
  await admin.page.getByRole("radio", { name: /^Ouvert/ }).check();
  await admin.page.getByRole("button", { name: "Créer et ouvrir le sujet" }).click();
  await toast(admin.page, "Sujet créé et ouvert.");
  await until("l'arrivée sur le sujet", () => pathOf(admin.page).startsWith("/sujet/"));
  state.slug = pathOf(admin.page).split("/")[2];
  await see(admin.page.getByRole("heading", { level: 1, name: TOPIC.title }), "le titre du sujet");
  await see(admin.page.getByText("Aucune réflexion pour le moment"), "l'état vide du sujet");
  state.topicId = (await api(admin, "GET", `/api/topics/${state.slug}`)).body.snapshot.topic.id;
  // Le sujet apparaît sur l'accueil pour un visiteur.
  const guest = await open("visiteur de l'accueil");
  await go(guest.page, "/");
  await guest.page.getByRole("link", { name: new RegExp(TOPIC.title) }).first().click();
  await until("l'ouverture du sujet depuis l'accueil", () => pathOf(guest.page) === `/sujet/${state.slug}`);
  await guest.context.close();
});

step("Une visiteuse veut écrire, crée son compte, et retrouve la fenêtre d'écriture", async () => {
  ana = await open("ana");
  await go(ana.page, `/sujet/${state.slug}`);
  await ana.page.getByRole("button", { name: "Proposer une réflexion" }).first().click();
  const invite = dialog(ana.page, "Rejoins la discussion");
  await see(invite, "l'invitation à créer un compte");
  await invite.getByRole("link", { name: "Créer mon compte" }).click();
  await register(ana.page, ANA);
  state.created.push(ANA);
  await until("le retour sur le sujet", () => pathOf(ana.page) === `/sujet/${state.slug}`);
  await signedInAs(ana.page, ANA);
  await write(ana.page, "Proposer une réflexion", TEXT.ana);
  await toast(ana.page, "C'est publié");
  await see(card(ana.page, TEXT.ana), "la réflexion d'Ana dans la liste");
  await see(ana.page.locator(".topic-stats", { hasText: "1 réflexion" }), "le compteur de réflexions");
});

step("Un membre sélectionne un passage dans la liste et l'approfondit", async () => {
  bob = await open("bob");
  await go(bob.page, "/inscription");
  await register(bob.page, BOB);
  state.created.push(BOB);
  await signedInAs(bob.page, BOB);
  await go(bob.page, `/sujet/${state.slug}`);
  const target = card(bob.page, TEXT.ana);
  await see(target, "la réflexion d'Ana");
  await dragSelect(bob.page, target.locator(".node-body-text"), TEXT.anaPassage);
  const pick = bob.page.locator(".pick-pop button");
  await see(pick, "le bouton « Approfondir ce passage »");
  equal((await pick.innerText()).trim(), "Approfondir ce passage", "Libellé du bouton de sélection");
  await pick.click();
  await write(bob.page, "Approfondir ce passage", TEXT.bob, { quote: TEXT.anaPassage });
  // Le rebond n'est pas sur cette page : le message propose d'aller le voir.
  const done = bob.page.locator(".toast", { hasText: "C'est publié" });
  await see(done, "le message de publication");
  await see(target.locator("mark.passage", { hasText: TEXT.anaPassage }), "le passage surligné dans la carte");
  await see(target.getByRole("link", { name: /1 rebond/ }), "le compteur de rebonds de la carte");
  await done.locator(".toast-action").click();
  await until("l'ouverture du texte d'Ana", () => /\/c\/[^/]+$/.test(pathOf(bob.page)));
  state.anaNode = pathOf(bob.page).split("/").pop();
  const rebound = card(bob.page, TEXT.bob);
  await see(rebound, "le rebond de Bob sous le texte d'Ana");
  equal(await rebound.locator("blockquote.quote").innerText(), TEXT.anaPassage, "Passage cité dans le rebond");
  await see(bob.page.locator(".focus mark.passage", { hasText: TEXT.anaPassage }), "le passage surligné dans le texte d'Ana");
  await see(bob.page.getByRole("heading", { name: "1 rebond" }), "le titre « 1 rebond »");
});

step("L'autrice est prévenue en direct", async () => {
  // La page d'Ana est restée ouverte sur la liste : tout arrive sans recharger.
  await see(ana.page.locator(".toast", { hasText: `${BOB.pseudo} vient de rebondir sur ton texte` }), "le message en direct");
  await see(card(ana.page, TEXT.ana).getByRole("link", { name: /1 rebond/ }), "le compteur de rebonds chez Ana");
  await see(ana.page.locator(".nav-account .bubble", { hasText: "1" }), "la pastille de nouveau rebond");
  await see(ana.page.locator(".topic-stats", { hasText: "1 rebond" }), "le compteur de rebonds du sujet");
});

step("Un soutien se voit en direct", async () => {
  const heart = bob.page.locator(".focus").getByRole("button", { name: "Soutenir ce texte, 0 soutien" });
  await heart.click();
  await see(
    bob.page.locator(".focus").getByRole("button", { name: "Soutenir ce texte, 1 soutien", pressed: true }),
    "le soutien pris en compte",
  );
  await until("le soutien affiché chez Ana", async () =>
    (await card(ana.page, TEXT.ana).locator(".heart span").innerText()).trim() === "1",
  );
});

step("On peut rebondir sur l'ensemble d'un texte, puis filtrer par passage", async () => {
  await go(admin.page, `/sujet/${state.slug}/c/${state.anaNode}`);
  await admin.page.getByRole("button", { name: "Rebondir sur l'ensemble" }).click();
  await write(admin.page, "Rebondir sur ce texte", TEXT.whole);
  await toast(admin.page, "C'est publié");
  await see(card(admin.page, TEXT.whole), "le rebond sur l'ensemble");
  await see(admin.page.getByRole("heading", { name: "2 rebonds" }), "le titre « 2 rebonds »");
  // Chez Bob, le nouveau rebond arrive en direct, puis un clic sur le passage ne garde que les rebonds qui le concernent.
  await see(card(bob.page, TEXT.whole), "le rebond de l'équipe chez Bob, en direct");
  await bob.page.locator(".focus mark.passage").first().click();
  await see(bob.page.locator(".filter-chip", { hasText: "Sur «" }), "le filtre du passage");
  await gone(card(bob.page, TEXT.whole), "le rebond sur l'ensemble pendant le filtre");
  await see(card(bob.page, TEXT.bob), "le rebond sur le passage pendant le filtre");
  await bob.page.locator(".filter-chip", { hasText: "Sur l'ensemble (1)" }).click();
  await see(card(bob.page, TEXT.whole), "le rebond sur l'ensemble");
  await gone(card(bob.page, TEXT.bob), "le rebond sur le passage");
  await bob.page.locator(".filter-chip", { hasText: "Tous (2)" }).click();
  await see(card(bob.page, TEXT.bob), "tous les rebonds");
  // Depuis la liste du sujet, un clic sur un passage surligné ouvre le texte, filtré sur ce passage.
  await go(bob.page, `/sujet/${state.slug}`);
  await card(bob.page, TEXT.ana).locator("mark.passage").first().click();
  await until("l'ouverture du texte filtré", () => pathOf(bob.page).endsWith(`/c/${state.anaNode}`) && bob.page.url().includes("?p="));
  await see(bob.page.locator(".filter-chip", { hasText: "Sur «" }), "le filtre du passage à l'arrivée");
  await gone(card(bob.page, TEXT.whole), "le rebond sur l'ensemble à l'arrivée");
});

step("La discussion s'approfondit et le fil se construit", async () => {
  // Ana ouvre le rebond de Bob depuis la notification de son compte.
  await go(ana.page, "/compte");
  const received = ana.page.locator(".activity-item", { hasText: BOB.pseudo });
  await see(received, "le rebond reçu dans le compte d'Ana");
  await see(received.locator(".chip", { hasText: "Nouveau" }), "la marque « Nouveau »");
  await received.click();
  await until("l'ouverture du rebond de Bob", () => /\/c\/[^/]+$/.test(pathOf(ana.page)));
  state.bobNode = pathOf(ana.page).split("/").pop();
  await gone(ana.page.locator(".nav-account .bubble"), "la pastille une fois les rebonds vus");
  await dragSelect(ana.page, ana.page.locator(".focus-text"), TEXT.bobPassage);
  await ana.page.locator(".pick-pop button").click();
  await write(ana.page, "Approfondir ce passage", TEXT.anaDeep, { quote: TEXT.bobPassage });
  await toast(ana.page, "C'est publié");
  const deep = card(ana.page, TEXT.anaDeep);
  await see(deep, "le rebond d'Ana sous celui de Bob");
  // Le fil remonte jusqu'au sujet.
  await deep.getByRole("link", { name: "Ouvrir" }).click();
  await until("l'ouverture du rebond d'Ana", () => !pathOf(ana.page).endsWith(state.bobNode) && /\/c\/[^/]+$/.test(pathOf(ana.page)));
  equal(await ana.page.locator(".trail-item").count(), 2, "Nombre de textes dans le fil");
  await see(ana.page.locator(".trail-item").nth(0).getByText(ANA.pseudo), "Ana en tête du fil");
  await see(ana.page.locator(".trail-item").nth(1).getByText(BOB.pseudo), "Bob dans le fil");
  await ana.page.locator(".trail-item").nth(0).click();
  await until("le retour au texte d'Ana par le fil", () => pathOf(ana.page).endsWith(`/c/${state.anaNode}`));
  await see(ana.page.getByText("3 dans toute la branche"), "le total de la branche");
});

step("On peut réagir à un passage de la présentation du sujet", async () => {
  await go(bob.page, `/sujet/${state.slug}`);
  await see(bob.page.locator(".topic-intro"), "la présentation du sujet");
  await dragSelect(bob.page, bob.page.locator(".topic-intro"), TOPIC.introPassage);
  const pick = bob.page.locator(".pick-pop button");
  await see(pick, "le bouton « Réagir à ce passage »");
  await pick.click();
  await write(bob.page, "Réagir à ce passage", TEXT.bobIntro, { quote: TOPIC.introPassage });
  await toast(bob.page, "C'est publié");
  await see(card(bob.page, TEXT.bobIntro).locator("blockquote.quote", { hasText: TOPIC.introPassage }), "la réflexion avec son passage");
  await bob.page.locator(".topic-intro mark.passage").click();
  await see(bob.page.locator(".filter-note"), "le filtre des réflexions sur ce passage");
  await gone(card(bob.page, TEXT.ana), "la réflexion d'Ana pendant le filtre");
  await bob.page.getByRole("button", { name: "Tout afficher" }).click();
  await see(card(bob.page, TEXT.ana), "toutes les réflexions");
  // Tri : la réflexion la plus discutée passe en tête.
  await bob.page.getByRole("button", { name: "Discutées" }).click();
  await until("le tri par discussion", async () => (await bob.page.locator(".node-card").first().innerText()).includes(ANA.pseudo));
  await bob.page.getByRole("button", { name: "Récentes" }).click();
  await until("le tri par date", async () => (await bob.page.locator(".node-card").first().innerText()).includes(BOB.pseudo));
});

step("L'arbre montre toute la discussion", async () => {
  const page = bob.page;
  await page.getByRole("link", { name: "Voir l'arbre" }).click();
  await until("l'ouverture de l'arbre", () => pathOf(page).endsWith("/arbre"));
  // Le sujet, deux réflexions, trois rebonds.
  await until("les six cartes de l'arbre", async () => (await page.locator(".tree-card").count()) === 6);
  equal(await page.locator(".tree-link").count(), 5, "Nombre de liens dans l'arbre");
  await page.locator(".tree-card", { hasText: TEXT.bob.slice(0, 30) }).locator(".tree-card-main").click();
  const panel = page.locator(".tree-panel");
  await see(panel.getByText(TEXT.bob), "le texte complet dans le panneau");
  equal(await panel.locator("blockquote.quote").innerText(), TEXT.anaPassage, "Passage cité dans le panneau");
  equal((await page.locator(".tree-card-lit, .tree-card-selected").count()) >= 2, true, "Chemin mis en avant jusqu'au texte choisi");
  await until("la carte choisie entièrement visible à côté du panneau", async () => {
    const chosen = await page.locator(".tree-card-selected").boundingBox();
    const cover = await panel.boundingBox();
    return chosen.x + chosen.width <= cover.x;
  });
  // Zoom.
  const zoom = async () => Number.parseInt(await page.locator(".tree-zoom").innerText(), 10);
  const before = await zoom();
  await page.getByRole("button", { name: "Zoom avant" }).click();
  await until("le zoom avant", async () => (await zoom()) > before);
  await page.getByRole("button", { name: "Recentrer l'arbre" }).click();
  // Déplacement à la souris.
  const canvas = page.locator(".tree-canvas");
  const transform = () => canvas.evaluate((element) => element.style.transform);
  const start = await transform();
  const box = await page.locator(".tree-viewport").boundingBox();
  await page.mouse.move(box.x + 30, box.y + 30);
  await page.mouse.down();
  await page.mouse.move(box.x + 150, box.y + 110, { steps: 6 });
  await page.mouse.up();
  await until("le déplacement de l'arbre", async () => (await transform()) !== start);
  // Replier puis déplier une branche.
  await page.locator(".tree-card", { hasText: TEXT.ana.slice(0, 30) }).locator(".tree-fold").click();
  await until("la branche repliée", async () => (await page.locator(".tree-card").count()) === 3);
  await page.getByRole("button", { name: "Tout déplier" }).click();
  await until("la branche dépliée", async () => (await page.locator(".tree-card").count()) === 6);
  // Rebondir depuis l'arbre.
  await panel.getByRole("button", { name: "Fermer" }).click();
  await gone(panel, "le panneau de l'arbre");
  // Arrivée directe sur un texte précis.
  await go(page, `/sujet/${state.slug}/arbre?c=${state.bobNode}`);
  await see(page.locator(".tree-card-selected", { hasText: TEXT.bob.slice(0, 30) }), "le texte désigné par l'adresse, sélectionné");
  await see(page.locator(".tree-panel").getByText(TEXT.bob), "le panneau ouvert à l'arrivée");
});

step("Un texte sans rebond se modifie et se supprime", async () => {
  const page = admin.page;
  await go(page, `/sujet/${state.slug}/c/${state.anaNode}`);
  const mine = card(page, TEXT.whole);
  await see(mine, "le rebond de l'équipe");
  await go(ana.page, `/sujet/${state.slug}/c/${state.anaNode}`);
  await see(card(ana.page, TEXT.whole), "le rebond de l'équipe chez Ana");
  await menu(mine, "Actions sur ce texte", "Modifier");
  await write(page, "Modifier mon texte", TEXT.wholeEdited, { button: "Enregistrer" });
  await toast(page, "Modification enregistrée.");
  await see(card(page, TEXT.wholeEdited).getByText("modifié"), "la mention « modifié »");
  await see(card(ana.page, TEXT.wholeEdited), "la modification chez Ana, en direct");
  // Un texte qui a reçu des rebonds ne se modifie plus.
  const bobCard = card(bob.page, TEXT.bob);
  await go(bob.page, `/sujet/${state.slug}/c/${state.anaNode}`);
  await bobCard.getByRole("button", { name: "Actions sur ce texte" }).click();
  equal(await bobCard.getByRole("menuitem", { name: "Modifier" }).count(), 0, "« Modifier » proposé sur un texte qui a des rebonds");
  await bob.page.keyboard.press("Escape");
  // Suppression.
  await menu(card(page, TEXT.wholeEdited), "Actions sur ce texte", "Supprimer");
  const confirm = dialog(page, "Supprimer ce texte");
  await confirm.getByRole("button", { name: "Supprimer" }).click();
  await toast(page, "Texte supprimé.");
  await gone(card(page, TEXT.wholeEdited), "le rebond supprimé");
  await gone(card(ana.page, TEXT.wholeEdited), "le rebond supprimé chez Ana, en direct");
  await see(ana.page.getByRole("heading", { name: "1 rebond" }), "le titre revenu à « 1 rebond »");
});

step("Un signalement arrive à l'équipe, qui peut masquer puis republier", async () => {
  // Ana signale le rebond de Bob.
  const target = card(ana.page, TEXT.bob);
  await menu(target, "Actions sur ce texte", "Signaler");
  const report = dialog(ana.page, "Signaler ce texte");
  await report.getByLabel(/Qu'est-ce qui pose problème/).fill("Test du signalement.");
  await report.getByRole("button", { name: "Envoyer le signalement" }).click();
  await toast(ana.page, "Merci, ton signalement a été transmis");
  await see(target.locator(".chip", { hasText: "Signalé par toi" }), "la marque « Signalé par toi »");
  // L'équipe le voit, avec la pastille dans l'en-tête.
  const page = admin.page;
  await go(page, "/admin/moderation");
  await see(page.getByRole("heading", { name: /Signalements \([1-9]/ }), "le signalement dans la modération");
  const item = page.locator(".mod-item", { hasText: TEXT.bob });
  await see(item.getByText("Test du signalement."), "le motif du signalement");
  await item.getByRole("button", { name: "Masquer le texte" }).click();
  await toast(page, "Texte masqué.");
  // Chez Ana, le rebond et ce qui en dépend disparaissent en direct.
  await gone(card(ana.page, TEXT.bob), "le rebond masqué chez Ana");
  await see(ana.page.getByText("Personne n'a encore rebondi"), "l'état vide après le masquage");
  // Bob, lui, voit que son texte est masqué.
  await go(bob.page, `/sujet/${state.slug}/c/${state.bobNode}`);
  await see(bob.page.locator(".chip", { hasText: "Masqué par la modération" }), "la marque « Masqué » pour l'auteur");
  // L'équipe le republie.
  const hidden = page.locator(".mod-item", { hasText: TEXT.bob });
  await see(hidden.getByRole("button", { name: "Republier" }), "le texte dans la liste des textes masqués");
  await hidden.getByRole("button", { name: "Republier" }).click();
  await toast(page, "Texte republié.");
  await see(card(ana.page, TEXT.bob), "le rebond de retour chez Ana, en direct");
  await see(ana.page.getByText("2 dans toute la branche"), "la branche complète de retour");
});

step("Sur un sujet relu avant publication, un texte attend la validation", async () => {
  const page = admin.page;
  await go(page, `/admin/sujets?modifier=${state.topicId}`);
  await page.getByRole("checkbox", { name: /Relire chaque texte/ }).check();
  await page.getByRole("button", { name: "Enregistrer" }).click();
  await toast(page, "Sujet enregistré.");
  await go(bob.page, `/sujet/${state.slug}`);
  await go(ana.page, `/sujet/${state.slug}`);
  await ana.page.getByRole("button", { name: "Proposer une réflexion" }).first().click();
  const box = dialog(ana.page, "Proposer une réflexion");
  await see(box.getByText("chaque texte est relu par l'équipe"), "l'avertissement de relecture");
  await write(ana.page, "Proposer une réflexion", TEXT.premoderated);
  await toast(ana.page, "Ton texte sera visible après validation");
  await see(card(ana.page, TEXT.premoderated).locator(".chip", { hasText: "En attente de validation" }), "la marque d'attente chez l'autrice");
  await sleep(600);
  equal(await card(bob.page, TEXT.premoderated).count(), 0, "Texte en attente visible par un autre membre");
  await go(page, "/admin/moderation");
  const item = page.locator(".mod-item", { hasText: TEXT.premoderated });
  await item.getByRole("button", { name: "Publier" }).click();
  await toast(page, "Texte publié.");
  await see(card(bob.page, TEXT.premoderated), "le texte validé chez Bob, en direct");
  await gone(card(ana.page, TEXT.premoderated).locator(".chip", { hasText: "En attente" }), "la marque d'attente une fois le texte validé");
  // L'équipe le distingue.
  await go(page, `/sujet/${state.slug}`);
  await menu(card(page, TEXT.premoderated), "Actions sur ce texte", "Marquer comme coup de cœur");
  await toast(page, "Coup de cœur ajouté.");
  await see(card(bob.page, TEXT.premoderated).locator(".chip", { hasText: "Coup de cœur de Louloutic" }), "le coup de cœur chez Bob, en direct");
  // Retour à une publication immédiate.
  await go(page, `/admin/sujets?modifier=${state.topicId}`);
  await page.getByRole("checkbox", { name: /Relire chaque texte/ }).uncheck();
  await page.getByRole("button", { name: "Enregistrer" }).click();
  await toast(page, "Sujet enregistré.");
});

step("Un sujet clos se lit mais n'accepte plus de texte", async () => {
  const page = admin.page;
  await until("le retour à la liste des sujets", () => pathOf(page) === "/admin/sujets");
  const row = page.locator(".admin-row", { hasText: TOPIC.title });
  await row.getByRole("button", { name: "Clore" }).click();
  await toast(page, "Le sujet est clos.");
  // En direct chez Bob.
  await see(bob.page.getByText("Ce sujet est clos"), "le bandeau du sujet clos");
  equal(await bob.page.getByRole("button", { name: "Proposer une réflexion" }).count(), 0, "Bouton d'écriture sur un sujet clos");
  equal(await bob.page.locator(".node-foot .node-link", { hasText: "Rebondir" }).count(), 0, "Bouton « Rebondir » sur un sujet clos");
  await row.getByRole("button", { name: "Rouvrir" }).click();
  await toast(page, "Le sujet est ouvert.");
  await see(bob.page.getByRole("button", { name: "Proposer une réflexion" }), "le bouton d'écriture de retour");
});

step("L'équipe crée un lien de nouveau mot de passe", async () => {
  const page = admin.page;
  await go(page, "/admin/membres");
  await page.getByLabel("Chercher un membre").fill(ANA.pseudo);
  const row = page.locator(".admin-row", { hasText: ANA.pseudo });
  await see(row, "Ana dans la liste des membres");
  await menu(row, `Actions pour ${ANA.pseudo}`, "Créer un lien de nouveau mot de passe");
  const box = dialog(page, "Lien de nouveau mot de passe");
  const link = await box.getByLabel("Lien à transmettre").inputValue();
  if (!link.startsWith(`${BASE}/reinitialisation#jeton=`)) throw new Error(`Lien inattendu : ${link.slice(0, 60)}`);
  await box.getByRole("button", { name: "Fermer" }).first().click();
  // Ana l'ouvre sur un autre appareil.
  const other = await open("ana, autre appareil");
  await other.page.goto(link, { waitUntil: "domcontentloaded" });
  changePassword(ANA, "nouveau-mot-de-passe-1");
  await other.page.getByLabel("Nouveau mot de passe").fill(ANA.password);
  await other.page.getByLabel("Confirme le mot de passe").fill(ANA.password);
  await other.page.getByRole("button", { name: "Enregistrer et me connecter" }).click();
  await signedInAs(other.page, ANA);
  // Le lien ne sert qu'une fois.
  const again = await open("lien déjà utilisé");
  await expectingRefusal(again, async () => {
    await again.page.goto(link, { waitUntil: "domcontentloaded" });
    await see(again.page.getByText(/n'est plus valable|a déjà servi|a expiré/), "le refus d'un lien déjà utilisé");
  });
  await again.context.close();
  // L'ancienne session d'Ana est fermée : elle continue sur le nouvel appareil.
  await ana.context.close();
  ana = other;
});

step("Un compte suspendu ne peut plus écrire, puis est rétabli", async () => {
  const page = admin.page;
  await page.getByLabel("Chercher un membre").fill(BOB.pseudo);
  const row = page.locator(".admin-row", { hasText: BOB.pseudo });
  await see(row, "Bob dans la liste des membres");
  await menu(row, `Actions pour ${BOB.pseudo}`, "Suspendre le compte");
  await dialog(page, "Suspendre le compte").getByRole("button", { name: "Suspendre" }).click();
  await toast(page, `Le compte de ${BOB.pseudo} est suspendu.`);
  await see(row.locator(".chip", { hasText: "Compte suspendu" }), "la marque « Compte suspendu »");
  const guest = await open("bob suspendu");
  await go(guest.page, "/connexion");
  await expectingRefusal(guest, async () => {
    await login(guest.page, BOB);
    await see(guest.page.locator(".notice-error"), "le refus de connexion d'un compte suspendu");
  });
  await guest.context.close();
  await menu(row, `Actions pour ${BOB.pseudo}`, "Rétablir le compte");
  await toast(page, `Le compte de ${BOB.pseudo} est rétabli.`);
  await gone(row.locator(".chip", { hasText: "Compte suspendu" }), "la marque « Compte suspendu »");
  // Bob avait été déconnecté : il se reconnecte.
  await bob.context.close();
  bob = await open("bob");
  await go(bob.page, "/connexion");
  await login(bob.page, BOB);
  await signedInAs(bob.page, BOB);
});

step("Avec un code d'accès, on ne s'inscrit pas sans le bon code", async () => {
  const page = admin.page;
  await go(page, "/admin/reglages");
  await page.getByRole("radio", { name: /^Avec un code/ }).check();
  await page.getByLabel("Code d'accès", { exact: true }).fill("Lapin-Rose");
  await page.getByRole("button", { name: "Enregistrer les réglages" }).click();
  await toast(page, "Réglages enregistrés.");
  const cleo = await open("cleo");
  await go(cleo.page, "/inscription");
  await expectingRefusal(cleo, async () => {
    await register(cleo.page, CLEO, "mauvais-code");
    await see(cleo.page.locator(".notice-error"), "le refus d'un mauvais code");
  });
  equal(await cleo.page.locator(".nav-account").count(), 0, "Compte créé avec un mauvais code");
  await cleo.page.getByLabel("Code d'accès").fill("lapin-rose"); // la casse ne compte pas
  await cleo.page.getByRole("button", { name: "Créer mon compte" }).click();
  await signedInAs(cleo.page, CLEO);
  state.created.push(CLEO);
  // Retour à des inscriptions ouvertes.
  await page.getByRole("radio", { name: /^Ouvertes/ }).check();
  await page.getByRole("button", { name: "Enregistrer les réglages" }).click();
  await toast(page, "Réglages enregistrés.");
  // Cléo supprime son compte.
  await go(cleo.page, "/compte");
  await cleo.page.getByRole("button", { name: "Réglages" }).click();
  await cleo.page.getByRole("button", { name: "Supprimer mon compte" }).click();
  const box = dialog(cleo.page, "Supprimer mon compte");
  await box.getByLabel("Mot de passe", { exact: true }).fill(CLEO.password);
  await box.getByRole("button", { name: "Supprimer définitivement" }).click();
  await until("le retour à l'accueil après la suppression", () => pathOf(cleo.page) === "/");
  equal(await cleo.page.locator(".nav-account").count(), 0, "Compte encore connecté après sa suppression");
  state.created = state.created.filter((who) => who !== CLEO);
  await cleo.context.close();
});

step("L'équipe met une image de profil au site, puis la retire", async () => {
  const page = admin.page;
  await go(page, "/admin/reglages");
  await see(page.getByRole("heading", { name: "Image de profil du site" }), "la carte de l'image de profil");
  if ((await page.locator(".brand-avatar").count()) > 0) {
    console.log("    (le site a déjà une image de profil : étape passée pour ne pas y toucher)");
    return;
  }
  // Un carré rose de 8 pixels, au format PNG.
  const png = await page.evaluate(async () => {
    const canvas = document.createElement("canvas");
    canvas.width = 8;
    canvas.height = 8;
    const context = canvas.getContext("2d");
    context.fillStyle = "#f8a8b6";
    context.fillRect(0, 0, 8, 8);
    return canvas.toDataURL("image/png").split(",")[1];
  });
  await page.locator('input[type="file"]').setInputFiles({ name: "profil.png", mimeType: "image/png", buffer: Buffer.from(png, "base64") });
  await toast(page, "Image de profil enregistrée.");
  const shown = page.locator(".brand-avatar");
  await see(shown, "l'image de profil dans l'en-tête");
  await until("l'image de profil chargée", () => shown.evaluate((image) => image.complete && image.naturalWidth > 0));
  // Elle est servie à tout le monde, sans compte.
  const guest = await open("visiteur de l'image");
  await go(guest.page, "/");
  await until("l'image de profil chargée pour un visiteur", () =>
    guest.page.locator(".brand-avatar").evaluate((image) => image.complete && image.naturalWidth > 0),
  );
  await guest.context.close();
  await page.getByRole("button", { name: "Retirer l'image" }).click();
  await toast(page, "Image de profil retirée.");
  await gone(shown, "l'image de profil dans l'en-tête");
});

step("Le compte liste les textes et change de mot de passe", async () => {
  const page = ana.page;
  await go(page, "/compte");
  await page.getByRole("button", { name: "Mes textes" }).click();
  await see(page.locator(".activity-item", { hasText: TEXT.ana.slice(0, 40) }), "la réflexion d'Ana dans ses textes");
  await page.getByRole("button", { name: "Réglages" }).click();
  const next = "encore-un-autre-mot-de-passe-1";
  await page.getByLabel("Mot de passe actuel").fill(ANA.password);
  await page.getByLabel("Nouveau mot de passe", { exact: true }).fill(next);
  await page.getByLabel("Confirme le nouveau mot de passe").fill(next);
  changePassword(ANA, next);
  await page.getByRole("button", { name: "Enregistrer" }).click();
  await see(page.locator(".toast-ok"), "la confirmation du changement de mot de passe");
  await page.getByRole("button", { name: "Me déconnecter" }).click();
  await see(page.getByRole("link", { name: "Connexion" }), "le lien de connexion après la déconnexion");
  await page.getByRole("link", { name: "Connexion" }).click();
  await login(page, ANA);
  await signedInAs(page, ANA);
});

step("Une sélection faite sans compte est retrouvée après la connexion", async () => {
  visitor = await open("visiteur");
  const page = visitor.page;
  await go(page, `/sujet/${state.slug}`);
  const target = card(page, TEXT.ana);
  await see(target, "la réflexion d'Ana pour un visiteur");
  const passage = "on a envie de rester";
  await dragSelect(page, target.locator(".node-body-text"), passage);
  await page.locator(".pick-pop button").click();
  const invite = dialog(page, "Rejoins la discussion");
  await invite.getByRole("link", { name: "J'ai déjà un compte" }).click();
  await login(page, BOB);
  await until("le retour sur le sujet", () => pathOf(page) === `/sujet/${state.slug}`);
  const box = dialog(page, "Approfondir ce passage");
  await see(box, "la fenêtre d'écriture rouverte après la connexion");
  equal(await box.locator("blockquote.quote").innerText(), passage, "Passage retrouvé après la connexion");
  // Un brouillon tapé puis abandonné est retrouvé en rouvrant la fenêtre.
  await box.getByLabel("Ton texte").fill("Un début de texte laissé en plan.");
  await box.getByRole("button", { name: "Fermer" }).last().click();
  await gone(box, "la fenêtre d'écriture");
  await dragSelect(page, target.locator(".node-body-text"), passage);
  await page.locator(".pick-pop button").click();
  equal(await dialog(page, "Approfondir ce passage").getByLabel("Ton texte").inputValue(), "Un début de texte laissé en plan.", "Brouillon retrouvé");
  await dialog(page, "Approfondir ce passage").getByLabel("Ton texte").fill("");
  await dialog(page, "Approfondir ce passage").getByRole("button", { name: "Fermer" }).last().click();
  await visitor.context.close();
});

step("Sur un téléphone, tout tient dans l'écran et la sélection propose une barre en bas", async () => {
  const phone = await open("téléphone", { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const page = phone.page;
  await go(page, "/connexion");
  await login(page, BOB);
  await signedInAs(page, BOB);
  const fits = async (label) => {
    await sleep(400);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    if (overflow > 1) throw new Error(`La page « ${label} » déborde de ${overflow}px sur un téléphone`);
  };
  await fits("accueil");
  await go(page, `/sujet/${state.slug}`);
  await see(card(page, TEXT.ana), "la réflexion d'Ana sur téléphone");
  await fits("sujet");
  await page.screenshot({ path: join(outDir, "telephone-sujet.png") });
  // Sélection au doigt : le système pose sa propre sélection, le site réagit au changement.
  const passage = "Le reste vient après";
  await card(page, TEXT.ana)
    .locator(".node-body-text")
    .evaluate((element, wanted) => {
      element.scrollIntoView({ block: "center", behavior: "instant" });
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(window.__rangeOf(element, wanted));
    }, passage);
  const bar = page.locator(".pick-bar button");
  await see(bar, "la barre du bas après une sélection au doigt");
  await page.screenshot({ path: join(outDir, "telephone-selection.png") });
  await bar.tap();
  await write(page, "Approfondir ce passage", TEXT.mobile, { quote: passage });
  await toast(page, "C'est publié");
  await go(page, `/sujet/${state.slug}/c/${state.anaNode}`);
  await see(card(page, TEXT.mobile), "le rebond écrit depuis le téléphone");
  await fits("texte");
  await go(page, `/sujet/${state.slug}/arbre`);
  await see(page.locator(".tree-card").first(), "l'arbre sur téléphone");
  await fits("arbre");
  await page.screenshot({ path: join(outDir, "telephone-arbre.png") });
  await go(page, "/compte");
  await fits("compte");
  await phone.context.close();
});

step("L'équipe nomme une modératrice, qui accède à la modération", async () => {
  const page = admin.page;
  await go(page, "/admin/membres");
  await page.getByLabel("Chercher un membre").fill(ANA.pseudo);
  const row = page.locator(".admin-row", { hasText: ANA.pseudo });
  await see(row, "Ana dans la liste des membres");
  await menu(row, `Actions pour ${ANA.pseudo}`, "Nommer à la modération");
  await toast(page, `${ANA.pseudo} fait partie de la modération.`);
  // Chez Ana, le lien vers l'espace de l'équipe apparaît. Elle n'y voit que ce qui concerne la modération.
  await go(ana.page, "/");
  await ana.page.getByRole("link", { name: /^Admin/ }).click();
  await until("l'arrivée d'Ana dans l'espace de l'équipe", () => pathOf(ana.page).startsWith("/admin"));
  const tabs = ana.page.locator(".tabs");
  await see(tabs.getByRole("link", { name: /^Modération/ }), "la rubrique Modération");
  await see(tabs.getByRole("link", { name: /^Membres/ }), "la rubrique Membres");
  equal(await tabs.getByRole("link").count(), 2, "Nombre de rubriques pour une modératrice");
  // Les réglages et les sujets restent réservés à l'administration.
  const refused = await api(ana, "GET", "/api/admin/settings");
  equal(refused.status, 403, "Réponse aux réglages demandés par une modératrice");
  // Depuis un sujet, elle peut masquer un texte.
  await go(ana.page, `/sujet/${state.slug}/c/${state.bobNode}`);
  await ana.page.locator(".focus").getByRole("button", { name: "Actions sur ce texte" }).click();
  await see(ana.page.getByRole("menuitem", { name: "Masquer" }), "l'action « Masquer » pour une modératrice");
  await ana.page.keyboard.press("Escape");
  await menu(row, `Actions pour ${ANA.pseudo}`, "Retirer de la modération");
  await toast(page, `${ANA.pseudo} ne fait plus partie de l'équipe.`);
  await go(ana.page, "/");
  await signedInAs(ana.page, ANA);
  equal(await ana.page.getByRole("link", { name: /^Admin/ }).count(), 0, "Lien « Admin » après le retrait de la modération");
});

step("L'équipe exporte l'arbre du sujet en texte", async () => {
  const page = admin.page;
  await go(page, `/sujet/${state.slug}/arbre`);
  const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Exporter" }).click()]);
  equal(download.suggestedFilename(), `${state.slug}.md`, "Nom du fichier exporté");
  const text = readFileSync(await download.path(), "utf8");
  equal(text.startsWith(`# ${TOPIC.title}`), true, "Titre du sujet en tête de l'export");
  equal(text.includes(TEXT.ana), true, "Réflexion d'Ana dans l'export");
  equal(text.includes(`(sur « ${TEXT.anaPassage} »)`), true, "Passage cité dans l'export");
  equal(text.includes(`**${BOB.pseudo}**`), true, "Auteur d'un rebond dans l'export");
});

step("Une longue liste s'affiche par pages de trente", async () => {
  // L'équipe n'a pas de limite d'écriture. Elle remplit le sujet par l'API, depuis un autre poste.
  const robot = await open("équipe, par l'API");
  const signed = await api(robot, "POST", "/api/auth/login", { email: ADMIN.email, key: keyOf(ADMIN.email, ADMIN.password) });
  equal(signed.status, 200, "Connexion de l'équipe par l'API");
  const post = async (data) => {
    const answer = await api(robot, "POST", `/api/topics/${state.slug}/nodes`, data);
    if (answer.status >= 300) throw new Error(`Texte refusé par l'API (${answer.status})`);
    return answer.body;
  };
  const first = await post({ body: "Première réflexion d'une longue série, pour vérifier l'affichage par pages." });
  for (let i = 2; i <= 32; i++) await post({ body: `Réflexion numéro ${i} d'une longue série.` });
  for (let i = 1; i <= 31; i++) await post({ parentId: first.id, body: `Rebond numéro ${i} d'une longue série.` });
  const snapshot = (await api(robot, "GET", `/api/topics/${state.slug}`)).body.snapshot;
  const roots = snapshot.nodes.filter((node) => node.parentId === null).length;
  await robot.context.close();

  const page = admin.page;
  await go(page, `/sujet/${state.slug}`);
  const cards = page.locator(".node-list .node-card");
  await until("les trente premières réflexions", async () => (await cards.count()) === 30);
  const more = page.locator(".list-more button");
  await see(more, "le bouton qui affiche la suite");
  equal((await more.innerText()).trim(), `Afficher ${roots - 30} réflexions de plus`, "Libellé du bouton de suite");
  // En approchant du bas de la liste, la suite arrive toute seule.
  await more.scrollIntoViewIfNeeded();
  await until("toutes les réflexions affichées", async () => (await cards.count()) === roots);
  await gone(more, "le bouton de suite, une fois tout affiché");
  // En revenant d'un texte, on retrouve la liste telle qu'on l'avait laissée, au même endroit.
  await cards.last().scrollIntoViewIfNeeded();
  const left = await page.evaluate(() => window.scrollY);
  await cards.last().locator("a.node-link-quiet").click();
  await until("l'ouverture du dernier texte de la liste", () => pathOf(page).includes("/c/"));
  await page.goBack();
  await until("la liste entière au retour", async () => (await cards.count()) === roots);
  await until("le retour au même endroit de la page", async () => Math.abs((await page.evaluate(() => window.scrollY)) - left) < 200);

  // Un texte très discuté : trente rebonds d'abord. Celui qu'on publie se montre, même s'il arrive au bout de la liste.
  await go(page, `/sujet/${state.slug}/c/${first.id}`);
  await until("les trente premiers rebonds", async () => (await cards.count()) === 30);
  await see(page.locator(".list-more button", { hasText: "Afficher 1 rebond de plus" }), "le bouton « Afficher 1 rebond de plus »");
  await page.getByRole("button", { name: "Rebondir sur l'ensemble" }).click();
  await write(page, "Rebondir sur ce texte", TEXT.longTail);
  await toast(page, "C'est publié");
  await until("la liste dépliée jusqu'au nouveau rebond", async () => (await cards.count()) === 32);
  await until("le nouveau rebond amené à l'écran", async () => {
    const box = await card(page, TEXT.longTail).boundingBox();
    return box !== null && box.y >= 0 && box.y + box.height <= 900;
  });
});

step("Le ménage : le sujet et les comptes de test sont supprimés", async () => {
  const page = admin.page;
  await go(page, "/admin/sujets");
  const row = page.locator(".admin-row", { hasText: TOPIC.title });
  await menu(row, `Autres actions pour « ${TOPIC.title} »`, "Supprimer");
  await dialog(page, "Supprimer «").getByRole("button", { name: "Supprimer le sujet" }).click();
  await toast(page, "Sujet supprimé.");
  await gone(row, "le sujet supprimé dans la liste");
  state.topicId = "";
  // Le sujet disparaît pour ceux qui le regardaient.
  await go(ana.page, `/sujet/${state.slug}`);
  await expectingRefusal(ana, () => see(ana.page.getByText("Ce sujet n'existe pas"), "la page d'un sujet supprimé"));
  for (const [session, who] of [
    [ana, ANA],
    [bob, BOB],
  ]) {
    await go(session.page, "/compte");
    await session.page.getByRole("button", { name: "Réglages" }).click();
    await session.page.getByRole("button", { name: "Supprimer mon compte" }).click();
    const box = dialog(session.page, "Supprimer mon compte");
    await box.getByLabel("Mot de passe", { exact: true }).fill(who.password);
    await box.getByRole("button", { name: "Supprimer définitivement" }).click();
    await until(`la suppression du compte ${who.pseudo}`, () => pathOf(session.page) === "/");
    state.created = state.created.filter((entry) => entry !== who);
  }
  if (state.registration !== "open") {
    await api(admin, "PUT", "/api/admin/settings", { ...(await api(admin, "GET", "/api/admin/settings")).body, registration: state.registration });
  }
});

/** Ménage de secours, quand un parcours s'est arrêté en route. */
async function rescue() {
  if (!admin) return;
  try {
    for (const topic of (await api(admin, "GET", "/api/topics")).body?.topics ?? []) {
      if (topic.title === TOPIC.title) await api(admin, "DELETE", `/api/topics/${topic.id}`);
    }
    for (const who of state.created) {
      // Un compte suspendu ne peut pas se connecter : on le rétablit d'abord.
      const found = (await api(admin, "GET", `/api/admin/users?q=${encodeURIComponent(who.pseudo)}&offset=0`)).body?.users ?? [];
      for (const user of found) {
        if (user.pseudo === who.pseudo && user.status === "banned") await api(admin, "PATCH", `/api/admin/users/${user.id}`, { status: "active" });
      }
      const context = await browser.newContext({ extraHTTPHeaders: { "CF-Connecting-IP": "10.77.250.1" } });
      const session = { context };
      for (const password of [who.password, ...who.previous]) {
        const key = keyOf(who.email, password);
        if ((await api(session, "POST", "/api/auth/login", { email: who.email, key })).status !== 200) continue;
        await api(session, "POST", "/api/auth/delete", { key });
        break;
      }
      await context.close();
    }
    const settings = (await api(admin, "GET", "/api/admin/settings")).body;
    if (settings && settings.registration !== state.registration) {
      await api(admin, "PUT", "/api/admin/settings", { ...settings, registration: state.registration });
    }
  } catch (error) {
    console.error(`  (ménage de secours incomplet : ${error.message})`);
  }
}

/* ---- Lancement ---- */

rmSync(outDir, { recursive: true, force: true });
mkdirSync(outDir, { recursive: true });
browser = await chromium.launch({ headless: !process.env.E2E_HEADED });
const started = Date.now();
let failed = null;

for (const [index, { title, action }] of steps.entries()) {
  const from = Date.now();
  try {
    await action();
    console.log(`  ✓ ${title} (${((Date.now() - from) / 1000).toFixed(1)} s)`);
  } catch (error) {
    failed = { title, error };
    console.log(`  ✗ ${title}`);
    console.log(`    ${error.message.split("\n")[0]}`);
    for (const session of sessions) {
      if (session.page.isClosed()) continue;
      const file = join(outDir, `echec-${index + 1}-${session.name.replace(/[^a-z0-9]+/gi, "-")}.png`);
      await session.page.screenshot({ path: file }).catch(() => undefined);
    }
    break;
  }
}

if (failed) await rescue();
await browser.close();

if (problems.length > 0) {
  console.log("\nMessages d'erreur ou d'avertissement relevés dans la console du navigateur :");
  for (const problem of [...new Set(problems)]) console.log(`  - ${problem}`);
}
const seconds = ((Date.now() - started) / 1000).toFixed(0);
if (failed) {
  console.log(`\nÉchec à l'étape « ${failed.title} » après ${seconds} s. Captures d'écran dans tests/e2e/output/.`);
  process.exit(1);
}
if (problems.length > 0) {
  console.log(`\nLes ${steps.length} parcours passent, mais la console du navigateur n'est pas propre.`);
  process.exit(1);
}
console.log(`\nLes ${steps.length} parcours passent, sans message d'erreur dans la console (${seconds} s).`);
