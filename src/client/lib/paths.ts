/** Adresses des pages d'un sujet. Le sujet et chacun de ses textes ont la leur : on peut les partager. */
import { navigate } from "./router";

/** Identifiant de la carte du sujet, à la racine de l'arbre. */
export const ROOT_ID = "__sujet__";

export function topicHref(slug: string): string {
  return `/sujet/${slug}`;
}

/** Adresse d'un texte : l'arbre du sujet s'ouvre avec ce texte choisi. */
export function nodeHref(slug: string, id: string): string {
  return `/sujet/${slug}/c/${id}`;
}

/** Adresse de l'arbre selon ce qui y est choisi : rien, la présentation du sujet, ou un texte. */
export function selectionHref(slug: string, id: string | null): string {
  if (id === null) return topicHref(slug);
  return id === ROOT_ID ? `/sujet/${slug}/presentation` : nodeHref(slug, id);
}

/**
 * Ce que l'historique retient d'une lecture : `steps` compte les textes ouverts depuis le point de départ.
 * Fermer la lecture revient d'autant en arrière et montre l'arbre seul : le bouton Retour du téléphone quitte
 * ensuite le sujet, au lieu de rouvrir un à un les textes déjà lus.
 * Le point de départ est l'arbre seul, ou bien le texte par lequel on est arrivé (`landed`), avec un lien partagé.
 */
interface ReadingState {
  reading: true;
  steps: number;
  landed: boolean;
}

function readingState(): ReadingState | null {
  const state: unknown = window.history.state;
  if (typeof state !== "object" || state === null) return null;
  const { reading, steps, landed } = state as Partial<ReadingState>;
  return reading === true && typeof steps === "number" && steps > 0 ? { reading, steps, landed: landed === true } : null;
}

function samePath(a: string, b: string): boolean {
  return a.replace(/\/+$/, "") === b.replace(/\/+$/, "");
}

/** Ouvre un texte (ou la présentation du sujet) en lecture, par-dessus l'arbre. */
export function openReading(slug: string, id: string): void {
  const previous = readingState();
  const state: ReadingState = samePath(window.location.pathname, topicHref(slug))
    ? { reading: true, steps: 1, landed: false }
    : { reading: true, steps: (previous?.steps ?? 0) + 1, landed: previous?.landed ?? true };
  navigate(selectionHref(slug, id), { keepScroll: true, state });
}

/** Un retour en arrière est en cours : un second appel, avant qu'il n'aboutisse, reculerait deux fois. */
let leaving = false;

/** Ferme la lecture et revient à l'arbre seul. */
export function closeReading(slug: string): void {
  if (leaving) return;
  const tree = topicHref(slug);
  const state = readingState();
  // Arrivé directement sur ce texte : l'arbre prend sa place dans l'historique.
  if (!state) {
    navigate(tree, { keepScroll: true, replace: true });
    return;
  }
  leaving = true;
  const done = () => {
    window.clearTimeout(timer);
    window.removeEventListener("popstate", done);
    leaving = false;
    // Revenu sur le texte d'arrivée : l'arbre prend sa place.
    if (state.landed) navigate(tree, { keepScroll: true, replace: true });
  };
  const timer = window.setTimeout(done, 1000);
  window.addEventListener("popstate", done);
  window.history.go(-state.steps);
}
