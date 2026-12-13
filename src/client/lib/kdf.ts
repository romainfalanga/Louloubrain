/**
 * Le mot de passe ne quitte jamais le navigateur.
 * On en dérive ici une clé de 256 bits par un calcul volontairement lent (PBKDF2),
 * et c'est cette clé qui est envoyée au serveur, qui n'en garde qu'une empreinte salée.
 *
 * Le sel dépend de l'adresse e-mail : deux personnes avec le même mot de passe n'ont pas la même clé.
 * Ne pas changer ces paramètres : les comptes existants ne pourraient plus se connecter.
 */
import { foldKey } from "../../shared/text";

const ITERATIONS = 600_000;

function toBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export async function deriveKey(email: string, password: string): Promise<string> {
  const encoder = new TextEncoder();
  const material = await crypto.subtle.importKey(
    "raw",
    encoder.encode(password.normalize("NFKC")),
    "PBKDF2",
    false,
    ["deriveBits"],
  );
  const bits = await crypto.subtle.deriveBits(
    {
      name: "PBKDF2",
      hash: "SHA-256",
      salt: encoder.encode(`louloubrain:v1:${foldKey(email)}`),
      iterations: ITERATIONS,
    },
    material,
    256,
  );
  return toBase64Url(new Uint8Array(bits));
}
