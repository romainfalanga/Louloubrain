/** Brouillons gardés dans le navigateur, pour ne pas perdre un texte en cours d'écriture. */

const PREFIX = "louloubrain:brouillon:";

function storage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export function readDraft(key: string): string {
  try {
    return storage()?.getItem(PREFIX + key) ?? "";
  } catch {
    return "";
  }
}

export function writeDraft(key: string, text: string): void {
  try {
    if (text.trim()) storage()?.setItem(PREFIX + key, text);
    else storage()?.removeItem(PREFIX + key);
  } catch {
    // Stockage indisponible ou plein : le brouillon n'est simplement pas gardé.
  }
}

export function clearDraft(key: string): void {
  writeDraft(key, "");
}

/** Intention mise de côté le temps de se connecter : on rouvre l'éditeur au retour. */
const INTENT_KEY = "louloubrain:intention";

export interface PendingIntent {
  slug: string;
  parentId: string | null;
  anchor: { start: number; end: number; quote: string } | null;
}

export function saveIntent(intent: PendingIntent): void {
  try {
    window.sessionStorage.setItem(INTENT_KEY, JSON.stringify(intent));
  } catch {
    // Sans stockage de session, la personne devra simplement refaire sa sélection.
  }
}

export function takeIntent(slug: string): PendingIntent | null {
  try {
    const raw = window.sessionStorage.getItem(INTENT_KEY);
    if (!raw) return null;
    const intent = JSON.parse(raw) as PendingIntent;
    if (intent.slug !== slug) return null;
    window.sessionStorage.removeItem(INTENT_KEY);
    return intent;
  } catch {
    return null;
  }
}
