/**
 * Feuille de lecture du téléphone. Elle monte du bas de l'écran, par-dessus l'arbre,
 * et se règle sur trois hauteurs : un aperçu, un peu plus de la moitié de l'écran, ou toute la hauteur.
 * On la règle en la faisant glisser (par son en-tête, ou par son contenu quand il est en haut),
 * ou en appuyant sur sa poignée.
 */
import {
  useEffect,
  useRef,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  type RefObject,
} from "react";

export type Snap = "peek" | "half" | "full";
const ORDER: Snap[] = ["peek", "half", "full"];

/** Les trois hauteurs de la feuille, d'après la hauteur du cadre qui la contient. */
export function sheetHeights(frame: number): Record<Snap, number> {
  const full = Math.max(0, Math.round(frame));
  return { peek: Math.min(148, full), half: Math.round(full * 0.58), full };
}

interface Props {
  /** Reçoit l'élément de la feuille : l'arbre s'en sert pour garder la carte choisie visible au-dessus. */
  ref?: RefObject<HTMLElement | null>;
  label: string;
  snap: Snap;
  heights: Record<Snap, number>;
  onSnap: (snap: Snap) => void;
  onClose: () => void;
  /** Change avec le texte affiché, pour retrouver la position de lecture de chacun. */
  contentKey: string;
  /** Position de lecture de chaque texte déjà ouvert : en y revenant, on reprend où l'on s'était arrêté. */
  memory: Map<string, number>;
  /** En-tête toujours visible : il sert aussi de poignée. */
  head: ReactNode;
  children: ReactNode;
}

interface Drag {
  startY: number;
  startHeight: number;
  lastY: number;
  moved: boolean;
  trace: { t: number; y: number }[];
}

export function Sheet({ ref, label, snap, heights, onSnap, onClose, contentKey, memory, head, children }: Props) {
  const root = useRef<HTMLElement | null>(null);
  const scroll = useRef<HTMLDivElement>(null);
  const grip = useRef<{ pointer: number; drag: Drag } | null>(null);
  const dragged = useRef(false);
  // Les gestes sont suivis par des écouteurs posés une fois : ils lisent toujours l'état le plus récent.
  const latest = useRef({ snap, heights, onSnap, onClose });
  latest.current = { snap, heights, onSnap, onClose };

  useEffect(() => {
    const element = scroll.current;
    if (element) element.scrollTop = memory.get(contentKey) ?? 0;
  }, [contentKey, memory]);

  const gesture = useRef({
    begin(y: number): Drag {
      const { heights: now, snap: at } = latest.current;
      return { startY: y, startHeight: now[at], lastY: y, moved: false, trace: [] };
    },
    move(drag: Drag, y: number, time: number): void {
      const element = root.current;
      if (!element) return;
      if (!drag.moved) {
        drag.moved = true;
        element.classList.add("sheet-dragging");
      }
      drag.lastY = y;
      drag.trace.push({ t: time, y });
      if (drag.trace.length > 6) drag.trace.shift();
      const height = Math.min(latest.current.heights.full, Math.max(56, drag.startHeight - (y - drag.startY)));
      element.style.height = `${height}px`;
    },
    end(drag: Drag): void {
      const element = root.current;
      if (!element || !drag.moved) return;
      element.classList.remove("sheet-dragging");
      // Le clic qui suit un glissement ne doit rien actionner.
      dragged.current = true;
      window.setTimeout(() => {
        dragged.current = false;
      }, 0);

      const { heights: now, snap: at, onSnap: setSnap, onClose: close } = latest.current;
      const height = Math.min(now.full, Math.max(0, drag.startHeight - (drag.lastY - drag.startY)));
      const last = drag.trace[drag.trace.length - 1];
      const first = last ? drag.trace.find((sample) => last.t - sample.t <= 120) : undefined;
      // Vitesse du doigt, positive vers le bas.
      const speed = last && first && last.t > first.t ? (last.y - first.y) / (last.t - first.t) : 0;

      let next: Snap;
      if (Math.abs(speed) > 0.5) {
        // Un geste vif passe au cran suivant dans son sens, même s'il est court.
        const position = ORDER.indexOf(at);
        if (speed > 0 && position === 0) {
          close();
          return;
        }
        next = ORDER[Math.min(ORDER.length - 1, Math.max(0, position + (speed < 0 ? 1 : -1)))]!;
      } else if (height < now.peek * 0.6) {
        close();
        return;
      } else {
        next = ORDER.reduce((best, candidate) => (Math.abs(now[candidate] - height) < Math.abs(now[best] - height) ? candidate : best));
      }
      // La hauteur a été posée à la main pendant le glissement : on la remet sur le cran choisi.
      element.style.height = `${now[next]}px`;
      setSnap(next);
    },
  }).current;

  /* ---- Glissement par l'en-tête ---- */

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.pointerType === "mouse" && event.button !== 0) return;
    grip.current = { pointer: event.pointerId, drag: gesture.begin(event.clientY) };
  };
  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const current = grip.current;
    if (!current || current.pointer !== event.pointerId) return;
    if (!current.drag.moved) {
      if (Math.abs(event.clientY - current.drag.startY) < 6) return;
      event.currentTarget.setPointerCapture(event.pointerId);
    }
    gesture.move(current.drag, event.clientY, event.timeStamp);
  };
  const onPointerUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    const current = grip.current;
    if (!current || current.pointer !== event.pointerId) return;
    grip.current = null;
    gesture.end(current.drag);
  };

  /*
   * ---- Glissement par le contenu ----
   * Au doigt, tirer le texte vers le bas quand il est déjà en haut réduit la feuille.
   * À mi-hauteur, le pousser vers le haut l'agrandit : on lit ensuite sur toute la hauteur.
   * Dans les autres cas, le texte défile normalement.
   */
  useEffect(() => {
    const element = scroll.current;
    if (!element) return;
    let origin: { id: number; x: number; y: number; t: number; top: number } | null = null;
    let drag: Drag | null = null;

    const onStart = (event: TouchEvent) => {
      drag = null;
      const touch = event.touches.length === 1 ? event.touches[0] : undefined;
      origin = touch ? { id: touch.identifier, x: touch.clientX, y: touch.clientY, t: event.timeStamp, top: element.scrollTop } : null;
    };
    const onMove = (event: TouchEvent) => {
      if (!origin) return;
      const touch = event.touches.length === 1 ? event.touches[0] : undefined;
      if (!touch || touch.identifier !== origin.id) {
        if (drag) gesture.end(drag);
        origin = null;
        drag = null;
        return;
      }
      if (!drag) {
        const dx = touch.clientX - origin.x;
        const dy = touch.clientY - origin.y;
        if (Math.abs(dx) < 6 && Math.abs(dy) < 6) return;
        // Un appui long sert à sélectionner un passage : la feuille ne s'en mêle pas.
        const selecting = event.timeStamp - origin.t > 350 || !(window.getSelection()?.isCollapsed ?? true);
        const down = dy > 0 && origin.top <= 0 && element.scrollTop <= 0;
        const up = dy < 0 && latest.current.snap === "half";
        if (selecting || Math.abs(dx) > Math.abs(dy) || !(down || up) || !event.cancelable) {
          origin = null;
          return;
        }
        drag = gesture.begin(origin.y);
      }
      event.preventDefault();
      gesture.move(drag, touch.clientY, event.timeStamp);
    };
    const onEnd = () => {
      if (drag) gesture.end(drag);
      origin = null;
      drag = null;
    };

    element.addEventListener("touchstart", onStart, { passive: true });
    element.addEventListener("touchmove", onMove, { passive: false });
    element.addEventListener("touchend", onEnd);
    element.addEventListener("touchcancel", onEnd);
    return () => {
      element.removeEventListener("touchstart", onStart);
      element.removeEventListener("touchmove", onMove);
      element.removeEventListener("touchend", onEnd);
      element.removeEventListener("touchcancel", onEnd);
    };
  }, [gesture]);

  const toggle = () => {
    if (dragged.current) return;
    onSnap(snap === "full" ? "half" : snap === "half" ? "full" : "half");
  };

  // En aperçu, toucher la feuille ouvre la lecture. Ses boutons gardent leur rôle.
  const onClick = (event: ReactMouseEvent<HTMLElement>) => {
    if (snap !== "peek" || dragged.current) return;
    if ((event.target as HTMLElement).closest("button, a")) return;
    onSnap("half");
  };

  return (
    <section
      ref={(element) => {
        root.current = element;
        if (ref) ref.current = element;
      }}
      className={`sheet sheet-${snap}`}
      aria-label={label}
      tabIndex={-1}
      data-h={heights[snap]}
      style={{ height: heights[snap] }}
      onClick={onClick}
    >
      <div className="sheet-grip" onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={onPointerUp}>
        <button
          type="button"
          className="sheet-handle"
          aria-label={snap === "full" ? "Réduire la lecture" : "Agrandir la lecture"}
          onClick={toggle}
        >
          <i aria-hidden="true" />
        </button>
        {head}
      </div>
      <div className="sheet-scroll" ref={scroll} onScroll={(event) => memory.set(contentKey, event.currentTarget.scrollTop)}>
        {children}
      </div>
    </section>
  );
}
