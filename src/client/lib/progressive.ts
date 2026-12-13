/**
 * Affichage progressif d'une longue liste.
 * Seule une première page est dessinée. La suite arrive quand on approche du bas de la liste,
 * ou en appuyant sur le bouton. La page reste légère, même avec des centaines de textes.
 */
import { useCallback, useEffect, useReducer, useRef, type RefObject } from "react";

export const PAGE_SIZE = 30;

export interface Progressive<T> {
  /** Les éléments à dessiner maintenant. */
  visible: T[];
  /** Combien d'éléments attendent encore. */
  remaining: number;
  /** Affiche la page suivante. */
  more: () => void;
  /** À poser sur l'élément placé juste après la liste : la suite se charge quand il approche de l'écran. */
  end: RefObject<HTMLDivElement | null>;
}

/**
 * @param memory   Nombre d'éléments déjà affichés, liste par liste. Il vit hors du composant :
 *                 en revenant sur la page, on retrouve la liste telle qu'on l'avait laissée.
 * @param key      Nom de la liste en cours. Il change avec le tri ou le filtre.
 * @param mustShow Élément qui doit être dessiné, même s'il se trouve loin dans la liste.
 */
export function useProgressive<T extends { id: string }>(
  list: T[],
  memory: Map<string, number>,
  key: string,
  mustShow: string | null,
): Progressive<T> {
  const [, redraw] = useReducer((n: number) => n + 1, 0);

  let limit = memory.get(key) ?? PAGE_SIZE;
  if (mustShow) {
    const index = list.findIndex((item) => item.id === mustShow);
    if (index >= limit) {
      limit = (Math.floor(index / PAGE_SIZE) + 1) * PAGE_SIZE;
      memory.set(key, limit);
    }
  }
  const remaining = Math.max(0, list.length - limit);

  const more = useCallback(() => {
    memory.set(key, (memory.get(key) ?? PAGE_SIZE) + PAGE_SIZE);
    redraw();
  }, [memory, key]);

  const end = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const element = end.current;
    if (!element || remaining === 0 || typeof IntersectionObserver === "undefined") return;
    // Un nouvel observateur à chaque page : s'il reste de la place à l'écran, la page suivante arrive aussitôt.
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) more();
      },
      { rootMargin: "900px 0px" },
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, [limit, remaining, more]);

  return { visible: remaining > 0 ? list.slice(0, limit) : list, remaining, more, end };
}
