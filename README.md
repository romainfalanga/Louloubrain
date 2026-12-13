# LoulouBrain

LoulouBrain est une plateforme de réflexion collective pour la communauté de la streameuse Louloutic.

Elle lance un sujet. Chaque membre partage sa réflexion. Les autres peuvent ensuite sélectionner un passage de n'importe quel texte pour l'approfondir, ou rebondir sur le texte entier. Les réponses s'enchaînent et forment un arbre de réflexion que l'on peut parcourir.

## Ce que fait le site

**Pour la communauté**

- Créer un compte, se connecter, écrire une réflexion sur un sujet ouvert.
- Sélectionner un passage d'un texte, à la souris ou au doigt, puis cliquer sur « Approfondir ce passage ». Le rebond reste attaché à ce passage, qui apparaît surligné dans le texte d'origine.
- Rebondir sur l'ensemble d'un texte, ou réagir à un passage de la présentation du sujet.
- Lire un sujet de trois façons : la liste des réflexions, la page d'un texte avec ses rebonds et le fil qui y mène, et l'arbre complet (zoom, déplacement, branches repliables).
- Soutenir un texte, signaler un texte, modifier ou supprimer le sien.
- Voir arriver en direct les nouveaux textes, les soutiens et le nombre de personnes en ligne.
- Retrouver dans « Mon compte » les rebonds reçus et ses propres textes.

**Pour Louloutic et son équipe**

- Créer des sujets : brouillon, ouvert ou clos, avec relecture avant publication en option.
- Modérer : file des signalements, masquer ou republier un texte, valider les textes en attente, marquer un « coup de cœur ».
- Gérer les membres : nommer des modératrices et modérateurs, suspendre un compte, créer un lien de nouveau mot de passe.
- Régler le site : inscriptions ouvertes, avec code d'accès ou fermées, liens Twitch, Discord et Linktree, image de profil affichée dans l'en-tête.
- Exporter un sujet entier en texte depuis la vue en arbre.

## Comment c'est construit

Tout tourne chez Cloudflare, sans serveur à entretenir.

| Partie | Rôle |
| --- | --- |
| `src/client` | L'interface, en React. Elle est servie comme un site statique. |
| `src/worker/index.ts` | Le Worker. Il reçoit les requêtes `/api/*`, vérifie leur origine, applique les limites de débit et gère le cookie de session. |
| `src/worker/db` | La base de données. Elle vit dans un Durable Object SQLite unique (`LoulouBrainDB`), hébergé en Europe. Chaque opération s'exécute dans une transaction. |
| `src/shared` | Le code commun au navigateur et au serveur : limites, validation, calcul des passages, arbre. |
| `standalone` | Une autre façon de mettre en ligne, où le Worker sert lui-même les fichiers de l'interface. Voir plus bas. |
| `tests` | Tests unitaires, tests de l'API dans le moteur de Cloudflare, et parcours complets dans un navigateur. |

Quelques choix à connaître :

- **Mots de passe.** Le mot de passe ne quitte jamais le navigateur. Celui-ci en dérive une clé (PBKDF2, 600 000 tours) et n'envoie que cette clé. Le serveur n'en garde qu'une empreinte.
- **Passages.** Un rebond garde la position du passage et son texte exact. Si la présentation d'un sujet est modifiée, le passage est retrouvé par son contenu.
- **Direct.** Chaque changement d'un sujet porte un numéro. Le navigateur détecte ainsi un message manqué et recharge le sujet de lui-même.
- **Garde-fous.** Limites de débit par adresse IP et par compte, taille maximale des requêtes, politique de sécurité stricte dans `public/_headers`. Les limites par adresse IP sont appliquées deux fois. Les compteurs de Cloudflare, approximatifs, écartent le gros d'un afflux. La base applique ensuite les mêmes limites de façon exacte (`src/worker/db/gate.ts`).

Le schéma de la base est dans `src/worker/db/schema.ts`.

## Travailler en local

Il faut Node 22 ou plus récent.

```bash
npm install
```

```bash
cp .dev.vars.example .dev.vars
```

```bash
npm run dev
```

Le site s'ouvre sur `http://localhost:5173`. Pour créer le compte administrateur local, ouvre `http://localhost:5173/installation#jeton=jeton-installation-local`.

## Tests

```bash
npm run check
```

Cette commande vérifie les types, lance les tests unitaires et ceux de l'API, puis construit le site. Elle tourne aussi sur GitHub à chaque envoi de code.

Les parcours complets se jouent dans un vrai navigateur, contre le site local. Ils créent un sujet et des comptes de test, puis les suppriment.

```bash
npm install --no-save playwright
```

```bash
npx playwright install chromium
```

```bash
npm run test:e2e
```

Le site doit tourner pendant ce temps (`npm run dev` dans un autre terminal). Le script refuse toute adresse qui n'est pas locale.

## Mettre en ligne

1. Connecte l'outil de Cloudflare à ton compte.

   ```bash
   npx wrangler login
   ```

2. Indique l'adresse publique du site dans un fichier `.env.production.local`. Elle sert à l'image d'aperçu quand un lien est partagé sur Discord ou ailleurs. Ce fichier n'est pas publié.

   ```bash
   echo "VITE_SITE_URL=https://louloubrain.exemple.workers.dev" > .env.production.local
   ```

3. Construis et envoie le site.

   ```bash
   npm run deploy
   ```

4. Choisis un jeton d'installation long et impossible à deviner, puis enregistre-le comme secret.

   ```bash
   npx wrangler secret put SETUP_TOKEN
   ```

5. Ouvre `https://ton-adresse/installation#jeton=LE_JETON` et crée le compte administrateur. Le lien ne fonctionne que tant qu'aucun compte administrateur n'existe.

6. Une fois le compte créé, tu peux retirer le secret.

   ```bash
   npx wrangler secret delete SETUP_TOKEN
   ```

Pour vérifier que le site répond, ouvre `https://ton-adresse/api/health`. La réponse donne la version du schéma et le lieu d'hébergement de la base. Si elle contient `"jurisdiction":"eu"` et `"confirmed":true`, la base est bien hébergée dans l'Union européenne. Le champ `edgeLimiter` indique que le compteur de débit de Cloudflare répond.

### Si l'envoi des fichiers statiques est impossible

La commande `npm run deploy` confie les fichiers de l'interface à l'hébergement statique de Cloudflare. Certains environnements ne peuvent pas faire cet envoi. C'est le cas d'une session Claude dans le cloud, parce que sa connexion à Cloudflare remplace le jeton que cet envoi demande. Utilise alors la version autonome.

```bash
npm run deploy:standalone
```

Dans cette version, le Worker garde les fichiers de l'interface en mémoire et les sert lui-même. Le site se comporte de la même façon pour les visiteurs, avec les mêmes en-têtes de sécurité, lus dans `public/_headers`. La différence est le coût. Chaque fichier demandé compte comme une requête du Worker, alors que l'hébergement statique ne compte rien.

Les deux commandes mettent à jour le même site et la même base. On peut passer de l'une à l'autre à tout moment.

Pour essayer la version autonome en local :

```bash
npm run build:standalone
```

```bash
npx wrangler dev --config dist/standalone/wrangler.json
```

## Règles à respecter

- **Ne jamais renommer ni supprimer la classe `LoulouBrainDB`**, ni sa ligne dans `migrations` de `wrangler.jsonc`. Toutes les données du site y sont attachées et partiraient avec elle.
- **Pour faire évoluer la base**, ajouter une entrée à la fin du tableau `MIGRATIONS` de `src/worker/db/schema.ts`. Ne jamais modifier une entrée déjà publiée.
- **Ne rien écrire de secret dans le dépôt.** Les secrets passent par `.dev.vars` en local et par `wrangler secret` en ligne.

## Ce qui n'est pas inclus

- L'envoi d'e-mails. Une personne qui a oublié son mot de passe demande un lien à l'équipe, par exemple sur Discord.
- La connexion avec un compte Twitch.
- Un aperçu de lien propre à chaque sujet. L'aperçu est le même pour tout le site.
- Les mentions légales. La page « Charte et données personnelles » décrit les règles et l'usage des données, mais le nom et le contact de la personne responsable du site sont à compléter.
