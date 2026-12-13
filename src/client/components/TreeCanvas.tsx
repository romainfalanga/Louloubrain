/**
 * L'arbre d'un sujet : le sujet, ses réflexions et tous leurs rebonds sur une même carte.
 * C'est la vue principale d'un sujet. On la déplace en la faisant glisser, on zoome à la molette
 * ou en pinçant, et on choisit un texte pour le lire dans le panneau de lecture.
 */
import { hierarchy, tree as treeLayout, type HierarchyPointNode } from "d3-hierarchy";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type FocusEvent as ReactFocusEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type RefObject,
} from "react";
import { excerpt } from "../../shared/text";
import { ancestorsOf, type TreeIndex } from "../../shared/tree";
import type { NodeDTO, TopicDTO } from "../../shared/types";
import { count, quoted, typo } from "../lib/format";
import { ROOT_ID } from "../lib/paths";
import { isStaff, useSession } from "../lib/session";
import { BranchIcon, DownloadIcon, HeartIcon, MinusIcon, PlusIcon, StarIcon, TargetIcon } from "./icons";
import { Avatar, Button, IconButton } from "./ui";

/** Dimensions des cartes et réglages de cadrage, selon la largeur de l'écran. */
interface Metrics {
  w: number;
  h: number;
  gapX: number;
  gapY: number;
  /** Marge laissée autour de l'arbre quand on le cadre. */
  margin: number;
  /** Zoom en dessous duquel on renonce à montrer d'emblée l'arbre entier. */
  floor: number;
  /** Zoom utilisé pour montrer le début d'un arbre trop grand. */
  start: number;
  /** Si ce nombre est donné, le zoom de départ est celui qui montre ce nombre de colonnes (sans dépasser `start`). */
  columns: number;
}
const WIDE: Metrics = { w: 240, h: 124, gapX: 56, gapY: 16, margin: 28, floor: 0.5, start: 0.7, columns: 0 };
/** Sur un téléphone : des cartes plus étroites et plus hautes. On voit d'emblée trois colonnes : le sujet, les réflexions, leurs rebonds. */
const NARROW: Metrics = { w: 168, h: 150, gapX: 40, gapY: 12, margin: 12, floor: 0.5, start: 0.78, columns: 3 };

const MIN_ZOOM = 0.14;
const MAX_ZOOM = 1.6;
/**
 * En dessous de ce zoom, le détail d'une carte devient illisible. Elle passe alors en vue d'ensemble :
 * le nom de l'auteur et le début du texte, écrits d'autant plus gros que l'arbre est petit,
 * pour garder la même taille à l'écran.
 */
const FAR_ZOOM = 0.8;
/** Taille à l'écran du texte d'une carte en vue d'ensemble, en pixels. */
const FAR_TEXT = 12.5;

interface Datum {
  id: string;
  node: NodeDTO | null;
  /** Nombre de rebonds cachés sous cette carte quand elle est repliée. */
  folded: number;
  children: Datum[];
}

function buildDatum(index: TreeIndex, collapsed: ReadonlySet<string>): Datum {
  const make = (node: NodeDTO): Datum => {
    const kids = index.children.get(node.id) ?? [];
    const isFolded = collapsed.has(node.id) && kids.length > 0;
    return {
      id: node.id,
      node,
      folded: isFolded ? countAll(index, node.id) : 0,
      children: isFolded ? [] : kids.map(make),
    };
  };
  return { id: ROOT_ID, node: null, folded: 0, children: (index.children.get(null) ?? []).map(make) };
}

function countAll(index: TreeIndex, id: string): number {
  let total = 0;
  for (const child of index.children.get(id) ?? []) total += 1 + countAll(index, child.id);
  return total;
}

/** Nombre de cartes qu'un grand arbre montre au premier affichage. */
const OPEN_BUDGET = 240;

/**
 * Au premier affichage, un grand arbre ne déplie que ses premiers niveaux :
 * autant de niveaux que possible sans dépasser un nombre de cartes raisonnable.
 * Les réflexions, au premier niveau, sont toujours visibles. Le reste se déplie à la demande.
 */
function initialCollapsed(index: TreeIndex): Set<string> {
  const collapsed = new Set<string>();
  if (index.byId.size <= 60) return collapsed;
  const levels: NodeDTO[][] = [];
  let level = index.children.get(null) ?? [];
  while (level.length > 0) {
    levels.push(level);
    level = level.flatMap((node) => index.children.get(node.id) ?? []);
  }
  let open = 1;
  let cards = levels[0]?.length ?? 0;
  while (open < levels.length && cards + levels[open]!.length <= OPEN_BUDGET) {
    cards += levels[open]!.length;
    open++;
  }
  // À partir du dernier niveau ouvert, tout texte qui a des rebonds est replié.
  for (let depth = open - 1; depth < levels.length; depth++) {
    for (const node of levels[depth]!) {
      if ((index.children.get(node.id)?.length ?? 0) > 0) collapsed.add(node.id);
    }
  }
  return collapsed;
}

interface View {
  x: number;
  y: number;
  k: number;
}

interface Props {
  topic: TopicDTO;
  index: TreeIndex;
  /** Texte choisi : son identifiant, ROOT_ID pour le sujet, ou null si rien n'est choisi. */
  selected: string | null;
  /** `byKeyboard` : la carte a été activée au clavier, la lecture doit donc recevoir le focus. */
  onSelect: (id: string, byKeyboard: boolean) => void;
  /** Texte à mettre en évidence un instant (celui qu'on vient de publier). */
  flashId: string | null;
  /** Écran étroit : cartes plus compactes et outils réduits. */
  compact: boolean;
  /** Panneau de lecture posé sur l'arbre : la carte choisie doit rester visible à côté ou au-dessus. */
  cover: RefObject<HTMLElement | null>;
  /** Change quand ce panneau s'ouvre, se ferme ou change de taille. */
  coverKey: string;
  /** Hauteur à laisser libre en bas quand aucun panneau n'est ouvert (bouton d'écriture). */
  reserve: number;
  /** Hauteur occupée en haut par les outils : l'arbre cadré commence dessous. */
  reserveTop: number;
  fullscreen: { active: boolean; toggle: () => void } | null;
}

export function TreeCanvas({ topic, index, selected, onSelect, flashId, compact, cover, coverKey, reserve, reserveTop, fullscreen }: Props) {
  const { user } = useSession();
  const m = compact ? NARROW : WIDE;
  const [collapsed, setCollapsed] = useState<Set<string>>(() => initialCollapsed(index));
  const viewport = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLDivElement>(null);
  const view = useRef<View>({ x: 0, y: 0, k: 1 });
  const glideTimer = useRef<number | undefined>(undefined);
  const fling = useRef(0);
  const [zoomLabel, setZoomLabel] = useState(100);
  const moved = useRef(false);
  // Cadrage choisi par le site (l'arbre entier, ou son début). Dès que la personne déplace l'arbre, on n'y touche plus.
  const auto = useRef<"whole" | "start" | null>(null);

  const layout = useMemo(() => {
    const root = hierarchy<Datum>(buildDatum(index, collapsed), (datum) => datum.children);
    const points = treeLayout<Datum>()
      .nodeSize([m.h + m.gapY, m.w + m.gapX])
      .separation((a, b) => (a.parent === b.parent ? 1 : 1.15))(root);
    const nodes = points.descendants();
    const byId = new Map<string, HierarchyPointNode<Datum>>();
    let minY = Infinity;
    let maxY = -Infinity;
    let maxX = 0;
    for (const point of nodes) {
      byId.set(point.data.id, point);
      minY = Math.min(minY, point.x);
      maxY = Math.max(maxY, point.x);
      maxX = Math.max(maxX, point.y);
    }
    return {
      nodes,
      byId,
      links: points.links(),
      // d3 place la profondeur sur y et l'étalement sur x : on les échange pour un arbre horizontal.
      top: minY - m.h / 2,
      width: maxX + m.w,
      height: maxY - minY + m.h,
    };
  }, [index, collapsed, m]);

  /** Garde toujours un morceau de l'arbre à l'écran : on ne peut pas le perdre en le faisant glisser. */
  const clamp = useCallback(
    (next: View): View => {
      const box = viewport.current?.getBoundingClientRect();
      if (!box) return next;
      const keep = 72;
      let { x, y } = next;
      const right = x + layout.width * next.k;
      const top = y + layout.top * next.k;
      const bottom = top + layout.height * next.k;
      if (right < keep) x += keep - right;
      if (x > box.width - keep) x = box.width - keep;
      if (bottom < keep) y += keep - bottom;
      if (top > box.height - keep) y -= top - (box.height - keep);
      return { x, y, k: next.k };
    },
    [layout],
  );

  /** Déplace la carte. Avec `glide`, le mouvement est animé : réservé aux déplacements que la personne n'a pas faits elle-même. */
  const applyView = useCallback(
    (next: View, glide = false) => {
      const scaled = next.k !== view.current.k;
      view.current = next;
      const element = canvas.current;
      if (element) {
        window.clearTimeout(glideTimer.current);
        if (glide) {
          cancelAnimationFrame(fling.current);
          fling.current = 0;
          glideTimer.current = window.setTimeout(() => element.classList.remove("tree-gliding"), 320);
        }
        element.classList.toggle("tree-gliding", glide);
        const far = next.k < FAR_ZOOM;
        if (far !== element.classList.contains("tree-far") || (far && scaled) || !element.style.transform) {
          element.classList.toggle("tree-far", far);
          // En vue d'ensemble, le texte des cartes garde la même taille à l'écran, quel que soit le zoom.
          const font = Math.min(52, FAR_TEXT / next.k);
          // Place réelle dans la carte : sa hauteur, moins la bordure et la marge intérieure, qui grandissent avec le texte.
          const lines = Math.max(1, Math.floor((m.h - 2 * (font / 3 + font / 7)) / (font * 1.2)));
          element.style.setProperty("--far-font", `${font.toFixed(1)}px`);
          element.style.setProperty("--far-lines", String(lines));
          // Le pseudo occupe la dernière ligne, sous le début du texte.
          element.style.setProperty("--far-text-lines", String(lines < 4 ? lines : lines - 1));
          // Quand il ne reste que deux ou trois lignes, elles vont au texte : le nom de l'auteur se retire.
          element.classList.toggle("tree-tight", far && lines < 4);
        }
        element.style.transform = `translate(${next.x}px, ${next.y}px) scale(${next.k})`;
      }
      setZoomLabel(Math.round(next.k * 100));
    },
    [m],
  );
  useEffect(
    () => () => {
      window.clearTimeout(glideTimer.current);
      cancelAnimationFrame(fling.current);
    },
    [],
  );

  /** Partie du cadre que le panneau de lecture ne recouvre pas : à sa gauche sur un grand écran, au-dessus sur un téléphone. */
  const freeArea = useCallback(() => {
    const frame = viewport.current?.getBoundingClientRect();
    if (!frame) return null;
    let right = frame.width;
    let bottom = frame.height;
    const panel = cover.current;
    if (panel) {
      // La feuille du téléphone annonce sa hauteur d'arrivée : pendant son animation, sa taille réelle n'est pas encore la bonne.
      const planned = Number(panel.dataset.h);
      const box = panel.getBoundingClientRect();
      if (planned > 0) bottom = frame.height - planned;
      else if (box.width > frame.width * 0.7) bottom = box.top - frame.top;
      else right = box.left - frame.left;
    } else {
      bottom -= reserve;
    }
    return { right: Math.max(0, right), bottom: Math.max(0, bottom) };
  }, [cover, reserve]);

  /**
   * Cadre l'arbre entier. Au premier affichage, s'il est trop grand pour rester lisible, on montre plutôt
   * son début, le sujet au milieu. Avec `whole` (le bouton « Voir tout l'arbre »), on le montre toujours en entier.
   */
  const fit = useCallback(
    (glide = false, whole = false, soft = false) => {
      const free = freeArea();
      if (!free) return;
      const width = free.right - m.margin * 2;
      const height = free.bottom - reserveTop - m.margin * 2;
      if (width <= 40 || height <= 40) return;
      const top = reserveTop + m.margin;
      const scale = Math.max(MIN_ZOOM, Math.min(width / layout.width, height / layout.height, 1));
      // Recadrage discret (la lecture vient de s'ouvrir) : si l'arbre entier devait trop rapetisser
      // pour tenir dans la place qui reste, on le laisse comme il est.
      if (soft && whole && scale < view.current.k * 0.75) return;
      if (whole || scale >= m.floor) {
        auto.current = "whole";
        applyView({ k: scale, x: m.margin + (width - layout.width * scale) / 2, y: top + height / 2 - (layout.top + layout.height / 2) * scale }, glide);
      } else {
        auto.current = "start";
        const k = m.columns ? Math.min(m.start, Math.max(m.floor, width / (m.columns * m.w + (m.columns - 1) * m.gapX))) : m.start;
        // Le sujet est à la hauteur 0 de l'arbre : c'est lui qu'on garde au milieu.
        applyView({ k, x: m.margin, y: top + height / 2 }, glide);
      }
    },
    [layout, m, freeArea, reserveTop, applyView],
  );

  /** Amène une carte dans la partie libre de l'arbre, si elle n'y est pas déjà. */
  const reveal = useCallback(
    (id: string, glide = true) => {
      const free = freeArea();
      const point = layout.byId.get(id);
      if (!free || !point) return;
      const { x, y, k } = view.current;
      const width = m.w * k;
      const height = m.h * k;
      // Le panneau recouvre presque tout (lecture en plein écran sur téléphone) : il n'y a rien à cadrer.
      const room = free.bottom - reserveTop;
      if (free.right < width * 0.8 || room < height * 0.8) return;
      const margin = Math.max(0, Math.min(14, (room - height) / 2, (free.right - width) / 2));
      // La bande du haut, où sont les outils sur un téléphone, reste dégagée.
      const ceiling = reserveTop + margin;
      const left = x + point.y * k;
      const top = y + (point.x - m.h / 2) * k;
      let dx = 0;
      let dy = 0;
      if (left + width > free.right - margin) dx = free.right - margin - (left + width);
      if (left + dx < margin) dx = margin - left;
      if (top + height > free.bottom - margin) dy = free.bottom - margin - (top + height);
      if (top + dy < ceiling) dy = ceiling - top;
      if (dx !== 0 || dy !== 0) applyView({ k, x: x + dx, y: y + dy }, glide);
    },
    [layout, m, freeArea, reserveTop, applyView],
  );

  /**
   * Le navigateur fait parfois défiler le cadre lui-même, par exemple quand le clavier donne le focus
   * à une carte hors champ : on en fait un déplacement de l'arbre.
   */
  const absorbScroll = useCallback(() => {
    const element = viewport.current;
    if (!element || (element.scrollLeft === 0 && element.scrollTop === 0)) return;
    auto.current = null;
    const current = view.current;
    applyView({ ...current, x: current.x - element.scrollLeft, y: current.y - element.scrollTop });
    element.scrollLeft = 0;
    element.scrollTop = 0;
  }, [applyView]);

  // Cadrage au premier affichage, et quand l'écran change de catégorie (les cartes changent alors de taille).
  // Ensuite on laisse la carte là où la personne l'a mise.
  const fitted = useRef<Metrics | null>(null);
  useLayoutEffect(() => {
    if (fitted.current === m) return;
    fitted.current = m;
    fit();
  }, [fit, m]);

  // Le texte choisi (ou celui qu'on vient de publier) peut être dans une branche repliée : on la déplie.
  const targetId = flashId ?? (selected !== ROOT_ID ? selected : null);
  useEffect(() => {
    if (!targetId || !index.byId.has(targetId)) return;
    const chain = ancestorsOf(index, targetId).map((ancestor) => ancestor.id);
    if (chain.some((id) => collapsed.has(id))) {
      setCollapsed((current) => new Set([...current].filter((id) => !chain.includes(id))));
    }
  }, [targetId, index, collapsed]);

  // Quand le panneau de lecture s'ouvre, se ferme ou change de taille, et quand on choisit un texte :
  // tant que la personne n'a pas déplacé l'arbre, on le recadre dans la place qui reste,
  // puis on amène la carte choisie à côté du panneau si elle n'y est pas déjà.
  // Les autres changements de l'arbre (un texte qui arrive en direct) ne déplacent rien.
  const frameNow = useRef({ fit, reveal });
  frameNow.current = { fit, reveal };
  const shown = targetId !== null && layout.byId.has(targetId);
  const rootSelected = selected === ROOT_ID;
  const firstFrame = useRef(true);
  useEffect(() => {
    const glide = !firstFrame.current;
    firstFrame.current = false;
    if (auto.current) frameNow.current.fit(glide, auto.current === "whole", true);
    if (targetId && shown) frameNow.current.reveal(targetId, glide);
    else if (rootSelected) frameNow.current.reveal(ROOT_ID, glide);
  }, [targetId, shown, rootSelected, coverKey]);

  const zoomAt = useCallback(
    (factor: number, clientX?: number, clientY?: number) => {
      const box = viewport.current?.getBoundingClientRect();
      if (!box) return;
      auto.current = null;
      const current = view.current;
      const k = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, current.k * factor));
      const px = (clientX ?? box.left + box.width / 2) - box.left;
      const py = (clientY ?? box.top + box.height / 2) - box.top;
      // Le point sous le curseur reste sous le curseur.
      applyView(
        clamp({
          k,
          x: px - ((px - current.x) / current.k) * k,
          y: py - ((py - current.y) / current.k) * k,
        }),
      );
    },
    [applyView, clamp],
  );

  // Molette et gestes : écouteurs posés à la main pour pouvoir empêcher le défilement de la page.
  useEffect(() => {
    const element = viewport.current;
    if (!element) return;
    const pointers = new Map<number, { x: number; y: number }>();
    const trace: { t: number; x: number; y: number }[] = [];
    let pinch = 0;
    const calm = typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    // Pendant un déplacement, le navigateur traite l'arbre comme une image : c'est plus fluide.
    // Au repos, il le redessine net, à la bonne échelle.
    const moving = (on: boolean) => canvas.current?.classList.toggle("tree-moving", on);
    const stopFling = () => {
      cancelAnimationFrame(fling.current);
      fling.current = 0;
    };
    /** Après un glissement lancé au doigt, la carte continue sur son élan puis ralentit. */
    const startFling = (vx: number, vy: number) => {
      let previous = performance.now();
      const tick = (now: number) => {
        const dt = Math.min(now - previous, 40);
        previous = now;
        const current = view.current;
        const next = clamp({ ...current, x: current.x + vx * dt, y: current.y + vy * dt });
        // Arrivé au bord, l'élan s'arrête dans cette direction.
        if (next.x !== current.x + vx * dt) vx = 0;
        if (next.y !== current.y + vy * dt) vy = 0;
        applyView(next);
        const decay = Math.exp(-dt / 300);
        vx *= decay;
        vy *= decay;
        fling.current = Math.hypot(vx, vy) > 0.03 ? requestAnimationFrame(tick) : 0;
        if (!fling.current) moving(false);
      };
      fling.current = requestAnimationFrame(tick);
    };

    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      stopFling();
      const unit = event.deltaMode === 1 ? 0.05 : event.deltaMode ? 1 : 0.002;
      zoomAt(Math.pow(2, -event.deltaY * unit * (event.ctrlKey ? 10 : 1)), event.clientX, event.clientY);
    };
    const onDown = (event: PointerEvent) => {
      if (event.pointerType === "mouse" && event.button !== 0) return;
      stopFling();
      pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
      if (pointers.size === 1) {
        moved.current = false;
        trace.length = 0;
      }
      if (pointers.size === 2) {
        const [a, b] = [...pointers.values()];
        pinch = Math.hypot(a!.x - b!.x, a!.y - b!.y);
      }
    };
    const onMove = (event: PointerEvent) => {
      const previous = pointers.get(event.pointerId);
      if (!previous) return;
      const dx = event.clientX - previous.x;
      const dy = event.clientY - previous.y;
      if (pointers.size === 1) {
        if (!moved.current && Math.hypot(dx, dy) < 5) return;
        if (!moved.current) {
          moved.current = true;
          auto.current = null;
          element.setPointerCapture(event.pointerId);
          element.classList.add("tree-dragging");
          moving(true);
        }
        pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
        trace.push({ t: event.timeStamp, x: event.clientX, y: event.clientY });
        if (trace.length > 8) trace.shift();
        const current = view.current;
        applyView(clamp({ ...current, x: current.x + dx, y: current.y + dy }));
      } else if (pointers.size === 2) {
        pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
        const [a, b] = [...pointers.values()];
        const distance = Math.hypot(a!.x - b!.x, a!.y - b!.y);
        if (pinch > 0 && distance > 0) {
          moved.current = true;
          moving(true);
          zoomAt(distance / pinch, (a!.x + b!.x) / 2, (a!.y + b!.y) / 2);
        }
        pinch = distance;
        trace.length = 0;
      }
    };
    const onUp = (event: PointerEvent) => {
      const wasPanning = pointers.size === 1 && pointers.has(event.pointerId) && moved.current;
      pointers.delete(event.pointerId);
      if (pointers.size < 2) pinch = 0;
      if (pointers.size === 0) {
        element.classList.remove("tree-dragging");
        // L'élan ne concerne que le doigt et le stylet : à la souris, la carte s'arrête où on la lâche.
        if (wasPanning && !calm && event.type === "pointerup" && event.pointerType !== "mouse") {
          const last = trace[trace.length - 1];
          const first = last ? trace.find((sample) => last.t - sample.t <= 100) : undefined;
          if (last && first && last.t > first.t && event.timeStamp - last.t < 80) {
            const vx = (last.x - first.x) / (last.t - first.t);
            const vy = (last.y - first.y) / (last.t - first.t);
            if (Math.hypot(vx, vy) > 0.2) startFling(vx, vy);
          }
        }
        if (!fling.current) moving(false);
        // Le clic qui suit un glissement est ignoré, puis on repart de zéro (sinon le clavier resterait bloqué).
        window.setTimeout(() => {
          moved.current = false;
        }, 0);
      }
    };

    element.addEventListener("wheel", onWheel, { passive: false });
    element.addEventListener("scroll", absorbScroll);
    element.addEventListener("pointerdown", onDown);
    element.addEventListener("pointermove", onMove);
    element.addEventListener("pointerup", onUp);
    element.addEventListener("pointercancel", onUp);
    return () => {
      stopFling();
      moving(false);
      element.removeEventListener("wheel", onWheel);
      element.removeEventListener("scroll", absorbScroll);
      element.removeEventListener("pointerdown", onDown);
      element.removeEventListener("pointermove", onMove);
      element.removeEventListener("pointerup", onUp);
      element.removeEventListener("pointercancel", onUp);
    };
  }, [applyView, absorbScroll, zoomAt, clamp]);

  const toggleFold = (id: string) => {
    setCollapsed((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  /** Au clavier, les flèches passent d'une carte à ses voisines : parent, premier rebond, texte du dessus ou du dessous. */
  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key)) return;
    const origin = (event.target as HTMLElement).closest<HTMLElement>("[data-node]")?.dataset.node;
    const point = origin ? layout.byId.get(origin) : undefined;
    if (!point) return;
    event.preventDefault();
    let target: HierarchyPointNode<Datum> | null | undefined = null;
    if (event.key === "ArrowLeft") target = point.parent;
    else if (event.key === "ArrowRight") {
      target = point.children?.[0];
      if (!target && point.data.folded > 0) toggleFold(point.data.id);
    } else {
      const row = layout.nodes.filter((other) => other.depth === point.depth).sort((a, b) => a.x - b.x);
      target = row[row.indexOf(point) + (event.key === "ArrowUp" ? -1 : 1)];
    }
    if (!target) return;
    viewport.current?.querySelector<HTMLElement>(`[data-node="${CSS.escape(target.data.id)}"] .tree-card-main`)?.focus();
  };

  /** Une carte qui reçoit le focus au clavier vient se placer dans la partie visible de l'arbre. */
  const onFocus = (event: ReactFocusEvent<HTMLDivElement>) => {
    const id = event.target.closest<HTMLElement>("[data-node]")?.dataset.node;
    // Au clavier seulement : après un clic, l'arbre ne doit pas bouger sous le pointeur.
    if (!id || !event.target.matches(":focus-visible")) return;
    absorbScroll();
    reveal(id);
  };

  // Le chemin qui mène au texte choisi est mis en couleur.
  const trail = useMemo(() => {
    const ids = new Set<string>();
    if (selected && selected !== ROOT_ID && index.byId.has(selected)) {
      ids.add(selected);
      for (const ancestor of ancestorsOf(index, selected)) ids.add(ancestor.id);
    }
    return ids;
  }, [selected, index]);

  const total = index.byId.size;

  return (
    <>
      <div className="tree-viewport" ref={viewport} onKeyDown={onKeyDown} onFocus={onFocus}>
        <div className={`tree-canvas ${compact ? "tree-compact" : ""}`} ref={canvas}>
          <svg
            className="tree-links"
            width={layout.width}
            height={layout.height}
            style={{ top: layout.top }}
            viewBox={`0 ${layout.top} ${layout.width} ${layout.height}`}
            aria-hidden="true"
          >
            {layout.links.map((link) => {
              const x1 = link.source.y + m.w;
              const y1 = link.source.x;
              const x2 = link.target.y;
              const y2 = link.target.x;
              const mid = (x1 + x2) / 2;
              const lit = trail.has(link.target.data.id);
              return (
                <path
                  key={link.target.data.id}
                  className={lit ? "tree-link tree-link-lit" : "tree-link"}
                  d={`M${x1} ${y1}C${mid} ${y1} ${mid} ${y2} ${x2} ${y2}`}
                />
              );
            })}
          </svg>
          {layout.nodes.map((point) => (
            <TreeCard
              key={point.data.id}
              point={point}
              metrics={m}
              topic={topic}
              selected={selected === point.data.id}
              lit={trail.has(point.data.id)}
              flashing={flashId === point.data.id}
              descendants={point.data.node ? (index.descendants.get(point.data.id) ?? 0) : 0}
              canFold={(index.children.get(point.data.id)?.length ?? 0) > 0}
              folded={collapsed.has(point.data.id)}
              onSelect={(event) => {
                if (moved.current) return; // c'était un glissement, pas un clic
                onSelect(point.data.id, event.detail === 0);
              }}
              onFold={() => {
                if (!moved.current) toggleFold(point.data.id);
              }}
            />
          ))}
        </div>
      </div>

      <div className="tree-tools" role="group" aria-label="Affichage de l'arbre">
        <IconButton label="Zoom arrière" onClick={() => zoomAt(1 / 1.3)}>
          <MinusIcon />
        </IconButton>
        <span className="tree-zoom" aria-live="off">
          {zoomLabel} %
        </span>
        <IconButton label="Zoom avant" onClick={() => zoomAt(1.3)}>
          <PlusIcon />
        </IconButton>
        <IconButton label="Voir tout l'arbre" onClick={() => fit(true, true)}>
          <TargetIcon />
        </IconButton>
        {total > 0 && collapsed.size > 0 && (
          <Button small variant="soft" onClick={() => setCollapsed(new Set())}>
            Tout déplier
          </Button>
        )}
        {fullscreen && !compact && (
          <Button small variant="soft" onClick={fullscreen.toggle}>
            {fullscreen.active ? "Quitter le plein écran" : "Plein écran"}
          </Button>
        )}
        {isStaff(user) && !compact && (
          <Button small variant="soft" icon={<DownloadIcon size={17} />} onClick={() => downloadOutline(topic, index)}>
            Exporter
          </Button>
        )}
      </div>
    </>
  );
}

function TreeCard({
  point,
  metrics,
  topic,
  selected,
  lit,
  flashing,
  descendants,
  canFold,
  folded,
  onSelect,
  onFold,
}: {
  point: HierarchyPointNode<Datum>;
  metrics: Metrics;
  topic: TopicDTO;
  selected: boolean;
  lit: boolean;
  flashing: boolean;
  descendants: number;
  canFold: boolean;
  folded: boolean;
  onSelect: (event: ReactMouseEvent) => void;
  onFold: () => void;
}) {
  const node = point.data.node;
  const style = { left: point.y, top: point.x - metrics.h / 2, width: metrics.w, height: metrics.h };

  if (!node) {
    return (
      <div className={`tree-card tree-card-root ${selected ? "tree-card-selected" : ""}`} style={style} data-node={ROOT_ID}>
        <button type="button" className="tree-card-main" aria-pressed={selected} onClick={onSelect}>
          <span className="tree-card-kicker">Sujet</span>
          <span className="tree-card-title">{typo(topic.title)}</span>
        </button>
      </div>
    );
  }

  const removed = node.status === "deleted";
  const offline = node.status === "pending" || node.status === "hidden";
  const quote = node.anchor ? quoted(excerpt(node.anchor.quote, 90)) : null;
  const body = removed ? "Texte supprimé" : excerpt(node.body, 130);
  return (
    <div
      className={[
        "tree-card",
        selected ? "tree-card-selected" : "",
        lit ? "tree-card-lit" : "",
        removed ? "tree-card-removed" : "",
        offline ? "tree-card-offline" : "",
        quote ? "tree-card-quoted" : "",
        flashing ? "tree-card-flash" : "",
      ].join(" ")}
      style={style}
      data-node={node.id}
    >
      <button type="button" className="tree-card-main" aria-pressed={selected} onClick={onSelect}>
        <span className="tree-card-head">
          <Avatar pseudo={node.author?.pseudo ?? null} size={22} />
          <span className="tree-card-name">{node.author?.pseudo ?? (removed ? "Texte supprimé" : "Compte supprimé")}</span>
          {node.featured && <StarIcon size={14} filled className="tree-card-star" />}
        </span>
        {/* Le passage sur lequel porte ce rebond : on voit d'un coup d'œil à quoi il répond. */}
        {quote && <span className="tree-card-quote">{quote}</span>}
        <span className="tree-card-text">{body}</span>
        <span className="tree-card-foot">
          <span>
            <HeartIcon size={13} /> {node.hearts}
          </span>
          <span>
            <BranchIcon size={13} /> {descendants}
          </span>
          {node.status === "pending" && <span>en attente</span>}
          {node.status === "hidden" && <span>masqué</span>}
        </span>
        {/* Vue d'ensemble : quand l'arbre est trop petit pour être lu, chaque carte se résume à quelques mots en gros. */}
        <span className="tree-card-far" aria-hidden="true">
          <span className="tree-card-far-text">{body}</span>
          {!removed && node.author && <b>{node.author.pseudo}</b>}
        </span>
      </button>
      {canFold && (
        <button
          type="button"
          className="tree-fold"
          aria-expanded={!folded}
          aria-label={folded ? `Déplier les ${point.data.folded} rebonds` : "Replier cette branche"}
          title={folded ? "Déplier cette branche" : "Replier cette branche"}
          onClick={onFold}
        >
          {folded ? `+${point.data.folded}` : "−"}
        </button>
      )}
    </div>
  );
}

/* ---- Export en texte ---- */

function outline(topic: TopicDTO, index: TreeIndex): string {
  const lines: string[] = [`# ${topic.title}`, ""];
  if (topic.intro) lines.push(topic.intro, "");
  const write = (node: NodeDTO, depth: number) => {
    if (node.status === "pending" || node.status === "hidden") return;
    const indent = "  ".repeat(depth);
    const who = node.status === "deleted" ? "Texte supprimé" : (node.author?.pseudo ?? "Compte supprimé");
    const about = node.anchor ? ` (sur « ${excerpt(node.anchor.quote, 120)} »)` : "";
    const hearts = node.hearts > 0 ? ` · ${count(node.hearts, "soutien")}` : "";
    const body = node.status === "deleted" ? "" : node.body.replace(/\n/g, `\n${indent}  `);
    lines.push(`${indent}- **${who}**${about}${hearts}${body ? ` : ${body}` : ""}`);
    for (const child of index.children.get(node.id) ?? []) write(child, depth + 1);
  };
  for (const root of index.children.get(null) ?? []) {
    write(root, 0);
    lines.push("");
  }
  return lines.join("\n");
}

function downloadOutline(topic: TopicDTO, index: TreeIndex): void {
  const blob = new Blob([outline(topic, index)], { type: "text/markdown;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `${topic.slug}.md`;
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
