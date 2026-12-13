/**
 * Texte d'une contribution (ou présentation d'un sujet).
 *
 * - Les passages sur lesquels quelqu'un a déjà rebondi sont surlignés. Un clic dessus montre ces rebonds.
 * - Sélectionner un passage fait apparaître un bouton pour l'approfondir.
 *
 * Le texte est affiché tel quel, sans mise en forme : une position dans la page correspond
 * exactement à une position dans le texte enregistré. Le conteneur ne doit donc contenir
 * aucun autre caractère que ceux du texte.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { buildSegments, trimRange } from "../../shared/anchors";
import { LIMITS } from "../../shared/limits";
import type { Anchor } from "../../shared/types";
import { clearSelection, isCoarsePointer, readSelection } from "../lib/selection";
import { BranchIcon } from "./icons";

export interface AnchoredRebound {
  id: string;
  start: number;
  end: number;
}

interface Props {
  text: string;
  /** Rebonds ancrés sur un passage de ce texte. */
  anchors?: AnchoredRebound[];
  /** Rebonds mis en avant (passage en cours de consultation). */
  activeIds?: ReadonlySet<string>;
  /** Appelé quand un passage est choisi pour être approfondi. Sans cette fonction, la sélection ne propose rien. */
  onPick?: (anchor: Anchor) => void;
  /** Appelé au clic sur un passage surligné, avec les rebonds qui le concernent et l'élément cliqué. */
  onMarkClick?: (ids: string[], mark: HTMLElement) => void;
  pickLabel?: string;
  className?: string;
}

interface Picked {
  anchor: Anchor | null;
  tooLong: boolean;
  top: number;
  left: number;
}

export function SelectableText({
  text,
  anchors = [],
  activeIds,
  onPick,
  onMarkClick,
  pickLabel = "Approfondir ce passage",
  className,
}: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const [picked, setPicked] = useState<Picked | null>(null);
  const segments = useMemo(() => buildSegments(text, anchors), [text, anchors]);
  const canPick = onPick !== undefined;

  const measure = useCallback(() => {
    const container = ref.current;
    if (!container || !canPick) return;
    const selection = readSelection(container);
    if (!selection) {
      setPicked(null);
      return;
    }
    const range = trimRange(text, selection.start, selection.end);
    const length = range.end - range.start;
    if (length < LIMITS.quoteMin) {
      setPicked(null);
      return;
    }
    const tooLong = length > LIMITS.quoteMax;
    setPicked({
      anchor: tooLong ? null : { start: range.start, end: range.end, quote: text.slice(range.start, range.end) },
      tooLong,
      // Le bouton reste dans l'écran, même quand la sélection touche le bas de la fenêtre.
      top: Math.min(selection.rect.bottom + 10, window.innerHeight - 60),
      left: Math.min(Math.max(selection.rect.left + selection.rect.width / 2, 120), window.innerWidth - 120),
    });
  }, [text, canPick]);

  // Une page affiche beaucoup de textes à la fois : tant qu'aucune sélection n'est en cours
  // et que ce texte ne propose rien, il n'y a rien à recalculer.
  const showing = useRef(false);
  showing.current = picked !== null;

  useEffect(() => {
    if (!canPick) return;
    let frame = 0;
    const schedule = () => {
      if (!showing.current && (window.getSelection()?.isCollapsed ?? true)) return;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(measure);
    };
    document.addEventListener("selectionchange", schedule);
    // Le texte défile dans son panneau de lecture, pas dans la page : on écoute tous les défilements.
    window.addEventListener("scroll", schedule, { passive: true, capture: true });
    window.addEventListener("resize", schedule);
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener("selectionchange", schedule);
      window.removeEventListener("scroll", schedule, { capture: true });
      window.removeEventListener("resize", schedule);
    };
  }, [measure, canPick]);

  const confirm = () => {
    if (!picked?.anchor || !onPick) return;
    const anchor = picked.anchor;
    clearSelection();
    setPicked(null);
    onPick(anchor);
  };

  const touch = picked !== null && isCoarsePointer();

  return (
    <>
      <div ref={ref} className={`rich-text ${className ?? ""}`}>
        {segments.map((segment) => {
          if (segment.ids.length === 0) return <span key={segment.start}>{segment.text}</span>;
          const active = activeIds !== undefined && segment.ids.some((id) => activeIds.has(id));
          const label = `Voir ${segment.ids.length > 1 ? `les ${segment.ids.length} rebonds` : "le rebond"} sur ce passage`;
          return (
            <mark
              key={segment.start}
              className={`passage ${segment.ids.length > 1 ? "passage-many" : ""} ${active ? "passage-active" : ""}`}
              role={onMarkClick ? "button" : undefined}
              tabIndex={onMarkClick ? 0 : undefined}
              aria-label={onMarkClick ? label : undefined}
              title={onMarkClick ? label : undefined}
              onClick={(event) => {
                // Si la personne est en train de sélectionner du texte, on ne la dérange pas.
                const selection = window.getSelection();
                if (selection && !selection.isCollapsed) return;
                onMarkClick?.(segment.ids, event.currentTarget);
              }}
              onKeyDown={(event) => {
                if (event.key === "Enter" || event.key === " ") {
                  event.preventDefault();
                  onMarkClick?.(segment.ids, event.currentTarget);
                }
              }}
            >
              {segment.text}
            </mark>
          );
        })}
      </div>
      {picked &&
        createPortal(
          <div
            className={touch ? "pick-bar" : "pick-pop"}
            style={touch ? undefined : { top: picked.top, left: picked.left }}
            // Garder la sélection quand on appuie sur le bouton.
            onMouseDown={(event) => event.preventDefault()}
          >
            {picked.tooLong ? (
              <span className="pick-note">Ce passage est trop long. Sélectionne-en une partie plus courte.</span>
            ) : (
              <button type="button" className="btn btn-primary btn-small" onClick={confirm}>
                <BranchIcon size={18} />
                <span>{pickLabel}</span>
              </button>
            )}
          </div>,
          document.body,
        )}
    </>
  );
}
