// @ts-check
/**
 * Lecture du fichier public/_headers, écrit au format de Cloudflare :
 * une ligne sans retrait donne un chemin, les lignes en retrait qui suivent donnent ses en-têtes.
 *
 * Seuls deux types de chemins sont acceptés : un chemin exact, ou un chemin terminé par « * ».
 * Tout le reste arrête la construction. Mieux vaut un échec qu'un site en ligne sans ses en-têtes de sécurité.
 */

/**
 * @typedef {object} HeaderRule
 * @property {string} path    Chemin exact, ou début de chemin quand prefix est vrai.
 * @property {boolean} prefix Vrai quand la règle s'applique à tout ce qui commence par path.
 * @property {[string, string][]} headers
 */

/**
 * @param {string} text Contenu du fichier _headers.
 * @returns {HeaderRule[]}
 */
export function parseHeaders(text) {
  /** @type {HeaderRule[]} */
  const rules = [];
  /** @type {HeaderRule | null} */
  let current = null;
  const lines = text.split(/\r?\n/);
  for (let index = 0; index < lines.length; index++) {
    const line = (lines[index] ?? "").trimEnd();
    if (line.trim() === "" || line.trimStart().startsWith("#")) continue;
    const where = `_headers, ligne ${index + 1}`;

    if (!/^\s/.test(line)) {
      const star = line.indexOf("*");
      if (!line.startsWith("/") || line.includes(":") || (star !== -1 && star !== line.length - 1)) {
        throw new Error(`${where} : ce chemin n'est pas pris en charge (${line}).`);
      }
      const prefix = star !== -1;
      current = { path: prefix ? line.slice(0, -1) : line, prefix, headers: [] };
      rules.push(current);
      continue;
    }

    const colon = line.indexOf(":");
    const name = line.slice(0, Math.max(colon, 0)).trim();
    const value = line.slice(colon + 1).trim();
    if (!current) throw new Error(`${where} : un en-tête doit suivre une ligne de chemin.`);
    if (colon < 1 || name.startsWith("!") || !/^[A-Za-z0-9-]+$/.test(name) || value === "") {
      throw new Error(`${where} : cet en-tête n'est pas pris en charge (${line.trim()}).`);
    }
    current.headers.push([name, value]);
  }
  return rules;
}

/**
 * En-têtes à poser sur la réponse d'un chemin, dans l'ordre du fichier.
 * @param {HeaderRule[]} rules
 * @param {string} pathname
 * @returns {[string, string][]}
 */
export function headersFor(rules, pathname) {
  /** @type {[string, string][]} */
  const found = [];
  for (const rule of rules) {
    if (rule.prefix ? pathname.startsWith(rule.path) : pathname === rule.path) found.push(...rule.headers);
  }
  return found;
}
