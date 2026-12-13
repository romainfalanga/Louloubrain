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
/** La lecture ouverte : panneau de côté sur un grand écran, feuille du bas sur un téléphone. */
const reader = (page) => page.locator(".reader-side, .sheet");
/** Un rebond (ou une réflexion) dans la liste de la lecture. Les listes n'affichent que le début des textes. */
const reply = (page, text) => page.locator(".reply", { hasText: text.slice(0, 40) });
/** Une carte de l'arbre. */
const treeCard = (page, text) => page.locator(".tree-card", { hasText: text.slice(0, 24) });
const nodeOf = (page) => pathOf(page).split("/c/")[1] ?? "";

/** L'arbre glisse un instant quand la lecture s'ouvre ou se ferme : on attend qu'il soit posé. */
async function settled(page) {
  await page.locator(".tree-canvas").waitFor({ state: "attached" });
  await page.waitForFunction(() => !document.querySelector(".tree-canvas.tree-gliding"));
  await sleep(120);
}

/** Choisit une carte de l'arbre, après l'avoir cadré en entier pour qu'elle soit à l'écran. */
async function pick(page, text) {
  await settled(page);
  await page.getByRole("button", { name: "Voir tout l'arbre" }).click();
  await settled(page);
  await treeCard(page, text).locator(".tree-card-main").click();
  await see(reader(page), "la lecture ouverte");
  await settled(page);
}

/** Attend que la lecture montre un autre texte que `previous`, et renvoie son identifiant. */
async function moved(page, previous, what) {
  await until(what, () => nodeOf(page) !== "" && nodeOf(page) !== previous);
  return nodeOf(page);
}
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
  // La lecture vient peut-être de s'ouvrir : on attend la fin de son animation, sinon le texte bouge sous la souris.
  await sleep(350);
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
const state = { slug: "", topicId: "", registration: "open", anaNode: "", bobNode: "", wholeNode: "", deepNode: "", created: [] };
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
  await see(admin.page.getByText("L'arbre poussera dès la première réflexion"), "l'arbre vide du sujet");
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
  // Le texte publié s'ouvre en lecture, et sa carte apparaît dans l'arbre.
  state.anaNode = await moved(ana.page, "", "l'ouverture de la réflexion d'Ana");
  await see(reader(ana.page).locator(".reader-text", { hasText: TEXT.ana }), "la réflexion d'Ana en lecture");
  await see(treeCard(ana.page, TEXT.ana), "la carte d'Ana dans l'arbre");
  await see(ana.page.locator(".topic-bar-stats", { hasText: "1 réflexion" }), "le compteur de réflexions");
});

step("Un membre choisit une carte de l'arbre, sélectionne un passage et l'approfondit", async () => {
  bob = await open("bob");
  await go(bob.page, "/inscription");
  await register(bob.page, BOB);
  state.created.push(BOB);
  await signedInAs(bob.page, BOB);
  await go(bob.page, `/sujet/${state.slug}`);
  await pick(bob.page, TEXT.ana);
  equal(nodeOf(bob.page), state.anaNode, "Texte ouvert depuis l'arbre");
  const text = reader(bob.page).locator(".reader-text");
  await see(text, "le texte d'Ana en lecture");
  await dragSelect(bob.page, text, TEXT.anaPassage);
  const button = bob.page.locator(".pick-pop button");
  await see(button, "le bouton « Approfondir ce passage »");
  equal((await button.innerText()).trim(), "Approfondir ce passage", "Libellé du bouton de sélection");
  await button.click();
  await write(bob.page, "Approfondir ce passage", TEXT.bob, { quote: TEXT.anaPassage });
  await toast(bob.page, "C'est publié");
  // Le rebond s'ouvre en lecture : on voit à quel passage il répond.
  state.bobNode = await moved(bob.page, state.anaNode, "l'ouverture du rebond de Bob");
  await see(reader(bob.page).locator(".reader-text", { hasText: TEXT.bob }), "le rebond de Bob en lecture");
  equal((await reader(bob.page).locator(".reader-context-quote").innerText()).trim(), TEXT.anaPassage, "Passage cité au-dessus du rebond");
  await see(treeCard(bob.page, TEXT.bob), "la carte du rebond dans l'arbre");
  // Le lien de contexte ramène au texte d'Ana, où le passage est surligné.
  await reader(bob.page).locator(".reader-context").click();
  await until("le retour au texte d'Ana", () => nodeOf(bob.page) === state.anaNode);
  await see(reader(bob.page).locator("mark.passage", { hasText: TEXT.anaPassage }), "le passage surligné dans le texte d'Ana");
  await see(reply(bob.page, TEXT.bob), "le rebond de Bob sous le texte d'Ana");
  await see(bob.page.getByRole("heading", { name: "1 rebond" }), "le titre « 1 rebond »");
});

step("L'autrice est prévenue en direct", async () => {
  // La page d'Ana est restée ouverte sur son texte : tout arrive sans recharger.
  await see(ana.page.locator(".toast", { hasText: `${BOB.pseudo} vient de rebondir sur ton texte` }), "le message en direct");
  await see(reply(ana.page, TEXT.bob), "le rebond de Bob chez Ana");
  await see(treeCard(ana.page, TEXT.bob), "la carte du rebond dans l'arbre d'Ana");
  await see(ana.page.locator(".nav-account .bubble", { hasText: "1" }), "la pastille de nouveau rebond");
  await see(ana.page.locator(".topic-bar-stats", { hasText: "1 rebond" }), "le compteur de rebonds du sujet");
});

step("Un soutien se voit en direct", async () => {
  const heart = reader(bob.page).getByRole("button", { name: "Soutenir ce texte, 0 soutien" });
  await heart.click();
  await see(reader(bob.page).getByRole("button", { name: "Soutenir ce texte, 1 soutien", pressed: true }), "le soutien pris en compte");
  await until("le soutien affiché chez Ana", async () => (await reader(ana.page).locator(".reader-actions .heart").innerText()).trim() === "1");
});

step("On peut rebondir sur l'ensemble d'un texte, et voir les rebonds d'un passage", async () => {
  await go(admin.page, `/sujet/${state.slug}/c/${state.anaNode}`);
  await reader(admin.page).getByRole("button", { name: "Rebondir sur l'ensemble" }).click();
  await write(admin.page, "Rebondir sur ce texte", TEXT.whole);
  await toast(admin.page, "C'est publié");
  state.wholeNode = await moved(admin.page, state.anaNode, "l'ouverture du rebond de l'équipe");
  await see(reader(admin.page).locator(".reader-context", { hasText: "Rebond sur l'ensemble" }), "le contexte « Rebond sur l'ensemble »");
  // Chez Bob, le nouveau rebond arrive en direct.
  await see(reply(bob.page, TEXT.whole), "le rebond de l'équipe chez Bob, en direct");
  await see(bob.page.getByRole("heading", { name: "2 rebonds" }), "le titre « 2 rebonds »");
  // Un clic sur le passage surligné ne montre que les rebonds qui le concernent.
  await reader(bob.page).locator("mark.passage").first().click();
  const pop = bob.page.locator(".passage-pop");
  await see(pop.locator(".reply", { hasText: TEXT.bob.slice(0, 40) }), "le rebond sur le passage");
  equal(await pop.locator(".reply", { hasText: TEXT.whole.slice(0, 40) }).count(), 0, "Rebond sur l'ensemble dans la fenêtre du passage");
  // Échap ferme d'abord cette fenêtre, pas la lecture.
  await bob.page.keyboard.press("Escape");
  await gone(pop, "la fenêtre des rebonds du passage");
  await see(reader(bob.page), "la lecture restée ouverte");
});

step("La discussion s'approfondit et on remonte de texte en texte", async () => {
  // Ana ouvre le rebond de Bob depuis la notification de son compte.
  await go(ana.page, "/compte");
  const received = ana.page.locator(".activity-item", { hasText: BOB.pseudo });
  await see(received, "le rebond reçu dans le compte d'Ana");
  await see(received.locator(".chip", { hasText: "Nouveau" }), "la marque « Nouveau »");
  await received.click();
  await until("l'ouverture du rebond de Bob", () => nodeOf(ana.page) === state.bobNode);
  await gone(ana.page.locator(".nav-account .bubble"), "la pastille une fois les rebonds vus");
  await settled(ana.page);
  await dragSelect(ana.page, reader(ana.page).locator(".reader-text"), TEXT.bobPassage);
  await ana.page.locator(".pick-pop button").click();
  await write(ana.page, "Approfondir ce passage", TEXT.anaDeep, { quote: TEXT.bobPassage });
  await toast(ana.page, "C'est publié");
  state.deepNode = await moved(ana.page, state.bobNode, "l'ouverture du rebond d'Ana");
  // Dans l'arbre, le chemin jusqu'au texte lu est mis en avant : Ana, Bob, puis ce rebond.
  await until("le chemin mis en avant dans l'arbre", async () => (await ana.page.locator(".tree-card-lit").count()) === 3);
  // Le contexte remonte d'un texte à la fois, jusqu'au sujet.
  await see(reader(ana.page).locator(".reader-context", { hasText: `dans le texte de ${BOB.pseudo}` }), "le contexte du rebond d'Ana");
  await reader(ana.page).locator(".reader-context").click();
  await until("la remontée au rebond de Bob", () => nodeOf(ana.page) === state.bobNode);
  await reader(ana.page).locator(".reader-context").click();
  await until("la remontée au texte d'Ana", () => nodeOf(ana.page) === state.anaNode);
  await see(ana.page.getByText("3 dans toute la branche"), "le total de la branche");
  await reader(ana.page).locator(".reader-context").click();
  await until("la remontée à la présentation du sujet", () => pathOf(ana.page) === `/sujet/${state.slug}/presentation`);
  await go(ana.page, `/sujet/${state.slug}/c/${state.anaNode}`);
});

step("On peut réagir à un passage de la présentation du sujet", async () => {
  const page = bob.page;
  await go(page, `/sujet/${state.slug}`);
  await settled(page);
  await page.locator(".topic-about").click();
  await until("l'ouverture de la présentation", () => pathOf(page) === `/sujet/${state.slug}/presentation`);
  const intro = reader(page).locator(".reader-text");
  await see(intro, "la présentation du sujet");
  await dragSelect(page, intro, TOPIC.introPassage);
  const button = page.locator(".pick-pop button");
  await see(button, "le bouton « Réagir à ce passage »");
  equal((await button.innerText()).trim(), "Réagir à ce passage", "Libellé du bouton sur la présentation");
  await button.click();
  await write(page, "Réagir à ce passage", TEXT.bobIntro, { quote: TOPIC.introPassage });
  await toast(page, "C'est publié");
  await moved(page, "", "l'ouverture de la réflexion de Bob");
  await see(reader(page).locator(".reader-context-quote", { hasText: TOPIC.introPassage }), "la réflexion avec son passage");
  // Retour à la présentation : le passage est surligné et mène à la réflexion.
  await reader(page).locator(".reader-context").click();
  await until("le retour à la présentation", () => pathOf(page) === `/sujet/${state.slug}/presentation`);
  await reader(page).locator(".reader-text mark.passage").click();
  await see(page.locator(".passage-pop .reply", { hasText: TEXT.bobIntro.slice(0, 40) }), "la réflexion liée au passage");
  await page.keyboard.press("Escape");
  // Tri : la réflexion la plus discutée passe en tête.
  const first = reader(page).locator(".reply-list .reply").first();
  await reader(page).getByRole("button", { name: "Discutées" }).click();
  await until("le tri par discussion", async () => (await first.innerText()).includes(ANA.pseudo));
  await reader(page).getByRole("button", { name: "Récentes" }).click();
  await until("le tri par date", async () => (await first.innerText()).includes(BOB.pseudo));
});

step("L'arbre montre toute la discussion", async () => {
  const page = bob.page;
  await page.locator(".reader-close").click();
  await until("le retour à l'arbre seul", () => pathOf(page) === `/sujet/${state.slug}`);
  await gone(reader(page), "la lecture");
  // Le sujet, deux réflexions, trois rebonds.
  await until("les six cartes de l'arbre", async () => (await page.locator(".tree-card").count()) === 6);
  equal(await page.locator(".tree-link").count(), 5, "Nombre de liens dans l'arbre");
  await pick(page, TEXT.bob);
  const panel = reader(page);
  await see(panel.locator(".reader-text", { hasText: TEXT.bob }), "le texte complet dans la lecture");
  equal((await panel.locator(".reader-context-quote").innerText()).trim(), TEXT.anaPassage, "Passage cité dans la lecture");
  equal((await page.locator(".tree-card-lit, .tree-card-selected").count()) >= 2, true, "Chemin mis en avant jusqu'au texte choisi");
  await until("la carte choisie entièrement visible à côté du panneau", async () => {
    const chosen = await page.locator(".tree-card-selected").boundingBox();
    const cover = await panel.boundingBox();
    return chosen.x + chosen.width <= cover.x;
  });
  // Bouton Retour : il revient d'un texte à la fois, jusqu'à l'arbre seul.
  await panel.locator(".reply").first().click();
  await until("l'ouverture du rebond d'Ana", () => nodeOf(page) === state.deepNode);
  await page.goBack();
  await until("Retour : le rebond de Bob", () => nodeOf(page) === state.bobNode);
  await page.goBack();
  await until("Retour : l'arbre seul", () => pathOf(page) === `/sujet/${state.slug}`);
  await gone(panel, "la lecture après Retour");
  // Deux textes ouverts, puis la croix : on revient à l'arbre seul, et Retour quitte le sujet.
  await page.goto(`${BASE}/charte`, { waitUntil: "domcontentloaded" });
  await go(page, `/sujet/${state.slug}`);
  await pick(page, TEXT.bob);
  await panel.locator(".reply").first().click();
  await until("l'ouverture du rebond d'Ana", () => nodeOf(page) === state.deepNode);
  await page.locator(".reader-close").click();
  await until("la croix ramène à l'arbre seul", () => pathOf(page) === `/sujet/${state.slug}`);
  await sleep(300);
  await page.goBack();
  await until("Retour quitte le sujet", () => pathOf(page) === "/charte");
  await page.goForward();
  await until("le retour sur le sujet", () => pathOf(page) === `/sujet/${state.slug}`);
  // Échap ferme la lecture, même quand le focus est resté sur l'arbre.
  await pick(page, TEXT.bob);
  await page.keyboard.press("Escape");
  await until("Échap ferme la lecture", () => pathOf(page) === `/sujet/${state.slug}`);
  await gone(panel, "la lecture après Échap");
  await settled(page);
  // Zoom.
  const zoom = async () => Number.parseInt(await page.locator(".tree-zoom").innerText(), 10);
  const before = await zoom();
  await page.getByRole("button", { name: "Zoom avant" }).click();
  await until("le zoom avant", async () => (await zoom()) > before);
  await page.getByRole("button", { name: "Voir tout l'arbre" }).click();
  await settled(page);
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
  await page.getByRole("button", { name: "Voir tout l'arbre" }).click();
  await settled(page);
  // Replier puis déplier une branche.
  await treeCard(page, TEXT.ana).locator(".tree-fold").click();
  await until("la branche repliée", async () => (await page.locator(".tree-card").count()) === 3);
  await page.getByRole("button", { name: "Tout déplier" }).click();
  await until("la branche dépliée", async () => (await page.locator(".tree-card").count()) === 6);
  // Les anciennes adresses de l'arbre mènent au même endroit.
  await go(page, `/sujet/${state.slug}/arbre?c=${state.bobNode}`);
  await until("l'ancienne adresse d'un texte", () => nodeOf(page) === state.bobNode);
  await see(page.locator(".tree-card-selected", { hasText: TEXT.bob.slice(0, 24) }), "le texte désigné par l'adresse, sélectionné");
  await see(reader(page).locator(".reader-text", { hasText: TEXT.bob }), "la lecture ouverte à l'arrivée");
});

step("Un texte sans rebond se modifie et se supprime", async () => {
  const page = admin.page;
  await go(page, `/sujet/${state.slug}/c/${state.wholeNode}`);
  await see(reader(page).locator(".reader-text", { hasText: TEXT.whole }), "le rebond de l'équipe");
  await see(reply(ana.page, TEXT.whole), "le rebond de l'équipe chez Ana");
  await menu(reader(page), "Actions sur ce texte", "Modifier");
  await write(page, "Modifier mon texte", TEXT.wholeEdited, { button: "Enregistrer" });
  await toast(page, "Modification enregistrée.");
  await see(reader(page).getByText("modifié"), "la mention « modifié »");
  await see(reply(ana.page, TEXT.wholeEdited), "la modification chez Ana, en direct");
  // Un texte qui a reçu des rebonds ne se modifie plus.
  await go(bob.page, `/sujet/${state.slug}/c/${state.bobNode}`);
  await reader(bob.page).getByRole("button", { name: "Actions sur ce texte" }).click();
  await see(bob.page.getByRole("menuitem").first(), "le menu du texte de Bob");
  equal(await bob.page.getByRole("menuitem", { name: "Modifier" }).count(), 0, "« Modifier » proposé sur un texte qui a des rebonds");
  await bob.page.keyboard.press("Escape");
  // Suppression.
  await menu(reader(page), "Actions sur ce texte", "Supprimer");
  const confirm = dialog(page, "Supprimer ce texte");
  await confirm.getByRole("button", { name: "Supprimer" }).click();
  await toast(page, "Texte supprimé.");
  await gone(treeCard(page, TEXT.wholeEdited), "la carte du rebond supprimé");
  await gone(reply(ana.page, TEXT.wholeEdited), "le rebond supprimé chez Ana, en direct");
  await see(ana.page.getByRole("heading", { name: "1 rebond" }), "le titre revenu à « 1 rebond »");
});

step("Un signalement arrive à l'équipe, qui peut masquer puis republier", async () => {
  // Ana signale le rebond de Bob.
  await reply(ana.page, TEXT.bob).click();
  await until("l'ouverture du rebond de Bob chez Ana", () => nodeOf(ana.page) === state.bobNode);
  await menu(reader(ana.page), "Actions sur ce texte", "Signaler");
  const report = dialog(ana.page, "Signaler ce texte");
  await report.getByLabel(/Qu'est-ce qui pose problème/).fill("Test du signalement.");
  await report.getByRole("button", { name: "Envoyer le signalement" }).click();
  await toast(ana.page, "Merci, ton signalement a été transmis");
  await see(reader(ana.page).locator(".chip", { hasText: "Signalé par toi" }), "la marque « Signalé par toi »");
  await reader(ana.page).locator(".reader-context").click();
  await until("le retour d'Ana à son texte", () => nodeOf(ana.page) === state.anaNode);
  // L'équipe le voit, avec la pastille dans l'en-tête.
  const page = admin.page;
  await go(page, "/admin/moderation");
  await see(page.getByRole("heading", { name: /Signalements \([1-9]/ }), "le signalement dans la modération");
  const item = page.locator(".mod-item", { hasText: TEXT.bob });
  await see(item.getByText("Test du signalement."), "le motif du signalement");
  await item.getByRole("button", { name: "Masquer le texte" }).click();
  await toast(page, "Texte masqué.");
  // Chez Ana, le rebond et ce qui en dépend disparaissent en direct, dans la lecture comme dans l'arbre.
  await gone(reply(ana.page, TEXT.bob), "le rebond masqué chez Ana");
  await gone(treeCard(ana.page, TEXT.bob), "la carte du rebond masqué chez Ana");
  await see(ana.page.getByText("Personne n'a encore rebondi"), "l'état vide après le masquage");
  // Bob, lui, voit que son texte est masqué.
  await go(bob.page, `/sujet/${state.slug}/c/${state.bobNode}`);
  await see(reader(bob.page).locator(".chip", { hasText: "Masqué par la modération" }), "la marque « Masqué » pour l'auteur");
  // L'équipe le republie.
  const hidden = page.locator(".mod-item", { hasText: TEXT.bob });
  await see(hidden.getByRole("button", { name: "Republier" }), "le texte dans la liste des textes masqués");
  await hidden.getByRole("button", { name: "Republier" }).click();
  await toast(page, "Texte republié.");
  await see(reply(ana.page, TEXT.bob), "le rebond de retour chez Ana, en direct");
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
  const pending = await moved(ana.page, "", "l'ouverture du texte en attente");
  await see(reader(ana.page).locator(".chip", { hasText: "En attente de validation" }), "la marque d'attente chez l'autrice");
  await sleep(600);
  equal(await treeCard(bob.page, TEXT.premoderated).count(), 0, "Texte en attente visible par un autre membre");
  await go(page, "/admin/moderation");
  const item = page.locator(".mod-item", { hasText: TEXT.premoderated });
  await item.getByRole("button", { name: "Publier" }).click();
  await toast(page, "Texte publié.");
  await see(treeCard(bob.page, TEXT.premoderated), "le texte validé chez Bob, en direct");
  await gone(reader(ana.page).locator(".chip", { hasText: "En attente" }), "la marque d'attente une fois le texte validé");
  // L'équipe le distingue.
  await go(page, `/sujet/${state.slug}/c/${pending}`);
  await menu(reader(page), "Actions sur ce texte", "Marquer comme coup de cœur");
  await toast(page, "Coup de cœur ajouté.");
  await until("le coup de cœur chez Bob, en direct", async () => (await treeCard(bob.page, TEXT.premoderated).locator(".tree-card-star").count()) === 1);
  // Retour à une publication immédiate.
  await go(page, `/admin/sujets?modifier=${state.topicId}`);
  await page.getByRole("checkbox", { name: /Relire chaque texte/ }).uncheck();
  await page.getByRole("button", { name: "Enregistrer" }).click();
  await toast(page, "Sujet enregistré.");
});

step("Un sujet clos se lit mais n'accepte plus de texte", async () => {
  const page = admin.page;
  await until("le retour à la liste des sujets", () => pathOf(page) === "/admin/sujets");
  await go(bob.page, `/sujet/${state.slug}/c/${state.anaNode}`);
  await see(reader(bob.page).getByRole("button", { name: "Rebondir sur l'ensemble" }), "le bouton « Rebondir » sur un sujet ouvert");
  const row = page.locator(".admin-row", { hasText: TOPIC.title });
  await row.getByRole("button", { name: "Clore" }).click();
  await toast(page, "Le sujet est clos.");
  // En direct chez Bob.
  await see(bob.page.getByText("Ce sujet est clos"), "le bandeau du sujet clos");
  equal(await bob.page.getByRole("button", { name: "Proposer une réflexion" }).count(), 0, "Bouton d'écriture sur un sujet clos");
  equal(await bob.page.getByRole("button", { name: "Rebondir sur l'ensemble" }).count(), 0, "Bouton « Rebondir » sur un sujet clos");
  await see(reader(bob.page).locator(".reader-text", { hasText: TEXT.ana }), "le texte toujours lisible");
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
  await pick(page, TEXT.ana);
  const text = reader(page).locator(".reader-text");
  await see(text, "la réflexion d'Ana pour un visiteur");
  const passage = "on a envie de rester";
  await dragSelect(page, text, passage);
  await page.locator(".pick-pop button").click();
  const invite = dialog(page, "Rejoins la discussion");
  await invite.getByRole("link", { name: "J'ai déjà un compte" }).click();
  await login(page, BOB);
  await until("le retour sur le texte", () => nodeOf(page) === state.anaNode);
  const box = dialog(page, "Approfondir ce passage");
  await see(box, "la fenêtre d'écriture rouverte après la connexion");
  equal(await box.locator("blockquote.quote").innerText(), passage, "Passage retrouvé après la connexion");
  // Un brouillon tapé puis abandonné est retrouvé en rouvrant la fenêtre.
  await box.getByLabel("Ton texte").fill("Un début de texte laissé en plan.");
  await box.getByRole("button", { name: "Fermer" }).last().click();
  await gone(box, "la fenêtre d'écriture");
  await dragSelect(page, text, passage);
  await page.locator(".pick-pop button").click();
  equal(await dialog(page, "Approfondir ce passage").getByLabel("Ton texte").inputValue(), "Un début de texte laissé en plan.", "Brouillon retrouvé");
  await dialog(page, "Approfondir ce passage").getByLabel("Ton texte").fill("");
  await dialog(page, "Approfondir ce passage").getByRole("button", { name: "Fermer" }).last().click();
  await visitor.context.close();
});

step("Sur un téléphone, l'arbre tient dans l'écran et la lecture s'ouvre dans une feuille", async () => {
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
  await see(page.locator(".tree-card").first(), "l'arbre sur téléphone");
  await see(page.locator(".tree-fab"), "le bouton d'écriture posé sur l'arbre");
  await fits("arbre");
  // La page d'un sujet ne défile pas : l'arbre occupe tout l'écran.
  equal(await page.evaluate(() => document.documentElement.scrollHeight <= window.innerHeight + 1), true, "Page du sujet sans défilement");
  await page.screenshot({ path: join(outDir, "telephone-arbre.png") });
  // Toucher une carte ouvre la lecture dans une feuille, la carte reste visible au-dessus.
  await settled(page);
  await page.locator(".tree-card", { hasText: TEXT.ana.slice(0, 24) }).locator(".tree-card-main").tap();
  const sheet = page.locator(".sheet");
  await see(sheet.locator(".reader-text", { hasText: TEXT.ana }), "le texte d'Ana dans la feuille");
  await settled(page);
  await until("la carte choisie visible au-dessus de la feuille", async () => {
    const chosen = await page.locator(".tree-card-selected").boundingBox();
    const cover = await sheet.boundingBox();
    return chosen.y + chosen.height <= cover.y + 1;
  });
  await fits("lecture");
  await page.screenshot({ path: join(outDir, "telephone-lecture.png") });
  // La poignée agrandit la feuille.
  const height = async () => (await sheet.boundingBox()).height;
  const half = await height();
  await page.locator(".sheet-handle").tap();
  await until("la feuille agrandie", async () => (await height()) > half + 100);
  // Sélection au doigt : le système pose sa propre sélection, le site réagit au changement.
  const passage = "Le reste vient après";
  await sheet.locator(".reader-text").evaluate((element, wanted) => {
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
  await moved(page, state.anaNode, "l'ouverture du rebond écrit depuis le téléphone");
  await see(sheet.locator(".reader-text", { hasText: TEXT.mobile }), "le rebond écrit depuis le téléphone");
  // Le bouton Retour revient au texte d'Ana, puis à l'arbre seul.
  await page.goBack();
  await until("Retour : le texte d'Ana", () => nodeOf(page) === state.anaNode);
  await see(reply(page, TEXT.mobile), "le rebond dans la liste du texte d'Ana");
  await page.goBack();
  await until("Retour : l'arbre seul", () => pathOf(page) === `/sujet/${state.slug}`);
  await gone(sheet, "la feuille après Retour");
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
  await reader(ana.page).getByRole("button", { name: "Actions sur ce texte" }).click();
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
  await go(page, `/sujet/${state.slug}`);
  await see(page.locator(".tree-card").first(), "l'arbre du sujet");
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
  // La présentation du sujet liste ses réflexions, trente à la fois.
  await go(page, `/sujet/${state.slug}/presentation`);
  const cards = reader(page).locator(".reply-list .reply");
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
  const scroller = page.locator(".reader-scroll");
  const left = await scroller.evaluate((element) => element.scrollTop);
  await cards.last().click();
  await until("l'ouverture du dernier texte de la liste", () => nodeOf(page) !== "");
  await page.goBack();
  await until("la liste entière au retour", async () => (await cards.count()) === roots);
  await until("le retour au même endroit de la lecture", async () => Math.abs((await scroller.evaluate((element) => element.scrollTop)) - left) < 200);
  // L'arbre, lui, montre toutes les cartes.
  equal(await page.locator(".tree-card").count(), snapshot.nodes.length + 1, "Nombre de cartes dans l'arbre");

  // Un texte très discuté : trente rebonds d'abord. Celui qu'on publie s'ouvre en lecture.
  await go(page, `/sujet/${state.slug}/c/${first.id}`);
  await until("les trente premiers rebonds", async () => (await cards.count()) === 30);
  await see(page.locator(".list-more button", { hasText: "Afficher 1 rebond de plus" }), "le bouton « Afficher 1 rebond de plus »");
  await reader(page).getByRole("button", { name: "Rebondir sur l'ensemble" }).click();
  await write(page, "Rebondir sur ce texte", TEXT.longTail);
  await toast(page, "C'est publié");
  await moved(page, first.id, "l'ouverture du nouveau rebond");
  await see(reader(page).locator(".reader-text", { hasText: TEXT.longTail }), "le nouveau rebond en lecture");
  await see(page.locator(".tree-card-selected", { hasText: TEXT.longTail.slice(0, 24) }), "la carte du nouveau rebond, choisie dans l'arbre");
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
