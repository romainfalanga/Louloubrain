/**
 * Schéma de la base. Chaque entrée du tableau est une migration, appliquée une seule fois et dans l'ordre.
 * Pour faire évoluer le schéma, ajouter une entrée à la fin. Ne jamais modifier une entrée existante.
 */
export const MIGRATIONS: string[] = [
  /* 1 — schéma initial */
  `
  CREATE TABLE users (
    id TEXT PRIMARY KEY,
    pseudo TEXT NOT NULL,
    pseudo_key TEXT NOT NULL UNIQUE,
    email TEXT NOT NULL,
    email_key TEXT NOT NULL UNIQUE,
    pass_hash TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('member', 'moderator', 'admin')),
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'banned')),
    created_at INTEGER NOT NULL,
    last_seen_at INTEGER,
    -- Rebonds reçus depuis la dernière visite de la page d'activité.
    unread INTEGER NOT NULL DEFAULT 0,
    activity_seen_at INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX users_created ON users (created_at);
  -- Retrouver l'équipe sans parcourir tous les comptes.
  CREATE INDEX users_staff ON users (role) WHERE role <> 'member';

  CREATE TABLE sessions (
    token_hash TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL
  );
  CREATE INDEX sessions_user ON sessions (user_id);

  CREATE TABLE password_resets (
    token_hash TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL,
    used_at INTEGER
  );

  CREATE TABLE topics (
    id TEXT PRIMARY KEY,
    slug TEXT NOT NULL UNIQUE,
    title TEXT NOT NULL,
    intro TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'open', 'closed')),
    premoderated INTEGER NOT NULL DEFAULT 0,
    created_by TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    n_reflections INTEGER NOT NULL DEFAULT 0,
    n_replies INTEGER NOT NULL DEFAULT 0,
    last_activity_at INTEGER
  );

  -- Une ligne par réflexion ou rebond. parent_id vide = réflexion de premier niveau.
  -- anchor_* désigne le passage ciblé dans le texte du parent (ou dans l'introduction du sujet).
  CREATE TABLE contributions (
    id TEXT PRIMARY KEY,
    topic_id TEXT NOT NULL,
    parent_id TEXT,
    depth INTEGER NOT NULL DEFAULT 0,
    author_id TEXT,
    body TEXT NOT NULL,
    anchor_start INTEGER,
    anchor_end INTEGER,
    anchor_quote TEXT,
    status TEXT NOT NULL DEFAULT 'published' CHECK (status IN ('published', 'pending', 'hidden', 'deleted')),
    featured INTEGER NOT NULL DEFAULT 0,
    hearts INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    edited_at INTEGER
  );
  CREATE INDEX contributions_topic ON contributions (topic_id, created_at);
  CREATE INDEX contributions_parent ON contributions (parent_id);
  CREATE INDEX contributions_author ON contributions (author_id, created_at);
  -- Contributions à examiner par l'équipe : en attente de validation ou masquées.
  CREATE INDEX contributions_review ON contributions (topic_id, created_at) WHERE status IN ('pending', 'hidden');

  CREATE TABLE hearts (
    contribution_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (contribution_id, user_id)
  ) WITHOUT ROWID;
  CREATE INDEX hearts_user ON hearts (user_id);

  CREATE TABLE reports (
    contribution_id TEXT NOT NULL,
    reporter_id TEXT NOT NULL,
    reason TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL,
    resolved_at INTEGER,
    resolved_by TEXT,
    PRIMARY KEY (contribution_id, reporter_id)
  ) WITHOUT ROWID;
  CREATE INDEX reports_open ON reports (created_at) WHERE resolved_at IS NULL;
  CREATE INDEX reports_reporter ON reports (reporter_id, created_at);

  CREATE TABLE settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  ) WITHOUT ROWID;

  -- Petits fichiers du site, comme l'image de profil. data est encodé en base64.
  CREATE TABLE assets (
    key TEXT PRIMARY KEY,
    type TEXT NOT NULL,
    data TEXT NOT NULL,
    updated_at INTEGER NOT NULL
  ) WITHOUT ROWID;

  CREATE TABLE moderation_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    actor_id TEXT,
    action TEXT NOT NULL,
    target TEXT NOT NULL,
    detail TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL
  );
  `,

  /* 2 — date de première publication d'une contribution.
     Elle diffère de la date d'écriture quand le texte a d'abord attendu une validation :
     c'est elle qui dit si un rebond est nouveau pour la personne qui le reçoit. */
  `
  ALTER TABLE contributions ADD COLUMN published_at INTEGER;
  UPDATE contributions SET published_at = created_at WHERE status <> 'pending';
  `,

  /* 3 — numéro d'ordre des changements d'un sujet.
     Chaque changement diffusé en direct porte le numéro suivant. Le navigateur sait ainsi
     si l'état qu'il a chargé contient déjà un changement, et s'il en a manqué un. */
  `
  ALTER TABLE topics ADD COLUMN seq INTEGER NOT NULL DEFAULT 0;
  `,
];
