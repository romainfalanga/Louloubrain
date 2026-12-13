/**
 * Point d'entrée du Worker.
 *
 * Il ne répond qu'aux adresses /api/*. Le reste du site est constitué de fichiers statiques
 * servis directement par Cloudflare, sans passer par ce code.
 * Son rôle est volontairement mince : contrôler la requête, puis confier l'opération
 * à la base (le Durable Object LoulouBrainDB), qui fait toutes les vérifications métier.
 */
import { readSessionCookie, sessionCookie } from "./cookies";
import { rateKey, type RateClass } from "./db/gate";
import type { CallResult } from "./db/object";
import type { OpName } from "./db/ops";

export { LoulouBrainDB } from "./db/object";

interface Route {
  method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  path: string;
  op: OpName;
  limit: RateClass;
  /** Paramètres ajoutés d'office à l'opération. */
  fixed?: Record<string, string>;
  /** Paramètres de recherche (?q=...) transmis à l'opération. */
  query?: string[];
  /** Taille maximale du corps, en octets. */
  maxBody?: number;
}

const DEFAULT_MAX_BODY = 64 * 1024;

const ROUTES: Route[] = [
  { method: "GET", path: "/api/session", op: "site.get", limit: "read" },
  { method: "POST", path: "/api/setup", op: "setup.create", limit: "auth" },

  { method: "POST", path: "/api/auth/register", op: "auth.register", limit: "auth" },
  { method: "POST", path: "/api/auth/login", op: "auth.login", limit: "auth" },
  { method: "POST", path: "/api/auth/logout", op: "auth.logout", limit: "write" },
  { method: "POST", path: "/api/auth/password", op: "auth.changePassword", limit: "auth" },
  { method: "POST", path: "/api/auth/delete", op: "auth.deleteAccount", limit: "auth" },
  { method: "POST", path: "/api/auth/reset/info", op: "auth.resetInfo", limit: "auth" },
  { method: "POST", path: "/api/auth/reset", op: "auth.resetComplete", limit: "auth" },

  { method: "GET", path: "/api/me/activity", op: "me.activity", limit: "read" },
  { method: "POST", path: "/api/me/activity/seen", op: "me.seen", limit: "write" },

  { method: "GET", path: "/api/topics", op: "topics.list", limit: "read" },
  { method: "POST", path: "/api/topics", op: "topics.create", limit: "write" },
  { method: "GET", path: "/api/topics/:slug", op: "topics.get", limit: "read" },
  { method: "PATCH", path: "/api/topics/:id", op: "topics.update", limit: "write" },
  { method: "DELETE", path: "/api/topics/:id", op: "topics.delete", limit: "write" },
  { method: "POST", path: "/api/topics/:slug/nodes", op: "nodes.create", limit: "write" },

  { method: "PATCH", path: "/api/nodes/:id", op: "nodes.edit", limit: "write" },
  { method: "DELETE", path: "/api/nodes/:id", op: "nodes.delete", limit: "write" },
  { method: "POST", path: "/api/nodes/:id/heart", op: "nodes.heart", limit: "write" },
  { method: "POST", path: "/api/nodes/:id/report", op: "nodes.report", limit: "write" },
  { method: "POST", path: "/api/nodes/:id/moderate", op: "nodes.moderate", limit: "write" },

  { method: "PUT", path: "/api/admin/nodes/:id", op: "admin.nodes.revise", limit: "write" },
  { method: "GET", path: "/api/admin/overview", op: "admin.overview", limit: "read" },
  { method: "POST", path: "/api/admin/reports/:id/resolve", op: "admin.reports.resolve", limit: "write" },
  { method: "GET", path: "/api/admin/users", op: "admin.users.list", limit: "read", query: ["q", "offset"] },
  { method: "PATCH", path: "/api/admin/users/:id", op: "admin.users.update", limit: "write" },
  { method: "POST", path: "/api/admin/users/:id/reset-link", op: "admin.users.resetLink", limit: "write" },
  { method: "GET", path: "/api/admin/settings", op: "admin.settings.get", limit: "read" },
  { method: "PUT", path: "/api/admin/settings", op: "admin.settings.set", limit: "write" },
  { method: "PUT", path: "/api/admin/avatar", op: "admin.avatar.set", limit: "write", maxBody: 420 * 1024 },
  { method: "DELETE", path: "/api/admin/avatar", op: "admin.avatar.clear", limit: "write" },
];

interface Compiled extends Route {
  pattern: RegExp;
  keys: string[];
}

const COMPILED: Compiled[] = ROUTES.map((route) => {
  const keys: string[] = [];
  const source = route.path.replace(/:([a-z]+)/g, (_match, key: string) => {
    keys.push(key);
    return "([^/]+)";
  });
  return { ...route, keys, pattern: new RegExp(`^${source}$`) };
});

const JSON_HEADERS: Record<string, string> = {
  "Content-Type": "application/json; charset=utf-8",
  "Cache-Control": "no-store",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "same-origin",
};

function json(status: number, body: string, extra?: Record<string, string>): Response {
  return new Response(body, { status, headers: { ...JSON_HEADERS, ...extra } });
}

function failure(status: number, code: string, message: string): Response {
  return json(status, JSON.stringify({ error: { code, message } }));
}

/** L'espace où vit la base, et la juridiction demandée pour elle. */
function home(env: Env) {
  try {
    // Les données restent dans l'Union européenne.
    return { namespace: env.DB.jurisdiction("eu"), jurisdiction: "eu" as const };
  } catch (error) {
    // L'émulateur local ne connaît pas les juridictions : c'est le seul cas où l'on s'en passe.
    // Toute autre erreur doit remonter, sinon le site écrirait dans une autre base que la sienne.
    if (!(error instanceof Error) || !error.message.includes("not implemented in workerd")) throw error;
    return { namespace: env.DB, jurisdiction: null };
  }
}

function database(env: Env) {
  const { namespace } = home(env);
  return namespace.get(namespace.idFromName("main"));
}

/** Le visiteur, tel que les limites de débit le reconnaissent. */
function visitorOf(request: Request): string {
  return rateKey(request.headers.get("CF-Connecting-IP"));
}

let limiterWarned = false;

/**
 * Premier étage des limites de débit : les compteurs de Cloudflare, rapides mais approximatifs.
 * Le second étage, exact, est tenu par la base (src/worker/db/gate.ts).
 */
async function edgeLimit(env: Env, limit: RateClass, request: Request): Promise<"ok" | "exceeded" | "unavailable"> {
  const limiter = limit === "auth" ? env.RL_AUTH : limit === "write" ? env.RL_WRITE : env.RL_READ;
  try {
    return (await limiter.limit({ key: visitorOf(request) })).success ? "ok" : "exceeded";
  } catch (error) {
    // Si le compteur est indisponible, on laisse passer : la base applique les mêmes limites.
    if (!limiterWarned) console.warn("[louloubrain] compteur de débit de Cloudflare indisponible", error);
    limiterWarned = true;
    return "unavailable";
  }
}

async function withinLimit(env: Env, limit: RateClass, request: Request): Promise<boolean> {
  return (await edgeLimit(env, limit, request)) !== "exceeded";
}

/**
 * Lit le corps d'une requête en refusant ce qui dépasse la taille permise.
 * La lecture s'arrête dès que la limite est franchie, même si la taille n'était pas annoncée.
 */
async function readBody(request: Request, maxBytes: number): Promise<string | null | Response> {
  if (!request.body) return null;
  const tooBig = () => failure(413, "trop_gros", "Ce contenu est trop volumineux.");
  if (Number(request.headers.get("Content-Length") ?? "0") > maxBytes) return tooBig();

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxBytes) {
      await reader.cancel();
      return tooBig();
    }
    chunks.push(value);
  }
  // Une requête sans contenu (une suppression, par exemple) peut arriver avec un corps vide.
  if (size === 0) return null;

  const type = request.headers.get("Content-Type") ?? "";
  if (!type.toLowerCase().startsWith("application/json")) {
    return failure(415, "invalide", "Format de requête non accepté.");
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(bytes);
}

async function handleApi(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  const method = request.method.toUpperCase();
  const reading = method === "GET" || method === "HEAD";

  // Une page d'un autre site ne doit pas pouvoir agir au nom d'une personne connectée.
  if (!reading && request.headers.get("Origin") !== url.origin) {
    return failure(403, "origine", "Requête refusée.");
  }

  if (url.pathname === "/api/live") return handleLive(request, env, url);
  if (url.pathname === "/api/avatar" && reading) return handleAvatar(request, env);
  if (url.pathname === "/api/health" && reading) return handleHealth(request, env);

  let matched: { route: Compiled; params: Record<string, string> } | null = null;
  let pathKnown = false;
  for (const route of COMPILED) {
    const found = route.pattern.exec(url.pathname);
    if (!found) continue;
    pathKnown = true;
    if (route.method !== method) continue;
    const params: Record<string, string> = { ...route.fixed };
    route.keys.forEach((key, index) => {
      params[key] = decodeURIComponent(found[index + 1] ?? "");
    });
    for (const key of route.query ?? []) {
      const value = url.searchParams.get(key);
      if (value !== null) params[key] = value;
    }
    matched = { route, params };
    break;
  }
  if (!matched) {
    return pathKnown
      ? failure(405, "methode", "Méthode non acceptée.")
      : failure(404, "introuvable", "Cette adresse n'existe pas.");
  }
  const { route, params } = matched;

  if (!(await withinLimit(env, route.limit, request))) {
    return failure(429, "trop_rapide", "Doucement, tu vas un peu vite. Réessaie dans un instant.");
  }

  const body = reading ? null : await readBody(request, route.maxBody ?? DEFAULT_MAX_BODY);
  if (body instanceof Response) return body;

  const token = readSessionCookie(request.headers.get("Cookie"));
  const result: CallResult = await database(env).call(
    { token, visitor: visitorOf(request), rate: route.limit },
    route.op,
    params,
    body,
  );
  if (!result.ok) return failure(result.status, result.code, result.message);

  const headers: Record<string, string> = {};
  if (result.session !== undefined) {
    headers["Set-Cookie"] = sessionCookie(result.session, url.protocol === "https:");
  }
  return json(200, result.json, headers);
}

/** Connexion en direct à un sujet : la requête WebSocket est remise telle quelle à la base. */
async function handleLive(request: Request, env: Env, url: URL): Promise<Response> {
  if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") {
    return failure(426, "invalide", "Connexion WebSocket attendue.");
  }
  if (request.headers.get("Origin") !== url.origin) return failure(403, "origine", "Requête refusée.");
  if (!(await withinLimit(env, "read", request))) return failure(429, "trop_rapide", "Réessaie dans un instant.");
  return database(env).fetch(request);
}

/** Image de profil du site. Son adresse change à chaque nouvelle image : elle peut rester en cache. */
async function handleAvatar(request: Request, env: Env): Promise<Response> {
  if (!(await withinLimit(env, "read", request))) return failure(429, "trop_rapide", "Réessaie dans un instant.");
  const result = await database(env).call(
    { token: null, visitor: visitorOf(request), rate: "read" },
    "site.avatar",
    {},
    null,
  );
  if (!result.ok) return failure(result.status, result.code, result.message);
  const { type, data } = JSON.parse(result.json) as { type: string; data: string };
  return new Response(Buffer.from(data, "base64"), {
    headers: {
      "Content-Type": type,
      "Cache-Control": "public, max-age=31536000, immutable",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'",
    },
  });
}

/**
 * Sonde de santé, pour un outil de surveillance ou une vérification à la main.
 * « jurisdiction » vaut « eu » quand la base est hébergée dans l'Union européenne, et « confirmed »
 * indique que la base elle-même annonce la même juridiction que celle demandée par ce code.
 * « edgeLimiter » indique que le compteur de débit de Cloudflare a répondu.
 */
async function handleHealth(request: Request, env: Env): Promise<Response> {
  const tooFast = () => failure(429, "trop_rapide", "Réessaie dans un instant.");
  const edge = await edgeLimit(env, "read", request);
  if (edge === "exceeded") return tooFast();
  const { namespace, jurisdiction } = home(env);
  const state = await namespace.get(namespace.idFromName("main")).health(visitorOf(request));
  if (!state) return tooFast();
  return json(
    200,
    JSON.stringify({
      ok: true,
      schema: state.schema,
      jurisdiction,
      confirmed: jurisdiction !== null && state.jurisdiction === jurisdiction,
      edgeLimiter: edge === "ok",
    }),
  );
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const { pathname } = new URL(request.url);
    if (!pathname.startsWith("/api/")) {
      // N'arrive pas en production : seules les adresses /api/* sont dirigées vers ce code.
      return env.ASSETS ? env.ASSETS.fetch(request) : new Response("Introuvable", { status: 404 });
    }
    try {
      return await handleApi(request, env);
    } catch (error) {
      console.error("[louloubrain] erreur inattendue", error);
      return failure(500, "erreur", "Une erreur est survenue. Réessaie dans un instant.");
    }
  },
} satisfies ExportedHandler<Env>;
