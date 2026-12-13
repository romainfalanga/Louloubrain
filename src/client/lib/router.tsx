/** Petit routeur : il suit l'adresse de la page et intercepte les clics sur les liens internes. */
import { useSyncExternalStore, type AnchorHTMLAttributes, type MouseEvent, type ReactNode } from "react";

const listeners = new Set<() => void>();

function notify(): void {
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  window.addEventListener("popstate", listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("popstate", listener);
  };
}

function current(): string {
  return window.location.pathname + window.location.search;
}

/**
 * Change de page. `state` est rangé avec l'entrée d'historique : on le retrouve dans `window.history.state`
 * en revenant dessus.
 */
export function navigate(to: string, options: { replace?: boolean; keepScroll?: boolean; state?: unknown } = {}): void {
  if (to === current()) return;
  if (options.replace) window.history.replaceState(options.state ?? null, "", to);
  else window.history.pushState(options.state ?? null, "", to);
  notify();
  if (!options.replace && !options.keepScroll) window.scrollTo(0, 0);
}

export interface Location {
  path: string;
  query: URLSearchParams;
  /** Chemin complet avec ses paramètres, utile pour revenir ici après une connexion. */
  full: string;
}

export function useLocation(): Location {
  const full = useSyncExternalStore(subscribe, current);
  const [path = "/", search = ""] = full.split("?");
  return { path: path.length > 1 ? path.replace(/\/+$/, "") : path, query: new URLSearchParams(search), full };
}

/** Compare un chemin à un modèle comme /sujet/:slug/c/:id. Renvoie les paramètres, ou null. */
export function matchPath(pattern: string, path: string): Record<string, string> | null {
  const patternParts = pattern.split("/").filter(Boolean);
  const pathParts = path.split("/").filter(Boolean);
  if (patternParts.length !== pathParts.length) return null;
  const params: Record<string, string> = {};
  for (let i = 0; i < patternParts.length; i++) {
    const expected = patternParts[i]!;
    const actual = pathParts[i]!;
    if (expected.startsWith(":")) {
      try {
        params[expected.slice(1)] = decodeURIComponent(actual);
      } catch {
        return null;
      }
    } else if (expected !== actual) {
      return null;
    }
  }
  return params;
}

interface LinkProps extends Omit<AnchorHTMLAttributes<HTMLAnchorElement>, "href"> {
  href: string;
  children: ReactNode;
}

export function Link({ href, children, onClick, ...rest }: LinkProps) {
  const handle = (event: MouseEvent<HTMLAnchorElement>) => {
    onClick?.(event);
    if (event.defaultPrevented || event.button !== 0) return;
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    // Un lien qui demande un nouvel onglet est laissé au navigateur.
    if (rest.target && rest.target !== "_self") return;
    event.preventDefault();
    navigate(href);
  };
  return (
    <a href={href} onClick={handle} {...rest}>
      {children}
    </a>
  );
}

/** Adresse de connexion qui ramène ensuite à la page en cours. */
export function loginHref(from: string, page: "connexion" | "inscription" = "connexion"): string {
  return from && from !== "/" ? `/${page}?retour=${encodeURIComponent(from)}` : `/${page}`;
}

/** N'accepte comme page de retour qu'un chemin interne au site. */
export function safeReturn(value: string | null): string {
  return value && value.startsWith("/") && !value.startsWith("//") && !value.startsWith("/\\") ? value : "/";
}
