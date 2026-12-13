// @ts-check
/**
 * Prépare la version « autonome » du site dans dist/standalone.
 *
 * D'habitude, les fichiers de l'interface sont confiés à l'hébergement statique de Cloudflare (npm run deploy).
 * Certains environnements ne peuvent pas faire cet envoi, par exemple une session dont la connexion à Cloudflare
 * remplace les jetons d'authentification. Cette version range alors les fichiers dans le Worker lui-même,
 * qui les sert depuis sa mémoire. Le reste du site est strictement le même.
 *
 *   npm run build:standalone    construit le site, puis cette version
 *   npm run deploy:standalone   la met en ligne
 */
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, extname, join, posix, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { parseHeaders } from "./headers.js";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..");
const client = join(root, "dist", "client");
const worker = join(root, "dist", "worker");
const out = join(root, "dist", "standalone");

/** Type de contenu de chaque sorte de fichier. Une extension inconnue arrête la construction. */
const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".txt": "text/plain; charset=utf-8",
  ".json": "application/json",
  ".webmanifest": "application/manifest+json",
};

/** Fichiers de réglage de l'hébergement statique : ils ne sont jamais servis. */
const CONTROL_FILES = new Set(["_headers", ".assetsignore"]);

/** Réglages qui n'ont de sens que pour la construction habituelle. */
const DROPPED_SETTINGS = ["configPath", "userConfigPath", "topLevelName", "definedEnvironments", "assets"];

/**
 * @param {string} message
 * @returns {never}
 */
function stop(message) {
  console.error(`Version autonome : ${message}`);
  process.exit(1);
}

/**
 * @param {string} directory
 * @returns {string[]} Chemins de tous les fichiers du dossier, sous-dossiers compris.
 */
function walk(directory) {
  return readdirSync(directory, { withFileTypes: true })
    .sort((a, b) => a.name.localeCompare(b.name))
    .flatMap((entry) => {
      const path = join(directory, entry.name);
      return entry.isDirectory() ? walk(path) : [path];
    });
}

for (const needed of [join(client, "index.html"), join(worker, "index.js"), join(worker, "wrangler.json")]) {
  if (!existsSync(needed)) stop(`${relative(root, needed)} est introuvable. Lance d'abord « npm run build ».`);
}
if (existsSync(join(client, "_redirects"))) stop("le fichier _redirects n'est pas pris en charge.");

rmSync(out, { recursive: true, force: true });
mkdirSync(join(out, "files"), { recursive: true });

// 1. Le Worker déjà construit, et le code qui sert les fichiers.
for (const name of ["index.js", "index.js.map"]) {
  if (existsSync(join(worker, name))) copyFileSync(join(worker, name), join(out, name));
}
for (const name of ["entry.js", "static.js", "headers.js"]) copyFileSync(join(here, name), join(out, name));
// Les secrets de développement suivent, comme pour « vite preview ». Ils ne sont jamais mis en ligne.
if (existsSync(join(worker, ".dev.vars"))) copyFileSync(join(worker, ".dev.vars"), join(out, ".dev.vars"));

// 2. Les fichiers de l'interface, un module par fichier.
/** @type {string[]} */
const imports = [];
/** @type {string[]} */
const entries = [];
let bytes = 0;
for (const path of walk(client)) {
  const name = relative(client, path).split(sep).join(posix.sep);
  if (CONTROL_FILES.has(name)) continue;
  const type = TYPES[/** @type {keyof typeof TYPES} */ (extname(name).toLowerCase())];
  if (!type) stop(`type de fichier inconnu pour ${name}. Ajoute-le à TYPES dans standalone/build.mjs.`);
  const content = readFileSync(path);
  const index = entries.length;
  writeFileSync(join(out, "files", `${index}.bin`), content);
  const etag = `"${createHash("sha256").update(content).digest("hex").slice(0, 32)}"`;
  imports.push(`import f${index} from "./files/${index}.bin";`);
  entries.push(`  [${JSON.stringify(`/${name}`)}, { body: f${index}, type: ${JSON.stringify(type)}, etag: ${JSON.stringify(etag)} }],`);
  bytes += content.byteLength;
}

// 3. Les en-têtes de sécurité et de cache, lus dans le même fichier que pour l'hébergement statique.
const rules = parseHeaders(readFileSync(join(client, "_headers"), "utf8"));
if (rules.length === 0) stop("public/_headers ne contient aucune règle.");

writeFileSync(
  join(out, "manifest.js"),
  [
    "// Fichier écrit par standalone/build.mjs. Ne pas le modifier à la main.",
    ...imports,
    "",
    "export const FILES = new Map([",
    ...entries,
    "]);",
    "",
    `export const RULES = ${JSON.stringify(rules, null, 2)};`,
    "",
  ].join("\n"),
);

// 4. Les réglages de mise en ligne : ceux du site, sans l'hébergement statique.
const settings = JSON.parse(readFileSync(join(worker, "wrangler.json"), "utf8"));
for (const key of DROPPED_SETTINGS) delete settings[key];
Object.assign(settings, {
  main: "entry.js",
  no_bundle: true,
  find_additional_modules: true,
  // Les fichiers .bin sont déjà reconnus comme des données par l'outil de mise en ligne.
  rules: [{ type: "ESModule", globs: ["**/*.js"] }],
});
writeFileSync(join(out, "wrangler.json"), `${JSON.stringify(settings, null, 2)}\n`);

console.log(
  `Version autonome prête dans dist/standalone : ${entries.length} fichiers d'interface, ${Math.round(bytes / 1024)} Ko.`,
);
