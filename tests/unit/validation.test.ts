import { describe, expect, it } from "vitest";
import { LIMITS } from "../../src/shared/limits";
import { emailProblem, KEY_PATTERN, passwordProblem, pseudoProblem } from "../../src/shared/validation";

describe("pseudoProblem", () => {
  it("accepte les pseudos ordinaires, accents compris", () => {
    for (const pseudo of ["Mina", "théo_83", "Éloïse.B", "a-b-c", "x".repeat(LIMITS.pseudoMax)]) {
      expect(pseudoProblem(pseudo), pseudo).toBeNull();
    }
  });

  it("refuse ce qui est trop court, trop long ou contient des espaces", () => {
    expect(pseudoProblem("ab")).toMatch(/au moins/);
    expect(pseudoProblem("x".repeat(LIMITS.pseudoMax + 1))).toMatch(/dépasser/);
    expect(pseudoProblem("deux mots")).toMatch(/sans espace/);
    expect(pseudoProblem("<script>")).toMatch(/sans espace/);
  });

  it("réserve les noms de l'équipe, quelle que soit l'écriture", () => {
    for (const pseudo of ["Louloutic", "LOULOUTIC", "loulouTIC_off", "Admin", "modération", "LoulouBrain"]) {
      expect(pseudoProblem(pseudo), pseudo).toMatch(/réservé/);
    }
    expect(pseudoProblem("Louloutic", { allowReserved: true })).toBeNull();
  });
});

describe("emailProblem et passwordProblem", () => {
  it("donnent un message clair, ou rien", () => {
    expect(emailProblem(" mina@exemple.fr ")).toBeNull();
    expect(emailProblem("mina")).toMatch(/valide/);
    expect(passwordProblem("x".repeat(LIMITS.passwordMin))).toBeNull();
    expect(passwordProblem("x".repeat(LIMITS.passwordMin - 1))).toMatch(/au moins/);
    expect(passwordProblem("x".repeat(201))).toMatch(/trop long/);
  });
});

describe("KEY_PATTERN", () => {
  it("reconnaît une clé de 32 octets en base64url", () => {
    expect(KEY_PATTERN.test("cle-admin-de-test-0123456789-ABCDEFGHIJKLMN")).toBe(true);
    expect(KEY_PATTERN.test("trop-courte")).toBe(false);
    expect(KEY_PATTERN.test(`${"a".repeat(42)}=`)).toBe(false);
  });
});
