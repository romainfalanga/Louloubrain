/** Outils de texte communs au navigateur et au serveur. */

/**
 * Met un texte saisi sous sa forme enregistrée : fins de ligne unifiées,
 * caractères de contrôle retirés, espaces de fin de ligne retirés,
 * pas plus d'une ligne vide de suite.
 */
export function normalizeBody(raw: string): string {
  return raw
    .normalize("NFC")
    .replace(/\r\n?/g, "\n")
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\u2028\u2029]/g, "")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** Texte sur une seule ligne, sans espaces superflus. */
export function normalizeLine(raw: string): string {
  return normalizeBody(raw).replace(/\s+/g, " ");
}

/** Extrait court d'un texte, coupé proprement sur un mot. */
export function excerpt(text: string, max = 140): string {
  const flat = text.replace(/\s+/g, " ").trim();
  if (flat.length <= max) return flat;
  const cut = flat.slice(0, max);
  const lastSpace = cut.lastIndexOf(" ");
  return (lastSpace > max * 0.6 ? cut.slice(0, lastSpace) : cut).replace(/[\s,;:.!?…-]+$/u, "") + "…";
}

/** Clé de comparaison d'un pseudo ou d'un e-mail : sans casse ni variantes Unicode. */
export function foldKey(value: string): string {
  return value.normalize("NFKC").trim().toLowerCase();
}

/** Version sans accents, pour comparer aux listes de mots réservés. */
export function stripAccents(value: string): string {
  return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
}

/** Transforme un titre en fragment d'adresse lisible. */
export function slugify(title: string): string {
  const slug = stripAccents(title)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60)
    .replace(/-+$/g, "");
  return slug || "sujet";
}

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
export function isEmail(value: string): boolean {
  return value.length <= 254 && EMAIL_PATTERN.test(value);
}
