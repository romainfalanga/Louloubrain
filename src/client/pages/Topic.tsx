/**
 * Page d'un sujet : le sujet et son arbre. L'arbre est la vue principale : on y voit à quoi chaque texte
 * répond, on choisit un texte pour le lire, et on réagit depuis le panneau de lecture.
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ArrowLeftIcon, InfoIcon, PenIcon } from "../components/icons";
import { nodeHeading } from "../components/node";
import { ReaderBody, ReaderHead } from "../components/Reader";
import { Sheet, sheetHeights, type Snap } from "../components/Sheet";
import { TopicUIProvider, useTopicUI } from "../components/topic-ui";
import { TreeCanvas } from "../components/TreeCanvas";
import { Button, Chip, EmptyState, LinkButton, Notice, Spinner } from "../components/ui";
import { count, typo } from "../lib/format";
import { useMediaQuery } from "../lib/media";
import { closeReading, openReading, ROOT_ID } from "../lib/paths";
import { Link } from "../lib/router";
import { useSession } from "../lib/session";
import { useToast } from "../lib/toast";
import { TopicStore, useTopicVersion } from "../lib/topic-store";
import { useTitle } from "../lib/use-title";

/** Titre de l'onglet : le sujet, précédé du texte en cours de lecture. */
function tabTitle(store: TopicStore, selected: string | null): string {
  const topic = store.topic;
  if (!topic) return "Sujet";
  if (selected && selected !== ROOT_ID) {
    const node = store.tree().byId.get(selected);
    if (node) return `${nodeHeading(node)} · ${topic.title}`;
  }
  return topic.title;
}

/**
 * @param selected Ce qui est ouvert en lecture : un texte, la présentation du sujet (ROOT_ID), ou rien.
 */
export function TopicPages({ slug, selected }: { slug: string; selected: string | null }) {
  const { user, patchUser } = useSession();
  const toast = useToast();
  const latest = useRef({ user, patchUser, toast });
  latest.current = { user, patchUser, toast };

  const store = useMemo(
    () =>
      new TopicStore(slug, {
        viewer: () => latest.current.user,
        onReplyToMe: (node) => {
          const { user: me, patchUser: patch, toast: notify } = latest.current;
          notify(`${node.author?.pseudo ?? "Quelqu'un"} vient de rebondir sur ton texte.`, "info", {
            label: "Voir",
            run: () => openReading(slug, node.id),
          });
          if (me) patch({ unread: me.unread + 1 });
        },
      }),
    [slug],
  );

  useEffect(() => {
    store.start();
    return () => store.stop();
  }, [store]);

  // Après une connexion ou une déconnexion, ce qui est propre à la personne (soutiens, textes en attente) change.
  const userId = user?.id ?? null;
  const firstUser = useRef(userId);
  useEffect(() => {
    if (firstUser.current === userId) return;
    firstUser.current = userId;
    void store.load();
  }, [userId, store]);

  useTopicVersion(store);
  useTitle(tabTitle(store, selected));

  if (store.phase === "loading") {
    return (
      <div className="page">
        <Spinner label="Chargement du sujet" />
      </div>
    );
  }
  if (store.phase === "missing" || store.phase === "gone") {
    return (
      <div className="page">
        <EmptyState page face="(｡•́︿•̀｡)" title={store.phase === "gone" ? "Ce sujet n'est plus disponible" : "Ce sujet n'existe pas"}>
          <p>Il a peut-être été retiré, ou l'adresse n'est pas la bonne.</p>
          <LinkButton href="/" variant="primary">
            Voir les sujets en cours
          </LinkButton>
        </EmptyState>
      </div>
    );
  }
  if (store.phase === "error" || !store.topic) {
    return (
      <div className="page">
        <EmptyState page face="(；￣Д￣)" title="Impossible de charger ce sujet">
          <p>{store.errorText}</p>
          <Button variant="primary" onClick={() => void store.load()}>
            Réessayer
          </Button>
        </EmptyState>
      </div>
    );
  }

  return (
    <TopicUIProvider store={store}>
      <Workspace selected={selected} />
    </TopicUIProvider>
  );
}

/* ---- Bandeaux d'état du sujet ---- */

function TopicBanners() {
  const { store } = useTopicUI();
  const topic = store.topic!;
  // Une coupure de quelques secondes ne mérite pas d'alerter : on attend avant de l'afficher.
  const live = store.live;
  const [offline, setOffline] = useState(false);
  useEffect(() => {
    if (live) {
      setOffline(false);
      return;
    }
    const timer = window.setTimeout(() => setOffline(true), 6000);
    return () => window.clearTimeout(timer);
  }, [live]);
  return (
    <>
      {topic.status === "draft" && (
        <Notice kind="warn">Ce sujet est un brouillon. Il n'est visible que par l'équipe tant qu'il n'est pas ouvert.</Notice>
      )}
      {topic.status === "closed" && (
        <Notice kind="info">Ce sujet est clos. Tu peux toujours le lire, mais il n'accepte plus de nouveaux textes.</Notice>
      )}
      {offline && (
        <Notice kind="warn">La connexion au direct est interrompue. Les nouveautés reviendront dès qu'elle sera rétablie.</Notice>
      )}
    </>
  );
}

/* ---- L'espace de travail : la barre du sujet, l'arbre, et la lecture posée dessus ---- */

const HINT_KEY = "louloubrain:arbre-compris";

function hintSeen(): boolean {
  try {
    return window.localStorage.getItem(HINT_KEY) === "1";
  } catch {
    return true;
  }
}

function Workspace({ selected }: { selected: string | null }) {
  const ui = useTopicUI();
  const { store } = ui;
  const topic = store.topic!;
  const index = store.tree();
  const stats = store.stats();
  // Sur un écran étroit, la lecture s'ouvre dans une feuille qui monte du bas, et l'arbre garde toute la largeur.
  const compact = useMediaQuery("(max-width: 760px)");
  const shell = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLElement | null>(null);
  const sideScroll = useRef<HTMLDivElement>(null);
  const [frame, setFrame] = useState<{ width: number; height: number } | null>(null);
  const [snap, setSnap] = useState<Snap>("half");
  const [memory] = useState(() => new Map<string, number>());
  const [hint, setHint] = useState(() => !hintSeen());
  const byKeyboard = useRef(false);

  // La taille du cadre de l'arbre : la feuille de lecture et le cadrage en dépendent.
  useLayoutEffect(() => {
    const element = shell.current;
    if (!element) return;
    const measure = () => {
      const width = element.clientWidth;
      const height = element.clientHeight;
      setFrame((current) => (current && current.width === width && current.height === height ? current : { width, height }));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const select = useCallback(
    (id: string, keyboard = false) => {
      byKeyboard.current = keyboard;
      openReading(store.slug, id);
    },
    [store.slug],
  );

  // Choisir un texte ouvre la feuille à mi-hauteur. Ensuite, elle garde la hauteur qu'on lui a donnée.
  // Quand l'écran est trop bas pour partager la place (téléphone couché), elle s'ouvre en entier.
  const short = frame !== null && frame.height < 420;
  const before = useRef<string | null>(null);
  useEffect(() => {
    const was = before.current;
    before.current = selected;
    if (was === selected || selected === null) return;
    setSnap((current) => (short ? "full" : was === null || current === "peek" ? "half" : current));
    if (hint) {
      setHint(false);
      try {
        window.localStorage.setItem(HINT_KEY, "1");
      } catch {
        // Sans stockage, le conseil reviendra à la prochaine visite : sans gravité.
      }
    }
  }, [selected, hint, short]);

  // Une carte activée au clavier : la lecture reçoit le focus, pour ne pas avoir à traverser tout l'arbre.
  useEffect(() => {
    if (!selected || !byKeyboard.current) return;
    byKeyboard.current = false;
    panel.current?.focus();
  }, [selected]);

  // Panneau de côté : en revenant sur un texte, on reprend la lecture où on l'avait laissée.
  useEffect(() => {
    if (selected && sideScroll.current) sideScroll.current.scrollTop = memory.get(selected) ?? 0;
  }, [selected, memory, compact]);

  const close = useCallback(() => {
    const id = selected;
    closeReading(store.slug);
    if (!id) return;
    // Le focus retourne sur la carte qu'on lisait.
    window.setTimeout(() => {
      shell.current?.querySelector<HTMLElement>(`[data-node="${CSS.escape(id)}"] .tree-card-main`)?.focus({ preventScroll: true });
    }, 60);
  }, [selected, store.slug]);

  // Échap ferme la lecture, que le focus soit dans le panneau ou resté sur l'arbre.
  useEffect(() => {
    if (!selected) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      // Une fenêtre, un menu ou la liste des rebonds d'un passage est ouvert : Échap le ferme d'abord.
      if (document.querySelector("dialog[open], .menu-list, .passage-pop")) return;
      // Un passage est sélectionné : Échap abandonne d'abord la sélection.
      const selection = window.getSelection();
      if (selection && !selection.isCollapsed && document.querySelector(".pick-pop, .pick-bar")) {
        selection.removeAllRanges();
        return;
      }
      close();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [selected, close]);

  // Plein écran : toute la page y passe (les fenêtres d'écriture et les messages restent visibles), l'en-tête se retire.
  const [full, setFull] = useState(false);
  useEffect(() => {
    const onChange = () => setFull(document.fullscreenElement !== null);
    document.addEventListener("fullscreenchange", onChange);
    return () => {
      document.removeEventListener("fullscreenchange", onChange);
      if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
    };
  }, []);
  const fullscreen =
    document.fullscreenEnabled === true
      ? {
          active: full,
          toggle: () => {
            if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
            else void document.documentElement.requestFullscreen().catch(() => undefined);
          },
        }
      : null;

  const heights = sheetHeights(frame?.height ?? 0);
  const coverKey = `${selected ? "ouvert" : "fermé"}|${compact ? `${snap}:${heights[snap]}` : "côté"}|${frame?.width ?? 0}x${frame?.height ?? 0}`;
  const canPropose = ui.canWrite;
  const propose = () => ui.compose({ parent: null, anchor: null });

  return (
    <div className={compact ? "workspace workspace-compact" : "workspace"}>
      <TopicBanners />
      {/* Un seul cadre : la barre du sujet, et l'arbre qui occupe tout le reste. */}
      <div className="board">
        <header className="topic-bar">
          <Link href="/" className="topic-back" aria-label="Tous les sujets" title="Tous les sujets">
            <ArrowLeftIcon size={20} />
          </Link>
          <div className="topic-bar-main">
            <h1 className="topic-bar-title">{typo(topic.title)}</h1>
            <p className="topic-bar-stats">
              {topic.status !== "open" && (
                <Chip kind={topic.status === "closed" ? "plain" : "warn"}>{topic.status === "closed" ? "Clos" : "Brouillon"}</Chip>
              )}
              <span className="topic-stat">{count(stats.reflections, "réflexion")}</span>
              <span className="topic-stat">{count(stats.replies, "rebond")}</span>
              {store.online > 0 && <span className="topic-stat topic-stat-online">{store.online} en ligne</span>}
            </p>
          </div>
          <div className="topic-bar-actions">
            <button
              type="button"
              className="topic-about"
              aria-pressed={selected === ROOT_ID}
              title="Lire la présentation du sujet"
              onClick={() => (selected === ROOT_ID ? close() : select(ROOT_ID))}
            >
              <InfoIcon size={20} />
              <span>Présentation</span>
            </button>
            {canPropose && !compact && (
              <Button variant="primary" icon={<PenIcon size={19} />} onClick={propose}>
                Proposer une réflexion
              </Button>
            )}
          </div>
        </header>

        <div className="tree-shell" ref={shell}>
          {frame && (
            <TreeCanvas
              topic={topic}
              index={index}
              selected={selected}
              onSelect={select}
              flashId={ui.flashId}
              compact={compact}
              cover={panel}
              coverKey={coverKey}
              reserve={compact && canPropose ? 72 : 0}
              reserveTop={compact ? 54 : 0}
              fullscreen={fullscreen}
            />
          )}

          {index.byId.size === 0 && <p className="tree-empty">L'arbre poussera dès la première réflexion. ( ˶ˆᗜˆ˵ )</p>}
          {hint && !selected && index.byId.size > 0 && (
            <p className="tree-hint">{compact ? "Touche un texte pour le lire et y réagir." : "Clique sur un texte pour le lire et y réagir."}</p>
          )}

          {compact && canPropose && !selected && (
            <Button variant="primary" className="tree-fab" icon={<PenIcon size={19} />} onClick={propose}>
              Proposer une réflexion
            </Button>
          )}

          {selected && frame && compact && (
            <Sheet
              ref={panel}
              label="Lecture"
              snap={snap}
              heights={heights}
              onSnap={setSnap}
              onClose={close}
              contentKey={selected}
              memory={memory}
              head={<ReaderHead selected={selected} onClose={close} />}
            >
              <ReaderBody selected={selected} />
            </Sheet>
          )}
          {selected && frame && !compact && (
            <aside className="reader-side" aria-label="Lecture" ref={panel} tabIndex={-1}>
              <ReaderHead selected={selected} onClose={close} />
              <div className="reader-scroll" ref={sideScroll} onScroll={(event) => memory.set(selected, event.currentTarget.scrollTop)}>
                <ReaderBody selected={selected} />
              </div>
            </aside>
          )}
        </div>
      </div>
    </div>
  );
}
