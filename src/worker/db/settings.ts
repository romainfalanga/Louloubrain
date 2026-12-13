/** Réglages du site, stockés sous forme de paires clé/valeur. */
import type { AdminSettings, RegistrationMode, SiteDTO } from "../../shared/types";
import type { Store } from "./core";

const DEFAULTS: Record<string, string> = {
  registration: "open",
  access_code: "",
  avatar_version: "",
  link_twitch: "https://www.twitch.tv/louloutic",
  link_discord: "https://discord.gg/qEaVB6W8Sw",
  link_linktree: "https://linktr.ee/louloutic",
};

function readAll(store: Store): Record<string, string> {
  const values = { ...DEFAULTS };
  for (const row of store.all<{ key: string; value: string }>("SELECT key, value FROM settings")) {
    values[row.key] = row.value;
  }
  return values;
}

function registrationMode(value: string | undefined): RegistrationMode {
  return value === "code" || value === "closed" ? value : "open";
}

export function writeSetting(store: Store, key: string, value: string): void {
  store.run(
    "INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value",
    key,
    value,
  );
}

export function readAdminSettings(store: Store): AdminSettings {
  const values = readAll(store);
  return {
    registration: registrationMode(values.registration),
    accessCode: values.access_code ?? "",
    links: {
      twitch: values.link_twitch ?? "",
      discord: values.link_discord ?? "",
      linktree: values.link_linktree ?? "",
    },
  };
}

export function writeAdminSettings(store: Store, settings: AdminSettings): void {
  writeSetting(store, "registration", settings.registration);
  writeSetting(store, "access_code", settings.accessCode);
  writeSetting(store, "link_twitch", settings.links.twitch);
  writeSetting(store, "link_discord", settings.links.discord);
  writeSetting(store, "link_linktree", settings.links.linktree);
}

/** Nombre de comptes administrateurs. La condition sur 'member' permet d'utiliser l'index users_staff. */
export function adminCount(store: Store): number {
  return store.scalar("SELECT COUNT(*) FROM users WHERE role <> 'member' AND role = 'admin'");
}

export function readSite(store: Store): SiteDTO {
  const values = readAll(store);
  return {
    registration: registrationMode(values.registration),
    needsSetup: adminCount(store) === 0,
    // Le numéro de version change à chaque nouvelle image : le navigateur peut la garder en cache sans limite.
    avatarUrl: values.avatar_version ? `/api/avatar?v=${values.avatar_version}` : "",
    links: {
      twitch: values.link_twitch ?? "",
      discord: values.link_discord ?? "",
      linktree: values.link_linktree ?? "",
    },
  };
}
