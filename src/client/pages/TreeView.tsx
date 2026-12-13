/**
 * Vue en arbre d'un sujet : toutes les réflexions et tous les rebonds sur une même carte.
 * On la déplace en la faisant glisser, on zoome à la molette ou en pinçant.
 */
import { hierarchy, tree as treeLayout, type HierarchyPointNode } from "d3-hierarchy";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { excerpt } from "../../shared/text";
import { ancestorsOf, type TreeIndex } from "../../shared/tree";
import type { NodeDTO, TopicDTO } from "../../shared/types";
import {
  ArrowLeftIcon,
  ArrowRightIcon,
  BranchIcon,
  CloseIcon,
  DownloadIcon,
  HeartIcon,
  MinusIcon,
  PenIcon,
  PlusIcon,
  QuoteIcon,
  StarIcon,
  TargetIcon,
} from "../components/icons";
import { HeartButton, NodeChips, NodeMeta, nodeHref } from "../components/NodeCard";
import { useTopicUI } from "../components/topic-ui";
import { Avatar, Button, IconButton, LinkButton } from "../components/ui";
import { count, longDate, quoted, typo } from "../lib/format";
import { Link, useLocation } from "../lib/router";
import { isStaff, useSession } from "../lib/session";
import { TopicBanners } from "./Topic";

const CARD_W = 232;
const CARD_H = 96;
const GAP_X = 64;
const GAP_Y = 18;
const MIN_ZOOM = 0.25;
const MAX_ZOOM = 1.6;
const ROOT_ID = "__sujet__";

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

export default function TreeView() {
  const ui = useTopicUI();
  const { store } = ui;
  const { user } = useSession();
  const topic = store.topic!;
  const index = store.tree();
  const [collapsed, setCollapsed] = useState<Set<string>>(() => initialCollapsed(index));
  const [selected, setSelected] = useState<string | null>(null);
  const viewport = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLElement>(null);
  const view = useRef<View>({ x: 0, y: 0, k: 1 });
  const glideTimer = useRef<number | undefined>(undefined);
  const [zoomLabel, setZoomLabel] = useState(100);
  const moved = useRef(false);

  const layout = useMemo(() => {
    const root = hierarchy<Datum>(buildDatum(index, collapsed), (datum) => datum.children);
    const points = treeLayout<Datum>()
      .nodeSize([CARD_H + GAP_Y, CARD_W + GAP_X])
      .separation((a, b) => (a.parent === b.parent ? 1 : 1.2))(root);
    const nodes = points.descendants();
    let minY = Infinity;
    let maxY = -Infinity;
    let maxX = 0;
    for (const point of nodes) {
      minY = Math.min(minY, point.x);
      maxY = Math.max(maxY, point.x);
      maxX = Math.max(maxX, point.y);
    }
    return {
      nodes,
      links: points.links(),
      // d3 place la profondeur sur y et l'étalement sur x : on les échange pour un arbre horizontal.
      top: minY - CARD_H / 2,
      width: maxX + CARD_W,
      height: maxY - minY + CARD_H,
    };
  }, [index, collapsed]);

  /** Déplace la carte. Avec `glide`, le mouvement est animé : réservé aux déplacements que la personne n'a pas faits elle-même. */
  const applyView = useCallback((next: View, glide = false) => {
    view.current = next;
    const element = canvas.current;
    if (element) {
      window.clearTimeout(glideTimer.current);
      element.classList.toggle("tree-gliding", glide);
      if (glide) glideTimer.current = window.setTimeout(() => element.classList.remove("tree-gliding"), 320);
      element.style.transform = `translate(${next.x}px, ${next.y}px) scale(${next.k})`;
    }
    setZoomLabel(Math.round(next.k * 100));
  }, []);
  useEffect(() => () => window.clearTimeout(glideTimer.current), []);

  const fit = useCallback(() => {
    const box = viewport.current?.getBoundingClientRect();
    if (!box) return;
    const margin = 28;
    const scale = Math.min((box.width - margin * 2) / layout.width, (box.height - margin * 2) / layout.height, 1);
    // En dessous d'une certaine taille, les textes deviennent illisibles : on préfère montrer le début de l'arbre.
    const k = Math.max(scale, 0.55);
    const fitsWidth = layout.width * k <= box.width - margin * 2;
    const fitsHeight = layout.height * k <= box.height - margin * 2;
    applyView({
      k,
      x: fitsWidth ? (box.width - layout.width * k) / 2 : margin,
      // Le sujet est à la hauteur 0 : quand tout ne tient pas, c'est lui qu'on garde au milieu.
      y: fitsHeight ? box.height / 2 - (layout.top + layout.height / 2) * k : box.height / 2,
    });
  }, [layout, applyView]);

  const centerOn = useCallback(
    (id: string) => {
      const box = viewport.current?.getBoundingClientRect();
      const point = layout.nodes.find((candidate) => candidate.data.id === id);
      if (!box || !point) return false;
      const k = view.current.k;
      applyView({ k, x: box.width / 2 - (point.y + CARD_W / 2) * k, y: box.height / 2 - point.x * k });
      return true;
    },
    [layout, applyView],
  );

  /** Amène une carte dans la partie de l'arbre que le panneau ne recouvre pas, si elle n'y est pas déjà. */
  const reveal = useCallback(
    (id: string) => {
      const frame = viewport.current?.getBoundingClientRect();
      const point = layout.nodes.find((candidate) => candidate.data.id === id);
      if (!frame || !point) return;
      // La place libre est à gauche du panneau sur un grand écran, au-dessus de lui sur un téléphone.
      let right = frame.width;
      let bottom = frame.height;
      const cover = panel.current?.getBoundingClientRect();
      if (cover) {
        if (cover.width > frame.width * 0.7) bottom = cover.top - frame.top;
        else right = cover.left - frame.left;
      }
      const margin = 14;
      const { x, y, k } = view.current;
      const left = x + point.y * k;
      const top = y + (point.x - CARD_H / 2) * k;
      let dx = 0;
      let dy = 0;
      if (left + CARD_W * k > right - margin) dx = right - margin - (left + CARD_W * k);
      if (left + dx < margin) dx = margin - left;
      if (top + CARD_H * k > bottom - margin) dy = bottom - margin - (top + CARD_H * k);
      if (top + dy < margin) dy = margin - top;
      if (dx !== 0 || dy !== 0) applyView({ k, x: x + dx, y: y + dy }, true);
    },
    [layout, applyView],
  );

  // Quand un texte est choisi, le panneau s'ouvre : la carte choisie doit rester visible à côté.
  // Seul le choix déclenche ce déplacement, pas les changements de l'arbre qui suivent.
  const revealNow = useRef(reveal);
  revealNow.current = reveal;
  useEffect(() => {
    if (selected) revealNow.current(selected);
  }, [selected]);

  // Cadrage au premier affichage seulement : ensuite on laisse la carte là où la personne l'a mise.
  const fitted = useRef(false);
  useLayoutEffect(() => {
    if (fitted.current) return;
    fitted.current = true;
    fit();
  }, [fit]);

  const zoomAt = useCallback(
    (factor: number, clientX?: number, clientY?: number) => {
      const box = viewport.current?.getBoundingClientRect();
      if (!box) return;
      const current = view.current;
      const k = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, current.k * factor));
      const px = (clientX ?? box.left + box.width / 2) - box.left;
      const py = (clientY ?? box.top + box.height / 2) - box.top;
      // Le point sous le curseur reste sous le curseur.
      applyView({
        k,
        x: px - ((px - current.x) / current.k) * k,
        y: py - ((py - current.y) / current.k) * k,
      });
    },
    [applyView],
  );

  // Molette et gestes : écouteurs posés à la main pour pouvoir empêcher le défilement de la page.
  useEffect(() => {
    const element = viewport.current;
    if (!element) return;
    const pointers = new Map<number, { x: number; y: number }>();
    let pinch = 0;

    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const unit = event.deltaMode === 1 ? 0.05 : event.deltaMode ? 1 : 0.002;
      zoomAt(Math.pow(2, -event.deltaY * unit * (event.ctrlKey ? 10 : 1)), event.clientX, event.clientY);
    };
    // Quand le clavier donne le focus à une carte hors champ, le navigateur fait défiler le cadre :
    // on transforme ce défilement en déplacement de la carte.
    const onScroll = () => {
      if (element.scrollLeft === 0 && element.scrollTop === 0) return;
      const current = view.current;
      applyView({ ...current, x: current.x - element.scrollLeft, y: current.y - element.scrollTop });
      element.scrollLeft = 0;
      element.scrollTop = 0;
    };
    const onDown = (event: PointerEvent) => {
      if (event.pointerType === "mouse" && event.button !== 0) return;
      pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
      if (pointers.size === 1) moved.current = false;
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
          element.setPointerCapture(event.pointerId);
          element.classList.add("tree-dragging");
        }
        pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
        const current = view.current;
        applyView({ ...current, x: current.x + dx, y: current.y + dy });
      } else if (pointers.size === 2) {
        pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
        const [a, b] = [...pointers.values()];
        const distance = Math.hypot(a!.x - b!.x, a!.y - b!.y);
        if (pinch > 0 && distance > 0) {
          moved.current = true;
          zoomAt(distance / pinch, (a!.x + b!.x) / 2, (a!.y + b!.y) / 2);
        }
        pinch = distance;
      }
    };
    const onUp = (event: PointerEvent) => {
      pointers.delete(event.pointerId);
      if (pointers.size < 2) pinch = 0;
      if (pointers.size === 0) {
        element.classList.remove("tree-dragging");
        // Le clic qui suit un glissement est ignoré, puis on repart de zéro (sinon le clavier resterait bloqué).
        window.setTimeout(() => {
          moved.current = false;
        }, 0);
      }
    };

    element.addEventListener("wheel", onWheel, { passive: false });
    element.addEventListener("scroll", onScroll);
    element.addEventListener("pointerdown", onDown);
    element.addEventListener("pointermove", onMove);
    element.addEventListener("pointerup", onUp);
    element.addEventListener("pointercancel", onUp);
    return () => {
      element.removeEventListener("wheel", onWheel);
      element.removeEventListener("scroll", onScroll);
      element.removeEventListener("pointerdown", onDown);
      element.removeEventListener("pointermove", onMove);
      element.removeEventListener("pointerup", onUp);
      element.removeEventListener("pointercancel", onUp);
    };
  }, [applyView, zoomAt]);

  const toggleFold = (id: string) => {
    setCollapsed((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const [fullscreen, setFullscreen] = useState(false);
  const shell = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const onChange = () => setFullscreen(document.fullscreenElement === shell.current);
    document.addEventListener("fullscreenchange", onChange);
    return () => document.removeEventListener("fullscreenchange", onChange);
  }, []);
  const canFullscreen = document.fullscreenEnabled === true;
  const toggleFullscreen = () => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void shell.current?.requestFullscreen().catch(() => undefined);
  };

  // Le texte qu'on vient de publier, ou celui d'où l'on arrive (adresse en ?c=...), est déplié,
  // sélectionné et amené au centre.
  const fromAddress = useLocation().query.get("c");
  const targetId = ui.flashId ?? fromAddress;
  const centered = useRef<string | null>(null);
  useEffect(() => {
    if (!targetId || centered.current === targetId || !index.byId.has(targetId)) return;
    const chain = ancestorsOf(index, targetId).map((ancestor) => ancestor.id);
    if (chain.some((id) => collapsed.has(id))) {
      setCollapsed((current) => new Set([...current].filter((id) => !chain.includes(id))));
      return; // l'arbre va être redessiné : on centrera au passage suivant
    }
    if (centerOn(targetId)) {
      centered.current = targetId;
      setSelected(targetId);
    }
  }, [targetId, index, collapsed, centerOn]);

  // Le chemin qui mène au texte choisi est mis en couleur.
  const trail = useMemo(() => {
    const ids = new Set<string>();
    if (selected && selected !== ROOT_ID && index.byId.has(selected)) {
      ids.add(selected);
      for (const ancestor of ancestorsOf(index, selected)) ids.add(ancestor.id);
    }
    return ids;
  }, [selected, index]);

  const selectedNode = selected && selected !== ROOT_ID ? (index.byId.get(selected) ?? null) : null;
  const total = index.byId.size;

  return (
    <div className="page tree-page">
      <TopicBanners />
      <h1 className="sr-only">Arbre du sujet {quoted(typo(topic.title))}</h1>
      <div className="tree-top">
        <Link href={`/sujet/${store.slug}`} className="trail-topic">
          <ArrowLeftIcon size={18} />
          <span>{typo(topic.title)}</span>
        </Link>
        <p className="tree-summary">
          {count(store.stats().reflections, "réflexion")} · {count(store.stats().replies, "rebond")}
        </p>
      </div>

      <div className={`tree-shell ${fullscreen ? "tree-shell-full" : ""}`} ref={shell}>
        <div className="tree-viewport" ref={viewport}>
          <div className="tree-canvas" ref={canvas}>
            <svg
              className="tree-links"
              width={layout.width}
              height={layout.height}
              style={{ top: layout.top }}
              viewBox={`0 ${layout.top} ${layout.width} ${layout.height}`}
              aria-hidden="true"
            >
              {layout.links.map((link) => {
                const x1 = link.source.y + CARD_W;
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
                topic={topic}
                selected={selected === point.data.id}
                lit={trail.has(point.data.id)}
                flashing={ui.flashId === point.data.id}
                descendants={point.data.node ? (index.descendants.get(point.data.id) ?? 0) : 0}
                canFold={(index.children.get(point.data.id)?.length ?? 0) > 0}
                folded={collapsed.has(point.data.id)}
                onSelect={() => {
                  if (moved.current) return; // c'était un glissement, pas un clic
                  setSelected(point.data.id);
                }}
                onFold={() => {
                  if (!moved.current) toggleFold(point.data.id);
                }}
              />
            ))}
          </div>
        </div>

        <div className="tree-tools" role="group" aria-label="Affichage de l'arbre">
          <IconButton label="Zoom arrière" onClick={() => zoomAt(1 / 1.25)}>
            <MinusIcon />
          </IconButton>
          <span className="tree-zoom" aria-live="off">
            {zoomLabel} %
          </span>
          <IconButton label="Zoom avant" onClick={() => zoomAt(1.25)}>
            <PlusIcon />
          </IconButton>
          <IconButton label="Recentrer l'arbre" onClick={fit}>
            <TargetIcon />
          </IconButton>
          {total > 0 && collapsed.size > 0 && (
            <Button small variant="soft" onClick={() => setCollapsed(new Set())}>
              Tout déplier
            </Button>
          )}
          {canFullscreen && (
            <Button small variant="soft" onClick={toggleFullscreen}>
              {fullscreen ? "Quitter le plein écran" : "Plein écran"}
            </Button>
          )}
          {isStaff(user) && (
            <Button small variant="soft" icon={<DownloadIcon size={17} />} onClick={() => downloadOutline(topic, index)}>
              Exporter
            </Button>
          )}
        </div>

        {total === 0 && (
          <p className="tree-empty">L'arbre poussera dès la première réflexion. ( ˶ˆᗜˆ˵ )</p>
        )}

        {selected && (
          <aside className="tree-panel" aria-label="Texte sélectionné" ref={panel}>
            <button type="button" className="window-close tree-panel-close" aria-label="Fermer" onClick={() => setSelected(null)}>
              <CloseIcon size={16} />
            </button>
            {selected === ROOT_ID ? (
              <>
                <p className="tree-panel-kicker">Sujet lancé le {longDate(topic.createdAt)}</p>
                <h2 className="tree-panel-title">{typo(topic.title)}</h2>
                {topic.intro && <p className="tree-panel-text">{topic.intro}</p>}
                <div className="tree-panel-actions">
                  {ui.canWrite && (
                    <Button variant="primary" small icon={<PenIcon size={17} />} onClick={() => ui.compose({ parent: null, anchor: null })}>
                      Proposer une réflexion
                    </Button>
                  )}
                  <LinkButton href={`/sujet/${store.slug}`} small icon={<ArrowRightIcon size={17} />}>
                    Ouvrir le sujet
                  </LinkButton>
                </div>
              </>
            ) : selectedNode ? (
              <>
                <NodeMeta node={selectedNode} />
                <NodeChips node={selectedNode} />
                {selectedNode.anchor && <blockquote className="quote quote-small">{selectedNode.anchor.quote}</blockquote>}
                <p className="tree-panel-text">
                  {selectedNode.status === "deleted" ? "Ce texte a été supprimé par son auteur." : selectedNode.body}
                </p>
                <div className="tree-panel-actions">
                  {selectedNode.status !== "deleted" && <HeartButton node={selectedNode} />}
                  {ui.canWrite && selectedNode.status === "published" && (
                    <Button
                      variant="primary"
                      small
                      icon={<BranchIcon size={17} />}
                      onClick={() => ui.compose({ parent: selectedNode, anchor: null })}
                    >
                      Rebondir
                    </Button>
                  )}
                  <LinkButton href={nodeHref(store.slug, selectedNode.id)} small icon={<ArrowRightIcon size={17} />}>
                    Ouvrir
                  </LinkButton>
                </div>
              </>
            ) : (
              <p className="tree-panel-text">Ce texte n'est plus disponible.</p>
            )}
          </aside>
        )}
      </div>
      <p className="tip">Fais glisser la carte pour te déplacer. Zoome avec la molette ou en pinçant l'écran.</p>
    </div>
  );
}

function TreeCard({
  point,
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
  topic: TopicDTO;
  selected: boolean;
  lit: boolean;
  flashing: boolean;
  descendants: number;
  canFold: boolean;
  folded: boolean;
  onSelect: () => void;
  onFold: () => void;
}) {
  const node = point.data.node;
  const style = { left: point.y, top: point.x - CARD_H / 2, width: CARD_W, height: CARD_H };

  if (!node) {
    return (
      <button
        type="button"
        className={`tree-card tree-card-root ${selected ? "tree-card-selected" : ""}`}
        style={style}
        onClick={onSelect}
      >
        <span className="tree-card-kicker">Sujet</span>
        <span className="tree-card-title">{typo(topic.title)}</span>
      </button>
    );
  }

  const removed = node.status === "deleted";
  const offline = node.status === "pending" || node.status === "hidden";
  return (
    <div
      className={[
        "tree-card",
        selected ? "tree-card-selected" : "",
        lit ? "tree-card-lit" : "",
        removed ? "tree-card-removed" : "",
        offline ? "tree-card-offline" : "",
        flashing ? "node-card-flash" : "",
      ].join(" ")}
      style={style}
    >
      <button type="button" className="tree-card-main" onClick={onSelect}>
        <span className="tree-card-head">
          <Avatar pseudo={node.author?.pseudo ?? null} size={22} />
          <span className="tree-card-name">{node.author?.pseudo ?? "Texte supprimé"}</span>
          {node.featured && <StarIcon size={14} filled className="tree-card-star" />}
          {node.anchor && <QuoteIcon size={14} className="tree-card-anchor" />}
        </span>
        <span className="tree-card-text">{removed ? "Texte supprimé" : excerpt(node.body, 96)}</span>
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
