import { describe, expect, it } from "vitest";
import { excerpt, foldKey, isEmail, normalizeBody, normalizeLine, slugify, stripAccents } from "../../src/shared/text";

describe("normalizeBody", () => {
  it("unifie les fins de ligne et retire ce qui ne se voit pas", () => {
    expect(normalizeBody("  Bonjour \r\nle monde\t\r\n\r\n\r\n\r\nfin\u0000   ")).toBe("Bonjour\nle monde\n\nfin");
  });

  it("compose les accents pour que les positions soient les mêmes partout", () => {
    const decomposed = "été";
    expect(normalizeBody(decomposed)).toBe("été");
    expect(normalizeBody(decomposed)).toHaveLength(3);
  });

  it("ne change pas un texte déjà propre", () => {
    const clean = "Une idée.\n\nUne autre, avec un émoji 🎀.";
    expect(normalizeBody(clean)).toBe(clean);
    expect(normalizeBody(normalizeBody(clean))).toBe(clean);
  });
});

describe("normalizeLine", () => {
  it("met tout sur une seule ligne", () => {
    expect(normalizeLine("  Un   titre\nsur deux lignes ")).toBe("Un titre sur deux lignes");
  });
});

describe("excerpt", () => {
  it("laisse un texte court tel quel", () => {
    expect(excerpt("Court.", 20)).toBe("Court.");
    expect(excerpt("Deux\nlignes   ici", 40)).toBe("Deux lignes ici");
  });

  it("coupe sur un mot, sans ponctuation pendante", () => {
    const cut = excerpt("Une phrase assez longue, coupée proprement quelque part.", 26);
    expect(cut).toBe("Une phrase assez longue…");
    expect(cut.length).toBeLessThanOrEqual(27);
  });

  it("coupe dans le mot quand il n'y a pas d'espace utile", () => {
    expect(excerpt("a".repeat(50), 10)).toBe(`${"a".repeat(10)}…`);
  });
});

describe("foldKey et stripAccents", () => {
  it("ignorent la casse, les espaces autour et les variantes Unicode", () => {
    expect(foldKey("  Éloïse@Exemple.FR ")).toBe("éloïse@exemple.fr");
    expect(foldKey("ﬁn")).toBe("fin");
    expect(stripAccents("Éloïse ça")).toBe("Eloise ca");
  });
});

describe("slugify", () => {
  it("donne une adresse lisible", () => {
    expect(slugify("Qu'est-ce qui rend une communauté accueillante ?")).toBe("qu-est-ce-qui-rend-une-communaute-accueillante");
    expect(slugify("  Été 2026 : le BILAN !  ")).toBe("ete-2026-le-bilan");
  });

  it("borne la longueur sans finir par un tiret", () => {
    const slug = slugify(`${"mot ".repeat(30)}`);
    expect(slug.length).toBeLessThanOrEqual(60);
    expect(slug.endsWith("-")).toBe(false);
  });

  it("a toujours un résultat", () => {
    expect(slugify("🎀🎀🎀")).toBe("sujet");
    expect(slugify("")).toBe("sujet");
  });
});

describe("isEmail", () => {
  it("accepte une adresse ordinaire et refuse le reste", () => {
    expect(isEmail("mina@exemple.fr")).toBe(true);
    expect(isEmail("mina+stream@sous.domaine.exemple.fr")).toBe(true);
    expect(isEmail("mina@exemple")).toBe(false);
    expect(isEmail("mina exemple.fr")).toBe(false);
    expect(isEmail("@exemple.fr")).toBe(false);
    expect(isEmail(`${"a".repeat(250)}@exemple.fr`)).toBe(false);
  });
});
