/** Comptes, sessions et installation du premier compte administrateur. */
import type { SessionDTO } from "../../shared/types";
import { foldKey } from "../../shared/text";
import { emailProblem, KEY_PATTERN, pseudoProblem } from "../../shared/validation";
import { Fail, fail, requireUser, toMeDTO, type Cx, type Store, type UserRow } from "./core";
import { hashKey, newId, newToken, safeEqual, sha256, verifyKey } from "./crypto";
import { adminCount, readAdminSettings, readSite } from "./settings";
import { removeUserContent } from "./ops-nodes";

const SESSION_TTL = 60 * 24 * 3600 * 1000; // 60 jours
const RESET_TTL = 48 * 3600 * 1000; // 48 heures
const SEEN_EVERY = 6 * 3600 * 1000;

/** Retrouve la personne connectée à partir du jeton de session. */
export function resolveViewer(store: Store, token: string | null, now: number): UserRow | null {
  if (!token) return null;
  const row = store.first<UserRow & { expires_at: number }>(
    `SELECT u.*, s.expires_at FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ?`,
    sha256(token),
  );
  if (!row || row.expires_at <= now || row.status !== "active") return null;
  if (!row.last_seen_at || now - row.last_seen_at > SEEN_EVERY) {
    store.run("UPDATE users SET last_seen_at = ? WHERE id = ?", now, row.id);
  }
  return row;
}

function openSession(cx: Cx, userId: string): string {
  const token = newToken();
  cx.store.run("DELETE FROM sessions WHERE user_id = ? AND expires_at <= ?", userId, cx.now);
  cx.store.run(
    "INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)",
    sha256(token),
    userId,
    cx.now,
    cx.now + SESSION_TTL,
  );
  return token;
}

function checkKey(key: string): void {
  if (!KEY_PATTERN.test(key)) throw fail.badRequest("Mot de passe invalide.");
}

function createUser(
  cx: Cx,
  input: { pseudo: string; email: string; key: string },
  role: "member" | "admin",
): UserRow {
  const pseudo = input.pseudo.trim();
  const email = input.email.trim();
  const problem = pseudoProblem(pseudo, { allowReserved: role === "admin" }) ?? emailProblem(email);
  if (problem) throw fail.badRequest(problem);
  checkKey(input.key);

  const pseudoKey = foldKey(pseudo);
  const emailKey = foldKey(email);
  if (cx.store.first("SELECT 1 FROM users WHERE pseudo_key = ?", pseudoKey)) {
    throw fail.conflict("Ce pseudo est déjà pris.", "pseudo_pris");
  }
  if (cx.store.first("SELECT 1 FROM users WHERE email_key = ?", emailKey)) {
    throw fail.conflict("Un compte existe déjà avec cette adresse e-mail.", "email_pris");
  }

  const row: UserRow = {
    id: newId(),
    pseudo,
    pseudo_key: pseudoKey,
    email,
    email_key: emailKey,
    pass_hash: hashKey(input.key),
    role,
    status: "active",
    created_at: cx.now,
    last_seen_at: cx.now,
    unread: 0,
    activity_seen_at: cx.now,
  };
  cx.store.run(
    `INSERT INTO users
       (id, pseudo, pseudo_key, email, email_key, pass_hash, role, status, created_at, last_seen_at, activity_seen_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?)`,
    row.id,
    row.pseudo,
    row.pseudo_key,
    row.email,
    row.email_key,
    row.pass_hash,
    row.role,
    row.created_at,
    row.last_seen_at,
    row.activity_seen_at,
  );
  if (cx.memo.users !== null) cx.memo.users++;
  return row;
}

/** Ouvre une session pour ce compte et renvoie ce que le navigateur doit savoir après une connexion. */
function signIn(cx: Cx, user: UserRow): SessionDTO {
  cx.setSession(openSession(cx, user.id));
  return { user: toMeDTO(user, cx.store), site: readSite(cx.store) };
}

/* Tentatives de connexion ratées, gardées en mémoire le temps de vie de l'objet. */
const failures = new Map<string, { count: number; since: number }>();
const FAILURE_WINDOW = 15 * 60 * 1000;
const FAILURE_LIMIT = 10;

export const authOps = {
  "site.get"(cx: Cx): SessionDTO {
    return { user: cx.viewer ? toMeDTO(cx.viewer, cx.store) : null, site: readSite(cx.store) };
  },

  "setup.create"(cx: Cx, args: { setupToken: string; pseudo: string; email: string; key: string }): SessionDTO {
    const expected = cx.env.SETUP_TOKEN;
    if (!expected) throw fail.forbidden("L'installation n'est pas activée sur ce site.");
    if (adminCount(cx.store) > 0) throw fail.forbidden("Le compte administrateur existe déjà.");
    if (!safeEqual(args.setupToken, expected)) throw fail.forbidden("Ce lien d'installation n'est pas valide.");
    return signIn(cx, createUser(cx, args, "admin"));
  },

  "auth.register"(cx: Cx, args: { pseudo: string; email: string; key: string; code: string }): SessionDTO {
    const settings = readAdminSettings(cx.store);
    if (settings.registration === "closed") {
      throw fail.forbidden("Les inscriptions sont fermées pour le moment.");
    }
    if (settings.registration === "code") {
      const given = args.code.trim().toLowerCase();
      const expected = settings.accessCode.trim().toLowerCase();
      if (!expected || !given || !safeEqual(given, expected)) {
        throw fail.forbidden("Ce code d'accès n'est pas le bon.");
      }
    }
    return signIn(cx, createUser(cx, args, "member"));
  },

  "auth.login"(cx: Cx, args: { email: string; key: string }): SessionDTO {
    const emailKey = foldKey(args.email);
    const attempts = failures.get(emailKey);
    if (attempts && cx.now - attempts.since < FAILURE_WINDOW && attempts.count >= FAILURE_LIMIT) {
      throw fail.tooMany("Trop de tentatives. Réessaie dans quelques minutes.");
    }
    const user = cx.store.first<UserRow>("SELECT * FROM users WHERE email_key = ?", emailKey);
    const ok = user !== null && KEY_PATTERN.test(args.key) && verifyKey(args.key, user.pass_hash);
    if (!user || !ok) {
      if (!attempts || cx.now - attempts.since >= FAILURE_WINDOW) failures.set(emailKey, { count: 1, since: cx.now });
      else attempts.count++;
      if (failures.size > 5000) failures.clear();
      throw new Fail(401, "identifiants", "E-mail ou mot de passe incorrect.");
    }
    if (user.status === "banned") throw fail.forbidden("Ce compte a été suspendu.");
    failures.delete(emailKey);
    return signIn(cx, user);
  },

  "auth.logout"(cx: Cx): SessionDTO {
    if (cx.token) cx.store.run("DELETE FROM sessions WHERE token_hash = ?", sha256(cx.token));
    cx.setSession(null);
    return { user: null, site: readSite(cx.store) };
  },

  "auth.changePassword"(cx: Cx, args: { currentKey: string; newKey: string }): { ok: true } {
    const user = requireUser(cx);
    checkKey(args.newKey);
    if (!KEY_PATTERN.test(args.currentKey) || !verifyKey(args.currentKey, user.pass_hash)) {
      throw fail.forbidden("Ton mot de passe actuel n'est pas le bon.");
    }
    cx.store.run("UPDATE users SET pass_hash = ? WHERE id = ?", hashKey(args.newKey), user.id);
    // Les autres appareils sont déconnectés.
    cx.store.run(
      "DELETE FROM sessions WHERE user_id = ? AND token_hash <> ?",
      user.id,
      cx.token ? sha256(cx.token) : "",
    );
    return { ok: true };
  },

  "auth.deleteAccount"(cx: Cx, args: { key: string }): { ok: true } {
    const user = requireUser(cx);
    if (!KEY_PATTERN.test(args.key) || !verifyKey(args.key, user.pass_hash)) {
      throw fail.forbidden("Ton mot de passe n'est pas le bon.");
    }
    if (user.role === "admin" && adminCount(cx.store) <= 1) {
      throw fail.conflict("Ce compte est le seul compte administrateur. Nomme d'abord une autre personne.");
    }
    removeUserContent(cx, user.id);
    cx.store.run("UPDATE topics SET created_by = NULL WHERE created_by = ?", user.id);
    cx.store.run("DELETE FROM sessions WHERE user_id = ?", user.id);
    cx.store.run("DELETE FROM password_resets WHERE user_id = ?", user.id);
    cx.store.run("DELETE FROM users WHERE id = ?", user.id);
    cx.memo.users = null;
    cx.setSession(null);
    return { ok: true };
  },

  /** Renvoie l'adresse associée à un lien de réinitialisation : le navigateur en a besoin pour dériver la clé. */
  "auth.resetInfo"(cx: Cx, args: { resetToken: string }): { email: string; pseudo: string } {
    const user = findReset(cx, args.resetToken);
    return { email: user.email_key, pseudo: user.pseudo };
  },

  "auth.resetComplete"(cx: Cx, args: { resetToken: string; key: string }): SessionDTO {
    const user = findReset(cx, args.resetToken);
    checkKey(args.key);
    if (user.status === "banned") throw fail.forbidden("Ce compte a été suspendu.");
    cx.store.run("UPDATE users SET pass_hash = ? WHERE id = ?", hashKey(args.key), user.id);
    cx.store.run("UPDATE password_resets SET used_at = ? WHERE token_hash = ?", cx.now, sha256(args.resetToken));
    cx.store.run("DELETE FROM sessions WHERE user_id = ?", user.id);
    return signIn(cx, user);
  },
};

function findReset(cx: Cx, resetToken: string): UserRow {
  const row = cx.store.first<UserRow & { expires_at: number; used_at: number | null }>(
    `SELECT u.*, r.expires_at, r.used_at FROM password_resets r JOIN users u ON u.id = r.user_id WHERE r.token_hash = ?`,
    sha256(resetToken),
  );
  if (!row || row.used_at !== null || row.expires_at <= cx.now) {
    throw fail.notFound("Ce lien de réinitialisation n'est plus valable. Demandes-en un nouveau.");
  }
  return row;
}

/** Crée un lien de réinitialisation pour un compte. Réservé à l'administration. */
export function createResetToken(cx: Cx, userId: string): string {
  const token = newToken();
  cx.store.run("DELETE FROM password_resets WHERE user_id = ?", userId);
  cx.store.run(
    "INSERT INTO password_resets (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)",
    sha256(token),
    userId,
    cx.now,
    cx.now + RESET_TTL,
  );
  return token;
}
