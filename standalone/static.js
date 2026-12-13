// @ts-check
/**
 * Sert les fichiers de l'interface depuis la mémoire du Worker.
 *
 * Ce code n'est utilisé que par la mise en ligne « autonome » (npm run deploy:standalone),
 * quand les fichiers statiques ne peuvent pas être confiés à l'hébergement statique de Cloudflare.
 * Il en reprend le comportement pour ce site : une adresse inconnue renvoie la page principale,
 * et les en-têtes viennent de public/_headers.
 */
import { headersFor } from "./headers.js";

/**
 * @typedef {object} StaticFile
 * @property {ArrayBuffer} body
 * @property {string} type Valeur de l'en-tête Content-Type.
 * @property {string} etag Empreinte du contenu, entre guillemets.
 */

/** Sans règle contraire, le navigateur redemande à chaque fois si le fichier a changé. */
const DEFAULT_CACHE = "public, max-age=0, must-revalidate";

/**
 * Indique si l'en-tête If-None-Match du navigateur désigne la version actuelle du fichier.
 * @param {string | null} header
 * @param {string} etag
 */
function sameVersion(header, etag) {
  if (!header) return false;
  return header.split(",").some((candidate) => {
    const value = candidate.trim().replace(/^W\//, "");
    return value === "*" || value === etag;
  });
}

/**
 * @param {Map<string, StaticFile>} files Fichiers, rangés par chemin (« /index.html », « /assets/... »).
 * @param {import("./headers.js").HeaderRule[]} rules Règles lues dans public/_headers.
 * @returns {(request: Request) => Response}
 */
export function createStaticServer(files, rules) {
  /**
   * @param {string} pathname
   * @param {Record<string, string>} base
   */
  const headersOf = (pathname, base) => {
    const headers = new Headers(base);
    /** @type {Set<string>} */
    const fromRules = new Set();
    for (const [name, value] of headersFor(rules, pathname)) {
      const key = name.toLowerCase();
      // La première règle remplace la valeur par défaut. Les suivantes s'ajoutent, comme chez Cloudflare.
      if (fromRules.has(key)) headers.append(name, value);
      else headers.set(name, value);
      fromRules.add(key);
    }
    return headers;
  };

  return (request) => {
    const method = request.method.toUpperCase();
    if (method !== "GET" && method !== "HEAD") {
      return new Response("Méthode non acceptée", { status: 405, headers: { Allow: "GET, HEAD" } });
    }

    let pathname = new URL(request.url).pathname;
    try {
      pathname = decodeURIComponent(pathname);
    } catch {
      // Adresse mal formée : elle ne correspond à aucun fichier, la page principale répondra.
    }

    let file = files.get(pathname);
    if (!file) {
      if (pathname.startsWith("/assets/")) {
        // Un fichier de l'interface qui n'existe plus (ancienne version du site) : surtout ne pas répondre
        // avec la page principale, ni laisser le navigateur garder cette réponse en mémoire.
        const headers = headersOf(pathname, { "Content-Type": "text/plain; charset=utf-8" });
        headers.set("Cache-Control", "no-store");
        return new Response(method === "HEAD" ? null : "Introuvable", { status: 404, headers });
      }
      // Application monopage : toute autre adresse est une page du site, dessinée par le navigateur.
      file = files.get("/index.html");
      if (!file) return new Response("Introuvable", { status: 404 });
    }

    const headers = headersOf(pathname, {
      "Content-Type": file.type,
      "Cache-Control": DEFAULT_CACHE,
      ETag: file.etag,
    });
    if (sameVersion(request.headers.get("If-None-Match"), file.etag)) {
      return new Response(null, { status: 304, headers });
    }
    if (method === "HEAD") {
      headers.set("Content-Length", String(file.body.byteLength));
      return new Response(null, { headers });
    }
    return new Response(file.body, { headers });
  };
}
