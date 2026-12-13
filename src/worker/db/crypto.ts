/** Fonctions cryptographiques synchrones, utilisées à l'intérieur du Durable Object. */
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

export function sha256(value: string): string {
  return createHash("sha256").update(value).digest("base64url");
}

/** Jeton aléatoire de 256 bits pour les sessions et les liens de réinitialisation. */
export function newToken(): string {
  return randomBytes(32).toString("base64url");
}

const ALPHABET = "0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ";

/** Identifiant court, lisible dans une adresse. */
export function newId(length = 12): string {
  let id = "";
  while (id.length < length) {
    for (const byte of randomBytes(length * 2)) {
      // On écarte les octets qui fausseraient la répartition.
      if (byte < 248 && id.length < length) id += ALPHABET[byte % 62];
    }
  }
  return id;
}

/** Comparaison en temps constant de deux chaînes. */
export function safeEqual(a: string, b: string): boolean {
  const da = createHash("sha256").update(a).digest();
  const db = createHash("sha256").update(b).digest();
  return timingSafeEqual(da, db);
}

/**
 * Le navigateur n'envoie jamais le mot de passe. Il envoie une clé de 256 bits
 * dérivée du mot de passe par un calcul volontairement coûteux (PBKDF2, voir src/client/lib/kdf.ts).
 * On ne garde ici qu'une empreinte salée de cette clé.
 */
export function hashKey(key: string): string {
  const salt = randomBytes(16);
  const digest = createHash("sha256").update(salt).update(Buffer.from(key, "base64url")).digest();
  return `v1$${salt.toString("base64url")}$${digest.toString("base64url")}`;
}

export function verifyKey(key: string, record: string): boolean {
  const [version, saltPart, digestPart] = record.split("$");
  if (version !== "v1" || !saltPart || !digestPart) return false;
  const expected = Buffer.from(digestPart, "base64url");
  const actual = createHash("sha256")
    .update(Buffer.from(saltPart, "base64url"))
    .update(Buffer.from(key, "base64url"))
    .digest();
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}
