import { describe, expect, it } from "vitest";
import { buildSegments, locateQuote, reanchor, resolveAnchor, trimRange } from "../../src/shared/anchors";
import { LIMITS } from "../../src/shared/limits";

const TEXT = "Le tchat rassemble. Le tchat rassure, et le tchat amuse 🎀 tout le monde.";

describe("trimRange", () => {
  it("retire les espaces autour d'une sélection", () => {
    const text = "un  passage précis  ici";
    const range = trimRange(text, 2, 20);
    expect(text.slice(range.start, range.end)).toBe("passage précis");
  });

  it("reste dans les limites du texte", () => {
    expect(trimRange("abc", -5, 99)).toEqual({ start: 0, end: 3 });
    expect(trimRange("abc", 2, 1)).toEqual({ start: 2, end: 2 });
    expect(trimRange("   ", 0, 3)).toEqual({ start: 3, end: 3 });
  });
});

describe("locateQuote", () => {
  it("choisit l'occurrence la plus proche de la position attendue", () => {
    expect(locateQuote(TEXT, "Le tchat", 0)).toEqual({ start: 0, end: 8 });
    expect(locateQuote(TEXT, "Le tchat", 18)).toEqual({ start: 20, end: 28 });
    expect(locateQuote(TEXT, "absent")).toBeNull();
    expect(locateQuote(TEXT, "")).toBeNull();
  });
});

describe("resolveAnchor", () => {
  it("accepte un ancrage exact", () => {
    const anchor = { start: 20, end: 36, quote: "Le tchat rassure" };
    expect(resolveAnchor(TEXT, anchor)).toEqual(anchor);
  });

  it("retrouve la citation quand les positions sont fausses", () => {
    expect(resolveAnchor(TEXT, { start: 3, end: 9, quote: "rassure" })).toEqual({ start: 29, end: 36, quote: "rassure" });
  });

  it("compte les positions comme le navigateur, émojis compris", () => {
    const start = TEXT.indexOf("🎀 tout");
    const quote = "🎀 tout le monde";
    expect(resolveAnchor(TEXT, { start, end: start + quote.length, quote })).toEqual({ start, end: start + quote.length, quote });
    expect(quote.length).toBe(16); // le ruban compte pour deux unités
  });

  it("retire les espaces en bordure du passage", () => {
    expect(resolveAnchor(TEXT, { start: 19, end: 37, quote: " Le tchat rassure," })).toEqual({
      start: 20,
      end: 37,
      quote: "Le tchat rassure,",
    });
  });

  it("refuse une citation absente, trop courte ou trop longue", () => {
    expect(resolveAnchor(TEXT, { start: 0, end: 5, quote: "autre chose" })).toBeNull();
    expect(resolveAnchor(TEXT, { start: 0, end: 1, quote: "L" })).toBeNull();
    expect(resolveAnchor(TEXT, { start: 0.5, end: 4, quote: "Le t" })).toBeNull();
    const long = "a".repeat(LIMITS.quoteMax + 1);
    expect(resolveAnchor(long, { start: 0, end: long.length, quote: long })).toBeNull();
  });
});

describe("reanchor", () => {
  it("suit le passage quand le texte est modifié avant lui", () => {
    const anchor = { start: 20, end: 36, quote: "Le tchat rassure" };
    expect(reanchor(`En bref : ${TEXT}`, anchor)).toEqual({ start: 30, end: 46, quote: "Le tchat rassure" });
  });

  it("garde la citation sans position quand le passage a disparu", () => {
    expect(reanchor("Un tout autre texte.", { start: 20, end: 36, quote: "Le tchat rassure" })).toEqual({
      start: -1,
      end: -1,
      quote: "Le tchat rassure",
    });
  });
});

describe("buildSegments", () => {
  const text = "0123456789";

  it("renvoie le texte entier quand personne n'a rebondi", () => {
    expect(buildSegments(text, [])).toEqual([{ start: 0, end: 10, text, ids: [] }]);
  });

  it("découpe autour des passages, y compris quand ils se chevauchent", () => {
    const segments = buildSegments(text, [
      { id: "a", start: 2, end: 6 },
      { id: "b", start: 4, end: 8 },
    ]);
    expect(segments.map((segment) => [segment.text, segment.ids])).toEqual([
      ["01", []],
      ["23", ["a"]],
      ["45", ["a", "b"]],
      ["67", ["b"]],
      ["89", []],
    ]);
    // Mis bout à bout, les morceaux redonnent exactement le texte : c'est ce qui rend la sélection fiable.
    expect(segments.map((segment) => segment.text).join("")).toBe(text);
  });

  it("regroupe les rebonds qui portent sur le même passage", () => {
    const segments = buildSegments(text, [
      { id: "a", start: 3, end: 5 },
      { id: "b", start: 3, end: 5 },
    ]);
    expect(segments.find((segment) => segment.text === "34")?.ids).toEqual(["a", "b"]);
  });

  it("ignore les ancrages sans position et borne ceux qui dépassent", () => {
    const segments = buildSegments(text, [
      { id: "perdu", start: -1, end: -1 },
      { id: "vide", start: 4, end: 4 },
      { id: "dehors", start: 40, end: 50 },
      { id: "long", start: 8, end: 99 },
    ]);
    expect(segments.map((segment) => [segment.text, segment.ids])).toEqual([
      ["01234567", []],
      ["89", ["long"]],
    ]);
  });
});
