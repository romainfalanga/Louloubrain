/** Cookie de session : un jeton aléatoire, illisible par le JavaScript de la page. */

export const SESSION_COOKIE = "lb_session";
const SESSION_MAX_AGE = 60 * 24 * 3600; // 60 jours, comme la durée de vie d'une session côté base

const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

/** Extrait le jeton de session de l'en-tête Cookie, s'il a la bonne forme. */
export function readSessionCookie(header: string | null): string | null {
  if (!header) return null;
  for (const part of header.split(";")) {
    const at = part.indexOf("=");
    if (at === -1) continue;
    if (part.slice(0, at).trim() !== SESSION_COOKIE) continue;
    const value = part.slice(at + 1).trim();
    return TOKEN_PATTERN.test(value) ? value : null;
  }
  return null;
}

/** En-tête Set-Cookie qui pose la session, ou qui l'efface quand token vaut null. */
export function sessionCookie(token: string | null, secure: boolean): string {
  const flags = `Path=/; HttpOnly; SameSite=Lax${secure ? "; Secure" : ""}`;
  return token === null
    ? `${SESSION_COOKIE}=; ${flags}; Max-Age=0`
    : `${SESSION_COOKIE}=${token}; ${flags}; Max-Age=${SESSION_MAX_AGE}`;
}
