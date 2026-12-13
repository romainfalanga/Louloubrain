/**
 * Point d'entrée de la version « autonome » du site : le Worker sert lui-même les fichiers de l'interface.
 *
 * Ce fichier est copié dans dist/standalone par standalone/build.mjs, à côté du Worker déjà construit
 * (index.js) et de la liste des fichiers (manifest.js). Les adresses /api/* vont au même code que d'habitude.
 */
import app, { LoulouBrainDB } from "./index.js";
import { FILES, RULES } from "./manifest.js";
import { createStaticServer } from "./static.js";

const serve = createStaticServer(FILES, RULES);

export { LoulouBrainDB };

export default {
  fetch(request, env, ctx) {
    return new URL(request.url).pathname.startsWith("/api/") ? app.fetch(request, env, ctx) : serve(request);
  },
};
