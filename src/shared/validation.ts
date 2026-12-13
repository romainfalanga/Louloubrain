/** Règles de saisie partagées par le navigateur (retour immédiat) et le serveur (contrôle réel). */
import { LIMITS, PSEUDO_PATTERN, RESERVED_PSEUDOS, RESERVED_PSEUDO_PARTS } from "./limits";
import { foldKey, isEmail, stripAccents } from "./text";

/** Renvoie un message d'erreur, ou null si le pseudo convient. */
export function pseudoProblem(pseudo: string, options: { allowReserved?: boolean } = {}): string | null {
  const value = pseudo.trim();
  if (value.length < LIMITS.pseudoMin) return `Ton pseudo doit faire au moins ${LIMITS.pseudoMin} caractères.`;
  if (value.length > LIMITS.pseudoMax) return `Ton pseudo ne peut pas dépasser ${LIMITS.pseudoMax} caractères.`;
  if (!PSEUDO_PATTERN.test(value)) {
    return "Ton pseudo peut contenir des lettres, des chiffres, des tirets, des points et des tirets bas, sans espace.";
  }
  if (!options.allowReserved) {
    const plain = stripAccents(foldKey(value));
    const reserved =
      RESERVED_PSEUDOS.some((word) => plain === word) || RESERVED_PSEUDO_PARTS.some((part) => plain.includes(part));
    if (reserved) return "Ce pseudo est réservé à l'équipe.";
  }
  return null;
}

export function emailProblem(email: string): string | null {
  return isEmail(email.trim()) ? null : "Cette adresse e-mail ne semble pas valide.";
}

export function passwordProblem(password: string): string | null {
  if (password.length < LIMITS.passwordMin) {
    return `Ton mot de passe doit faire au moins ${LIMITS.passwordMin} caractères.`;
  }
  if (password.length > 200) return "Ton mot de passe est trop long.";
  return null;
}

/** La clé envoyée à la place du mot de passe : 32 octets en base64url. */
export const KEY_PATTERN = /^[A-Za-z0-9_-]{43}$/;
