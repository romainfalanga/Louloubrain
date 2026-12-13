/** Outils communs aux tests de l'API. Chaque requête traverse le Worker comme en production. */
import { exports } from "cloudflare:workers";

export const ORIGIN = "https://louloubrain.test";
export const SETUP_TOKEN = "jeton-de-test";

let counter = 0;

/** Clé fixe du compte administrateur de test, au format attendu (43 caractères en base64url). */
const ADMIN_KEY = "cle-admin-de-test-0123456789-ABCDEFGHIJKLMN";

/** Clé de 32 octets en base64url, comme celle que le navigateur dérive du mot de passe. */
export function randomKey(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** Laisse passer quelques millisecondes, pour que deux actions successives n'aient pas la même date. */
export const tick = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 5));

export function unique(prefix: string): string {
  counter++;
  return `${prefix}${counter}${Math.random().toString(36).slice(2, 7)}`;
}

export interface Reply<T = any> {
  status: number;
  data: T;
  headers: Headers;
}

/** Un navigateur simulé : il garde son cookie de session et sa propre adresse IP. */
export class Browser {
  cookie: string | null = null;
  readonly ip = `10.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}.${++counter % 250}`;

  async request<T = any>(method: string, path: string, body?: unknown, extra: Record<string, string> = {}): Promise<Reply<T>> {
    const headers: Record<string, string> = { "CF-Connecting-IP": this.ip, ...extra };
    if (method !== "GET" && headers.Origin === undefined) headers.Origin = ORIGIN;
    if (body !== undefined && headers["Content-Type"] === undefined) headers["Content-Type"] = "application/json";
    if (this.cookie) headers.Cookie = this.cookie;
    const response = await exports.default.fetch(
      new Request(ORIGIN + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }),
    );
    const setCookie = response.headers.get("Set-Cookie");
    if (setCookie) {
      const value = /lb_session=([^;]*)/.exec(setCookie)?.[1];
      this.cookie = value ? `lb_session=${value}` : null;
    }
    const text = await response.text();
    let data: unknown = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = text;
    }
    return { status: response.status, data: data as T, headers: response.headers };
  }

  get = <T = any>(path: string) => this.request<T>("GET", path);
  post = <T = any>(path: string, body: unknown = {}) => this.request<T>("POST", path, body);
  put = <T = any>(path: string, body: unknown = {}) => this.request<T>("PUT", path, body);
  patch = <T = any>(path: string, body: unknown = {}) => this.request<T>("PATCH", path, body);
  delete = <T = any>(path: string, body?: unknown) => this.request<T>("DELETE", path, body);
}

export interface Account {
  browser: Browser;
  id: string;
  pseudo: string;
  email: string;
  key: string;
}

/** Crée le compte administrateur s'il n'existe pas encore, sinon s'y connecte. */
export async function admin(): Promise<Account> {
  const browser = new Browser();
  const account = { pseudo: "Louloutic", email: "admin@louloubrain.test", key: ADMIN_KEY };
  const created = await browser.post("/api/setup", { setupToken: SETUP_TOKEN, ...account });
  if (created.status === 200) return { browser, id: created.data.user.id, ...account };
  const logged = await browser.post("/api/auth/login", { email: account.email, key: account.key });
  if (logged.status !== 200) throw new Error(`connexion admin impossible : ${JSON.stringify(logged.data)}`);
  return { browser, id: logged.data.user.id, ...account };
}


export async function member(prefix = "membre"): Promise<Account> {
  const browser = new Browser();
  const pseudo = unique(prefix);
  const account = { pseudo, email: `${pseudo}@exemple.test`, key: randomKey() };
  const created = await browser.post("/api/auth/register", account);
  if (created.status !== 200) throw new Error(`inscription impossible : ${JSON.stringify(created.data)}`);
  return { browser, id: created.data.user.id, ...account };
}

export async function topic(
  owner: Account,
  options: { title?: string; intro?: string; status?: string; premoderated?: boolean } = {},
): Promise<{ id: string; slug: string; title: string; intro: string }> {
  const created = await owner.browser.post("/api/topics", {
    title: options.title ?? unique("Sujet de test "),
    intro: options.intro ?? "Une présentation du sujet, avec assez de texte pour y ancrer un passage précis.",
    status: options.status ?? "open",
    premoderated: options.premoderated ?? false,
  });
  if (created.status !== 200) throw new Error(`création du sujet impossible : ${JSON.stringify(created.data)}`);
  return created.data;
}
