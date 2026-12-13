/** Mise en forme des dates, des nombres et des pseudos. */

const DAY = 24 * 3600 * 1000;
const dateFormat = new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "long", year: "numeric" });
const shortDateFormat = new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "short" });
const fullFormat = new Intl.DateTimeFormat("fr-FR", { dateStyle: "long", timeStyle: "short" });

/** « il y a 5 min », « hier », puis la date. */
export function timeAgo(timestamp: number, now = Date.now()): string {
  const elapsed = Math.max(0, now - timestamp);
  if (elapsed < 60_000) return "à l'instant";
  if (elapsed < 3600_000) return `il y a ${Math.floor(elapsed / 60_000)} min`;
  if (elapsed < DAY) return `il y a ${Math.floor(elapsed / 3600_000)} h`;
  if (elapsed < 2 * DAY) return "hier";
  if (elapsed < 7 * DAY) return `il y a ${Math.floor(elapsed / DAY)} jours`;
  const sameYear = new Date(timestamp).getFullYear() === new Date(now).getFullYear();
  return `le ${(sameYear ? shortDateFormat : dateFormat).format(timestamp)}`;
}

export function fullDate(timestamp: number): string {
  return fullFormat.format(timestamp);
}

export function longDate(timestamp: number): string {
  return dateFormat.format(timestamp);
}

/** « 1 rebond », « 3 rebonds ». En français, zéro s'accorde au singulier. */
export function count(n: number, singular: string, plural = `${singular}s`): string {
  return `${n} ${n > 1 ? plural : singular}`;
}

const NBSP = "\u00a0";

/**
 * Typographie française : pas de retour à la ligne juste avant ? ! ; : ni à l'intérieur des guillemets.
 * Les espaces concernées deviennent insécables. La longueur du texte ne change pas.
 */
export function typo(text: string): string {
  return text.replace(/ (?=[?!;:»])/g, NBSP).replace(/« /g, `«${NBSP}`);
}

/** Entoure un texte de guillemets français. */
export function quoted(text: string): string {
  return `«${NBSP}${text}${NBSP}»`;
}

/** Teinte stable tirée d'un pseudo, pour colorer sa pastille. */
export function hueOf(pseudo: string): number {
  let hash = 0;
  for (let i = 0; i < pseudo.length; i++) hash = (hash * 31 + pseudo.charCodeAt(i)) >>> 0;
  // On reste dans les roses, les violets et les pêches de la palette.
  const hues = [330, 345, 300, 275, 255, 20, 35, 315];
  return hues[hash % hues.length]!;
}

export function initialOf(pseudo: string): string {
  const first = Array.from(pseudo.trim())[0] ?? "?";
  return first.toUpperCase();
}
