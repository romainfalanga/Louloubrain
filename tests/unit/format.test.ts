import { describe, expect, it } from "vitest";
import { count, hueOf, initialOf, quoted, timeAgo, typo } from "../../src/client/lib/format";

const NBSP = " ";

describe("typo", () => {
  it("empêche un signe de ponctuation de passer seul à la ligne", () => {
    expect(typo("Et toi ? Dis-le !")).toBe(`Et toi${NBSP}? Dis-le${NBSP}!`);
    expect(typo("Il a dit : « oui » ; puis rien")).toBe(`Il a dit${NBSP}: «${NBSP}oui${NBSP}»${NBSP}; puis rien`);
  });

  it("ne change jamais la longueur du texte", () => {
    const text = "Supprimer « ce sujet » ? Oui : non !";
    expect(typo(text)).toHaveLength(text.length);
  });

  it("laisse le reste tranquille", () => {
    expect(typo("Rien à changer ici.")).toBe("Rien à changer ici.");
    expect(typo("https://exemple.fr/a?b=1")).toBe("https://exemple.fr/a?b=1");
  });
});

describe("quoted", () => {
  it("entoure de guillemets français insécables", () => {
    expect(quoted("un passage")).toBe(`«${NBSP}un passage${NBSP}»`);
  });
});

describe("count", () => {
  it("accorde au singulier jusqu'à un, zéro compris", () => {
    expect(count(0, "rebond")).toBe("0 rebond");
    expect(count(1, "rebond")).toBe("1 rebond");
    expect(count(2, "rebond")).toBe("2 rebonds");
    expect(count(3, "nouveau rebond", "nouveaux rebonds")).toBe("3 nouveaux rebonds");
  });
});

describe("timeAgo", () => {
  const now = new Date("2026-06-15T12:00:00Z").getTime();
  const minute = 60_000;
  const hour = 60 * minute;
  const day = 24 * hour;

  it("parle comme on parle", () => {
    expect(timeAgo(now - 20_000, now)).toBe("à l'instant");
    expect(timeAgo(now - 5 * minute, now)).toBe("il y a 5 min");
    expect(timeAgo(now - 3 * hour, now)).toBe("il y a 3 h");
    expect(timeAgo(now - 30 * hour, now)).toBe("hier");
    expect(timeAgo(now - 4 * day, now)).toBe("il y a 4 jours");
  });

  it("donne la date au-delà d'une semaine, avec l'année si elle diffère", () => {
    expect(timeAgo(now - 20 * day, now)).toMatch(/^le 26 mai$/);
    expect(timeAgo(now - 400 * day, now)).toMatch(/^le \d{1,2} \S+ 2025$/);
  });

  it("ne dit jamais qu'un texte vient du futur", () => {
    expect(timeAgo(now + 5 * minute, now)).toBe("à l'instant");
  });
});

describe("pastille d'un pseudo", () => {
  it("garde la même teinte pour le même pseudo", () => {
    expect(hueOf("Mina")).toBe(hueOf("Mina"));
    expect(hueOf("Mina")).toBeGreaterThanOrEqual(0);
    expect(hueOf("Mina")).toBeLessThan(360);
  });

  it("prend la première lettre, même accentuée ou en émoji", () => {
    expect(initialOf(" éloïse")).toBe("É");
    expect(initialOf("🎀ruban")).toBe("🎀");
    expect(initialOf("")).toBe("?");
  });
});
