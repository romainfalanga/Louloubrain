import { useEffect } from "react";

const SITE = "LoulouBrain";

/** Titre de l'onglet du navigateur pour la page en cours. */
export function useTitle(title: string | null): void {
  useEffect(() => {
    document.title = title ? `${title} · ${SITE}` : `${SITE} · Réfléchissons ensemble`;
  }, [title]);
}
