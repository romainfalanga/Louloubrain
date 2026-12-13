import { exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { admin, Browser, member, ORIGIN, randomKey, SETUP_TOKEN, topic, unique } from "./helpers";

describe("installation du compte administrateur", () => {
  it("refuse un mauvais jeton, accepte le bon, puis se ferme", async () => {
    const browser = new Browser();
    const account = { pseudo: "Louloutic", email: "autre@louloubrain.test", key: randomKey() };

    const wrong = await browser.post("/api/setup", { setupToken: "mauvais-jeton", ...account });
    expect(wrong.status).toBe(403);

    const owner = await admin();
    const session = await owner.browser.get("/api/session");
    expect(session.data.user.role).toBe("admin");
    expect(session.data.site.needsSetup).toBe(false);

    const again = await browser.post("/api/setup", { setupToken: SETUP_TOKEN, ...account });
    expect(again.status).toBe(403);
  });
});

describe("inscription et connexion", () => {
  it("crée un compte, pose un cookie protégé et reconnaît la session", async () => {
    const browser = new Browser();
    const pseudo = unique("Lapinou");
    const reply = await browser.request("POST", "/api/auth/register", {
      pseudo,
      email: `${pseudo}@exemple.test`,
      key: randomKey(),
    });
    expect(reply.status).toBe(200);
    expect(reply.data.user).toMatchObject({ pseudo, role: "member", unread: 0 });
    const cookie = reply.headers.get("Set-Cookie") ?? "";
    expect(cookie).toContain("HttpOnly");
    expect(cookie).toContain("SameSite=Lax");
    expect(cookie).toContain("Secure");
    // La clé et son empreinte ne sortent jamais du serveur.
    expect(JSON.stringify(reply.data)).not.toContain("pass_hash");

    const session = await browser.get("/api/session");
    expect(session.data.user.pseudo).toBe(pseudo);
  });

  it("refuse les pseudos réservés, les doublons et les saisies invalides", async () => {
    const first = await member("Unique");
    const browser = new Browser();
    const valid = { pseudo: unique("Valide"), email: `${unique("valide")}@exemple.test`, key: randomKey() };

    const reserved = await browser.post("/api/auth/register", { ...valid, pseudo: "Louloutic_officiel" });
    expect(reserved.status).toBe(400);
    expect(reserved.data.error.message).toContain("réservé");

    const samePseudo = await browser.post("/api/auth/register", { ...valid, pseudo: first.pseudo.toUpperCase() });
    expect(samePseudo.status).toBe(409);
    expect(samePseudo.data.error.code).toBe("pseudo_pris");

    const sameEmail = await browser.post("/api/auth/register", { ...valid, email: first.email.toUpperCase() });
    expect(sameEmail.status).toBe(409);
    expect(sameEmail.data.error.code).toBe("email_pris");

    const badEmail = await browser.post("/api/auth/register", { ...valid, email: "pas-une-adresse" });
    expect(badEmail.status).toBe(400);

    const badKey = await browser.post("/api/auth/register", { ...valid, key: "trop-court" });
    expect(badKey.status).toBe(400);

    const spaced = await browser.post("/api/auth/register", { ...valid, pseudo: "deux mots" });
    expect(spaced.status).toBe(400);
  });

  it("connecte avec la bonne clé seulement, puis déconnecte", async () => {
    const account = await member();
    const browser = new Browser();

    const wrong = await browser.post("/api/auth/login", { email: account.email, key: randomKey() });
    expect(wrong.status).toBe(401);
    const unknown = await browser.post("/api/auth/login", { email: "inconnu@exemple.test", key: randomKey() });
    expect(unknown.status).toBe(401);
    // Même message dans les deux cas : on ne révèle pas si l'adresse existe.
    expect(unknown.data.error.message).toBe(wrong.data.error.message);

    const ok = await browser.post("/api/auth/login", { email: account.email.toUpperCase(), key: account.key });
    expect(ok.status).toBe(200);
    expect((await browser.get("/api/session")).data.user.id).toBe(account.id);

    const usedCookie = browser.cookie;
    const out = await browser.post("/api/auth/logout");
    expect(out.status).toBe(200);
    expect(browser.cookie).toBeNull();
    expect((await browser.get("/api/session")).data.user).toBeNull();
    // Le jeton de la session fermée ne vaut plus rien, même rejoué.
    const replay = new Browser();
    replay.cookie = usedCookie;
    expect((await replay.get("/api/session")).data.user).toBeNull();
    // La session ouverte sur un autre appareil, elle, reste valable.
    expect((await account.browser.get("/api/session")).data.user).not.toBeNull();
  });

  it("bloque les tentatives répétées sur un même compte", async () => {
    const account = await member();
    let last = 0;
    for (let attempt = 0; attempt < 11; attempt++) {
      // Une adresse IP différente à chaque fois : c'est bien le compte qui est protégé.
      last = (await new Browser().post("/api/auth/login", { email: account.email, key: randomKey() })).status;
    }
    expect(last).toBe(429);
    const evenRight = await new Browser().post("/api/auth/login", { email: account.email, key: account.key });
    expect(evenRight.status).toBe(429);
  });

  it("change le mot de passe et déconnecte les autres appareils", async () => {
    const account = await member();
    const other = new Browser();
    await other.post("/api/auth/login", { email: account.email, key: account.key });
    const newKey = randomKey();

    const refused = await account.browser.post("/api/auth/password", { currentKey: randomKey(), newKey });
    expect(refused.status).toBe(403);

    const changed = await account.browser.post("/api/auth/password", { currentKey: account.key, newKey });
    expect(changed.status).toBe(200);
    expect((await account.browser.get("/api/session")).data.user).not.toBeNull();
    expect((await other.get("/api/session")).data.user).toBeNull();

    expect((await new Browser().post("/api/auth/login", { email: account.email, key: account.key })).status).toBe(401);
    expect((await new Browser().post("/api/auth/login", { email: account.email, key: newKey })).status).toBe(200);
  });
});

describe("protection contre les requêtes d'un autre site", () => {
  it("refuse une écriture sans origine ou venue d'ailleurs", async () => {
    const account = await member();
    const without = await account.browser.request("POST", "/api/auth/logout", {}, { Origin: "" });
    expect(without.status).toBe(403);
    const foreign = await account.browser.request("POST", "/api/auth/logout", {}, { Origin: "https://ailleurs.test" });
    expect(foreign.status).toBe(403);
    expect((await account.browser.get("/api/session")).data.user).not.toBeNull();
    expect(ORIGIN).toContain("https://");
  });

  it("refuse un corps qui n'est pas du JSON et un corps trop gros", async () => {
    const account = await member();
    const owner = await admin();
    const subject = await topic(owner);
    const form = await account.browser.request("POST", `/api/topics/${subject.slug}/nodes`, { body: "Envoyé comme un formulaire." }, {
      "Content-Type": "text/plain",
    });
    expect(form.status).toBe(415);
    const huge = await account.browser.post(`/api/topics/${subject.slug}/nodes`, { body: "a".repeat(80_000) });
    expect(huge.status).toBe(413);
  });

  it("accepte une requête sans contenu qui arrive avec un corps vide", async () => {
    const account = await member();
    const owner = await admin();
    const subject = await topic(owner);
    const created = await account.browser.post(`/api/topics/${subject.slug}/nodes`, { body: "Un texte à supprimer ensuite." });
    expect(created.status).toBe(200);
    // Certains intermédiaires transmettent une suppression avec un corps vide plutôt que sans corps du tout.
    const response = await exports.default.fetch(
      new Request(`${ORIGIN}/api/nodes/${created.data.id}`, {
        method: "DELETE",
        headers: { Origin: ORIGIN, Cookie: account.browser.cookie ?? "", "CF-Connecting-IP": account.browser.ip },
        body: new ReadableStream({
          start(controller) {
            controller.close();
          },
        }),
      }),
    );
    expect(response.status).toBe(200);
  });

  it("arrête la lecture d'un corps trop gros dont la taille n'est pas annoncée", async () => {
    const account = await member();
    const owner = await admin();
    const subject = await topic(owner);
    let sent = 0;
    const response = await exports.default.fetch(
      new Request(`${ORIGIN}/api/topics/${subject.slug}/nodes`, {
        method: "POST",
        headers: {
          Origin: ORIGIN,
          Cookie: account.browser.cookie ?? "",
          "CF-Connecting-IP": account.browser.ip,
          "Content-Type": "application/json",
        },
        body: new ReadableStream({
          pull(controller) {
            // Un flux sans fin : seule la limite de taille peut arrêter la lecture.
            sent += 16_384;
            controller.enqueue(new Uint8Array(16_384).fill(97));
          },
        }),
      }),
    );
    expect(response.status).toBe(413);
    expect(sent).toBeLessThan(200_000);
  });
});

describe("lien de réinitialisation du mot de passe", () => {
  it("se crée côté admin, sert une seule fois et ferme les anciennes sessions", async () => {
    const owner = await admin();
    const account = await member();

    const denied = await account.browser.post(`/api/admin/users/${account.id}/reset-link`);
    expect(denied.status).toBe(403);

    const link = await owner.browser.post(`/api/admin/users/${account.id}/reset-link`);
    expect(link.status).toBe(200);
    const resetToken: string = link.data.token;

    const visitor = new Browser();
    const info = await visitor.post("/api/auth/reset/info", { resetToken });
    expect(info.status).toBe(200);
    expect(info.data.email).toBe(account.email.toLowerCase());

    const newKey = randomKey();
    const done = await visitor.post("/api/auth/reset", { resetToken, key: newKey });
    expect(done.status).toBe(200);
    expect(done.data.user.id).toBe(account.id);
    expect((await account.browser.get("/api/session")).data.user).toBeNull();

    const reused = await new Browser().post("/api/auth/reset", { resetToken, key: randomKey() });
    expect(reused.status).toBe(404);
    expect((await new Browser().post("/api/auth/login", { email: account.email, key: newKey })).status).toBe(200);
  });
});

describe("modes d'inscription", () => {
  it("applique le code d'accès puis la fermeture, et revient à l'ouverture", async () => {
    const owner = await admin();
    const links = (await owner.browser.get("/api/admin/settings")).data.links;
    const attempt = (code?: string) => {
      const pseudo = unique("Invite");
      return new Browser().post("/api/auth/register", {
        pseudo,
        email: `${pseudo}@exemple.test`,
        key: randomKey(),
        ...(code === undefined ? {} : { code }),
      });
    };

    const tooShort = await owner.browser.put("/api/admin/settings", { registration: "code", accessCode: "ab", links });
    expect(tooShort.status).toBe(400);

    const coded = await owner.browser.put("/api/admin/settings", { registration: "code", accessCode: "Carotte2026", links });
    expect(coded.status).toBe(200);
    expect((await new Browser().get("/api/session")).data.site.registration).toBe("code");
    expect((await attempt()).status).toBe(403);
    expect((await attempt("navet")).status).toBe(403);
    expect((await attempt(" carotte2026 ")).status).toBe(200);

    await owner.browser.put("/api/admin/settings", { registration: "closed", accessCode: "", links });
    expect((await attempt("Carotte2026")).status).toBe(403);

    const reopened = await owner.browser.put("/api/admin/settings", { registration: "open", accessCode: "", links });
    expect(reopened.status).toBe(200);
    expect((await attempt()).status).toBe(200);

    const member1 = await member();
    expect((await member1.browser.get("/api/admin/settings")).status).toBe(403);
    expect((await member1.browser.put("/api/admin/settings", { registration: "closed", accessCode: "", links })).status).toBe(403);
    const badLink = await owner.browser.put("/api/admin/settings", {
      registration: "open",
      accessCode: "",
      links: { ...links, twitch: "javascript:alert(1)" },
    });
    expect(badLink.status).toBe(400);
  });
});
