import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { headersFor, parseHeaders } from "../../standalone/headers.js";
import { createStaticServer } from "../../standalone/static.js";

const here = dirname(fileURLToPath(import.meta.url));
const SITE_HEADERS = readFileSync(join(here, "..", "..", "public", "_headers"), "utf8");

function bytes(text: string): ArrayBuffer {
  return new TextEncoder().encode(text).buffer as ArrayBuffer;
}

const FILES = new Map([
  ["/index.html", { body: bytes("<!doctype html><title>LoulouBrain</title>"), type: "text/html; charset=utf-8", etag: '"page"' }],
  ["/assets/app-123.js", { body: bytes("console.log(1)"), type: "text/javascript; charset=utf-8", etag: '"script"' }],
  ["/robots.txt", { body: bytes("User-agent: *"), type: "text/plain; charset=utf-8", etag: '"robots"' }],
]);

const serve = createStaticServer(FILES, parseHeaders(SITE_HEADERS));
const get = (path: string, init?: RequestInit) => serve(new Request(`https://louloubrain.test${path}`, init));

describe("lecture de public/_headers", () => {
  it("lit les règles du site : sécurité partout, cache long pour les fichiers de l'interface", () => {
    const rules = parseHeaders(SITE_HEADERS);
    expect(rules.map((rule) => [rule.path, rule.prefix])).toEqual([
      ["/", true],
      ["/assets/", true],
    ]);
    const everywhere = new Map(headersFor(rules, "/sujet/un-sujet"));
    expect(everywhere.get("Content-Security-Policy")).toContain("default-src 'self'");
    expect(everywhere.get("Strict-Transport-Security")).toBe("max-age=31536000");
    expect(everywhere.get("X-Frame-Options")).toBe("DENY");
    expect(everywhere.has("Cache-Control")).toBe(false);
    expect(new Map(headersFor(rules, "/assets/app-123.js")).get("Cache-Control")).toContain("immutable");
  });

  it("ignore les lignes vides et les commentaires, et distingue chemin exact et début de chemin", () => {
    const rules = parseHeaders("# commentaire\n\n/exact\n  X-Un: 1\n\n/dossier/*\n  X-Deux: a: b\n");
    expect(headersFor(rules, "/exact")).toEqual([["X-Un", "1"]]);
    expect(headersFor(rules, "/exact/suite")).toEqual([]);
    expect(headersFor(rules, "/dossier/fichier")).toEqual([["X-Deux", "a: b"]]);
  });

  it("refuse ce qu'il ne sait pas appliquer, plutôt que de l'oublier en silence", () => {
    expect(() => parseHeaders("/:page\n  X-Un: 1")).toThrow(/ligne 1/);
    expect(() => parseHeaders("https://exemple.test/*\n  X-Un: 1")).toThrow(/ligne 1/);
    expect(() => parseHeaders("/a/*/b\n  X-Un: 1")).toThrow(/ligne 1/);
    expect(() => parseHeaders("/*\n  ! X-Un")).toThrow(/ligne 2/);
    expect(() => parseHeaders("/*\n  X-Vide:")).toThrow(/ligne 2/);
    expect(() => parseHeaders("  X-Un: 1")).toThrow(/ligne 1/);
  });
});

describe("fichiers servis par le Worker", () => {
  it("sert la page principale avec les en-têtes de sécurité, sans cache durable", async () => {
    const response = get("/");
    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toBe("text/html; charset=utf-8");
    expect(response.headers.get("Cache-Control")).toBe("public, max-age=0, must-revalidate");
    expect(response.headers.get("Content-Security-Policy")).toContain("frame-ancestors 'none'");
    expect(response.headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(await response.text()).toContain("LoulouBrain");
  });

  it("répond par la page principale pour toute page du site", async () => {
    for (const path of ["/sujet/un-sujet", "/sujet/un-sujet/c/abc", "/admin/moderation", "/_headers", "/%E0%A4%A"]) {
      const response = get(path);
      expect(response.status, path).toBe(200);
      expect(await response.text(), path).toContain("LoulouBrain");
    }
  });

  it("garde longtemps en cache les fichiers de l'interface", async () => {
    const response = get("/assets/app-123.js");
    expect(response.headers.get("Content-Type")).toBe("text/javascript; charset=utf-8");
    expect(response.headers.get("Cache-Control")).toBe("public, max-age=31536000, immutable");
    expect(response.headers.get("ETag")).toBe('"script"');
    expect(await response.text()).toBe("console.log(1)");
  });

  it("répond 404, sans cache, pour un fichier de l'interface qui n'existe plus", async () => {
    const response = get("/assets/app-ancien.js");
    expect(response.status).toBe(404);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(response.headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(await response.text()).toBe("Introuvable");
  });

  it("répond 304 quand le navigateur a déjà la bonne version", async () => {
    for (const header of ['"script"', 'W/"script"', '"autre", "script"', "*"]) {
      const response = get("/assets/app-123.js", { headers: { "If-None-Match": header } });
      expect(response.status, header).toBe(304);
      expect(await response.text(), header).toBe("");
      expect(response.headers.get("ETag")).toBe('"script"');
    }
    expect(get("/assets/app-123.js", { headers: { "If-None-Match": '"autre"' } }).status).toBe(200);
  });

  it("répond à HEAD sans contenu, avec la taille du fichier", async () => {
    const response = get("/robots.txt", { method: "HEAD" });
    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Length")).toBe("13");
    expect(await response.text()).toBe("");
  });

  it("refuse d'écrire", () => {
    const response = get("/", { method: "POST" });
    expect(response.status).toBe(405);
    expect(response.headers.get("Allow")).toBe("GET, HEAD");
  });
});
