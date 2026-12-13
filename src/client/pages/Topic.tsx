/** Pages d'un sujet : la liste des réflexions, la vue d'un texte avec ses rebonds, et l'arbre. */
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import { ancestorsOf } from "../../shared/tree";
import { excerpt } from "../../shared/text";
import type { Anchor, NodeDTO } from "../../shared/types";
import {
  ArrowLeftIcon,
  BranchIcon,
  PenIcon,
  Sparkle,
  TreeIcon,
  UsersIcon,
} from "../components/icons";
import { anchorsOf, HeartButton, NodeCard, NodeChips, NodeMeta, nodeHeading, nodeHref, useNodeMenu } from "../components/NodeCard";
import { SelectableText, type AnchoredRebound } from "../components/SelectableText";
import { TopicUIProvider, useTopicUI } from "../components/topic-ui";
import {
  Avatar,
  Button,
  Chip,
  EmptyState,
  LinkButton,
  ListMore,
  Menu,
  Notice,
  Segmented,
  Spinner,
  WindowCard,
} from "../components/ui";
import { count, longDate, quoted, typo } from "../lib/format";
import { PAGE_SIZE, useProgressive } from "../lib/progressive";
import { Link, navigate, useLocation } from "../lib/router";
import { useSession } from "../lib/session";
import { useToast } from "../lib/toast";
import { TopicStore, useTopicVersion } from "../lib/topic-store";
import { useTitle } from "../lib/use-title";

const TreeView = lazy(() => import("./TreeView"));

export type TopicView = { kind: "list" } | { kind: "node"; id: string } | { kind: "tree" };

/** Titre de l'onglet : le sujet, précédé du texte ou de la vue en cours. */
function tabTitle(store: TopicStore, view: TopicView): string {
  const topic = store.topic;
  if (!topic) return "Sujet";
  if (view.kind === "tree") return `Arbre · ${topic.title}`;
  if (view.kind === "node") {
    const node = store.tree().byId.get(view.id);
    if (node) return `${nodeHeading(node)} · ${topic.title}`;
  }
  return topic.title;
}

export function TopicPages({ slug, view }: { slug: string; view: TopicView }) {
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
            run: () => navigate(nodeHref(slug, node.id)),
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
  useTitle(tabTitle(store, view));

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
      {view.kind === "list" && <TopicHome />}
      {view.kind === "node" && <NodeView id={view.id} />}
      {view.kind === "tree" && (
        <Suspense
          fallback={
            <div className="page">
              <Spinner label="Chargement de l'arbre" />
            </div>
          }
        >
          <TreeView />
        </Suspense>
      )}
    </TopicUIProvider>
  );
}

/* ---- Bandeaux d'état du sujet ---- */

export function TopicBanners() {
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

/* ---- Liste des réflexions d'un sujet ---- */

type RootSort = "recent" | "hearts" | "active";

function TopicHome() {
  const ui = useTopicUI();
  const { store } = ui;
  const { user } = useSession();
  const topic = store.topic!;
  const tree = store.tree();
  const stats = store.stats();
  const [sort, setSort] = useState<RootSort>("recent");
  const [passage, setPassage] = useState<string[] | null>(null);
  const version = store.getVersion();

  const roots = tree.children.get(null);
  const introAnchors = useMemo(() => anchorsOf(roots), [roots]);
  const activeIds = useMemo(() => new Set(passage ?? []), [passage]);

  // La contribution qu'on vient de publier doit être visible, quel que soit le tri en cours.
  useEffect(() => {
    if (ui.flashId && roots?.some((node) => node.id === ui.flashId)) {
      setSort("recent");
      setPassage(null);
    }
  }, [ui.flashId, roots]);

  const shown = useMemo(() => {
    let list = [...(roots ?? [])];
    if (passage) list = list.filter((node) => passage.includes(node.id));
    const replies = (node: NodeDTO) => tree.descendants.get(node.id) ?? 0;
    if (sort === "recent") list.sort((a, b) => b.createdAt - a.createdAt);
    if (sort === "hearts") list.sort((a, b) => b.hearts - a.hearts || b.createdAt - a.createdAt);
    if (sort === "active") list.sort((a, b) => replies(b) - replies(a) || b.createdAt - a.createdAt);
    return list;
    // version : la liste dépend de l'état du sujet, qui change sans que ces références changent.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [roots, passage, sort, tree, version]);

  // Un sujet peut recevoir des centaines de réflexions : on n'en dessine qu'une page à la fois.
  const paged = useProgressive(shown, ui.pages, `sujet|${sort}|${passage?.join(",") ?? ""}`, ui.flashId);

  const passageQuote = passage ? (roots?.find((node) => node.id === passage[0])?.anchor?.quote ?? null) : null;

  return (
    <div className="page topic-page">
      <TopicBanners />
      <WindowCard name="sujet.txt" className="topic-head">
        <div className="topic-kicker">
          <Chip kind={topic.status === "open" ? "ok" : topic.status === "closed" ? "plain" : "warn"}>
            {topic.status === "open" ? "Sujet ouvert" : topic.status === "closed" ? "Sujet clos" : "Brouillon"}
          </Chip>
          <span>
            Lancé {topic.author ? `par ${topic.author.pseudo} ` : ""}le {longDate(topic.createdAt)}
          </span>
        </div>
        <h1 className="topic-title">{typo(topic.title)}</h1>
        {topic.intro && (
          <SelectableText
            className="topic-intro"
            text={topic.intro}
            anchors={introAnchors}
            activeIds={activeIds}
            pickLabel="Réagir à ce passage"
            onPick={ui.canWrite ? (anchor: Anchor) => ui.compose({ parent: null, anchor }) : undefined}
            onMarkClick={(ids) => setPassage(ids)}
          />
        )}
        <ul className="topic-stats">
          <li>
            <PenIcon size={18} /> {count(stats.reflections, "réflexion")}
          </li>
          <li>
            <BranchIcon size={18} /> {count(stats.replies, "rebond")}
          </li>
          {store.online > 0 && (
            <li>
              <UsersIcon size={18} /> {count(store.online, "personne")} en ligne
            </li>
          )}
        </ul>
        <div className="topic-actions">
          {ui.canWrite && (
            <Button variant="primary" icon={<PenIcon size={19} />} onClick={() => ui.compose({ parent: null, anchor: null })}>
              Proposer une réflexion
            </Button>
          )}
          <LinkButton href={`/sujet/${store.slug}/arbre`} icon={<TreeIcon size={19} />}>
            Voir l'arbre
          </LinkButton>
          {user?.role === "admin" && (
            <LinkButton href={`/admin/sujets?modifier=${topic.id}`} variant="ghost" small>
              Modifier le sujet
            </LinkButton>
          )}
        </div>
      </WindowCard>

      {ui.canWrite && topic.intro && (
        <p className="tip">
          <Sparkle size={16} /> Tu peux sélectionner un passage d'un texte pour y réagir précisément.
        </p>
      )}

      <section className="section" aria-labelledby="reflexions-titre">
        <div className="section-head">
          <h2 id="reflexions-titre">Réflexions</h2>
          <Segmented<RootSort>
            label="Trier les réflexions"
            value={sort}
            onChange={setSort}
            options={[
              { value: "recent", label: "Récentes" },
              { value: "hearts", label: "Soutenues" },
              { value: "active", label: "Discutées" },
            ]}
          />
        </div>
        {passage && (
          <div className="filter-note">
            <span>
              Réflexions sur le passage <q>{excerpt(passageQuote ?? "", 80)}</q>
            </span>
            <Button small variant="soft" onClick={() => setPassage(null)}>
              Tout afficher
            </Button>
          </div>
        )}
        {shown.length === 0 ? (
          <EmptyState face="( ˶ˆᗜˆ˵ )" title="Aucune réflexion pour le moment">
            {ui.canWrite ? (
              <>
                <p>Lance-toi. La première réflexion ouvre la discussion.</p>
                <Button variant="primary" onClick={() => ui.compose({ parent: null, anchor: null })}>
                  Proposer une réflexion
                </Button>
              </>
            ) : (
              <p>Ce sujet n'a reçu aucun texte.</p>
            )}
          </EmptyState>
        ) : (
          <>
            <div className="node-list">
              {paged.visible.map((node) => (
                <NodeCard key={node.id} node={node} />
              ))}
            </div>
            <ListMore remaining={paged.remaining} step={PAGE_SIZE} noun="réflexion" more={paged.more} end={paged.end} />
          </>
        )}
      </section>
    </div>
  );
}

/* ---- Vue d'un texte et de ses rebonds ---- */

type ReboundFilter = { kind: "all" } | { kind: "whole" } | { kind: "passage"; ids: string[] };
type ReboundSort = "order" | "hearts";

function NodeView({ id }: { id: string }) {
  const ui = useTopicUI();
  const { store } = ui;
  const topic = store.topic!;
  const tree = store.tree();
  const node = tree.byId.get(id);
  const [filter, setFilter] = useState<ReboundFilter>({ kind: "all" });
  const [sort, setSort] = useState<ReboundSort>("order");
  const [hovered, setHovered] = useState<string | null>(null);
  const reboundsRef = useRef<HTMLElement>(null);

  // En changeant de texte, on repart d'une liste complète. Si l'on arrive par un passage surligné
  // (adresse en ?p=...), seuls les rebonds sur ce passage sont affichés.
  const location = useLocation();
  const wanted = location.query.get("p");
  useEffect(() => {
    const ids = wanted ? wanted.split(",").filter(Boolean) : [];
    setFilter(ids.length > 0 ? { kind: "passage", ids } : { kind: "all" });
    setHovered(null);
  }, [id, wanted]);

  /** Change de filtre. L'adresse ne garde pas un passage qu'on a quitté. */
  const choose = (next: ReboundFilter) => {
    if (wanted) navigate(location.path, { replace: true, keepScroll: true });
    setFilter(next);
  };

  const children = node ? tree.children.get(node.id) : undefined;
  const anchors = useMemo(() => anchorsOf(children), [children]);

  useEffect(() => {
    // Le rebond qu'on vient de publier doit être visible, quel que soit le filtre en cours.
    if (ui.flashId && children?.some((child) => child.id === ui.flashId)) setFilter({ kind: "all" });
  }, [ui.flashId, children]);

  const activeIds = useMemo(() => {
    if (hovered) return new Set([hovered]);
    return new Set(filter.kind === "passage" ? filter.ids : []);
  }, [hovered, filter]);

  const all = children ?? [];
  const whole = all.filter((child) => !child.anchor || child.anchor.start < 0);
  let shown = filter.kind === "all" ? all : filter.kind === "whole" ? whole : all.filter((child) => filter.ids.includes(child.id));
  if (sort === "hearts") shown = [...shown].sort((a, b) => b.hearts - a.hearts || a.createdAt - b.createdAt);
  // Un texte très discuté peut recevoir beaucoup de rebonds : on n'en dessine qu'une page à la fois.
  const listKey = `texte|${id}|${sort}|${filter.kind === "passage" ? filter.ids.join(",") : filter.kind}`;
  const paged = useProgressive(shown, ui.pages, listKey, ui.flashId);

  if (!node) {
    return (
      <div className="page">
        <EmptyState page face="(・_・ヾ" title="Ce texte n'est plus disponible">
          <p>Il a peut-être été supprimé ou masqué.</p>
          <LinkButton href={`/sujet/${store.slug}`} variant="primary">
            Retourner au sujet
          </LinkButton>
        </EmptyState>
      </div>
    );
  }

  const trail = ancestorsOf(tree, node.id);
  const parent = trail[trail.length - 1] ?? null;
  const removed = node.status === "deleted";
  const canRebound = ui.canWrite && node.status === "published";
  // Les rebonds affichés ici répondent à ce texte. La branche compte aussi les rebonds sur ces rebonds.
  const branch = tree.descendants.get(node.id) ?? 0;
  const passageQuote = filter.kind === "passage" ? (all.find((child) => child.id === filter.ids[0])?.anchor?.quote ?? "") : "";

  return (
    <div className="page node-page">
      <TopicBanners />
      <nav className="trail" aria-label="Fil de la discussion">
        <Link href={`/sujet/${store.slug}`} className="trail-topic">
          <ArrowLeftIcon size={18} />
          <span>{typo(topic.title)}</span>
        </Link>
        {trail.length > 0 && (
          <ol className="trail-list">
            {trail.map((ancestor, index) => {
              const next = trail[index + 1] ?? node;
              return (
                <li key={ancestor.id}>
                  <Link href={nodeHref(store.slug, ancestor.id)} className="trail-item">
                    <Avatar pseudo={ancestor.author?.pseudo ?? null} size={26} />
                    <span className="trail-text">
                      <strong>{ancestor.author?.pseudo ?? "Texte supprimé"}</strong>
                      <span>
                        {next.anchor ? quoted(excerpt(next.anchor.quote, 90)) : excerpt(ancestor.body || "Texte supprimé", 90)}
                      </span>
                    </span>
                  </Link>
                </li>
              );
            })}
          </ol>
        )}
      </nav>

      <h1 className="sr-only">{nodeHeading(node)}</h1>
      <FocusCard
        node={node}
        parent={parent}
        anchors={anchors}
        activeIds={activeIds}
        canRebound={canRebound}
        onPassage={(ids) => {
          choose({ kind: "passage", ids });
          reboundsRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
        }}
      />

      {canRebound && (
        <p className="tip">
          <Sparkle size={16} /> Sélectionne un passage du texte pour l'approfondir, ou rebondis sur l'ensemble.
        </p>
      )}

      <section className="section" ref={reboundsRef} aria-labelledby="rebonds-titre">
        <div className="section-head">
          <h2 id="rebonds-titre">
            {count(all.length, "rebond")}
            {branch > all.length && <small className="section-aside">{branch} dans toute la branche</small>}
          </h2>
          {all.length > 1 && (
            <Segmented<ReboundSort>
              label="Trier les rebonds"
              value={sort}
              onChange={setSort}
              options={[
                { value: "order", label: "Dans l'ordre" },
                { value: "hearts", label: "Soutenus" },
              ]}
            />
          )}
        </div>
        {all.length > 0 && anchors.length > 0 && (
          <div className="filter-row" role="group" aria-label="Filtrer les rebonds">
            <button type="button" className="filter-chip" aria-pressed={filter.kind === "all"} onClick={() => choose({ kind: "all" })}>
              Tous ({all.length})
            </button>
            <button type="button" className="filter-chip" aria-pressed={filter.kind === "whole"} onClick={() => choose({ kind: "whole" })}>
              Sur l'ensemble ({whole.length})
            </button>
            {filter.kind === "passage" && (
              <button type="button" className="filter-chip" aria-pressed="true" onClick={() => choose({ kind: "all" })}>
                Sur {quoted(excerpt(passageQuote, 48))} ×
              </button>
            )}
          </div>
        )}
        {shown.length === 0 ? (
          <EmptyState face="(づ｡◕‿‿◕｡)づ" title={all.length === 0 ? "Personne n'a encore rebondi" : "Aucun rebond ici"}>
            {canRebound && all.length === 0 && <p>Sois la première personne à prolonger cette idée.</p>}
            {removed && all.length === 0 && <p>Ce texte a été supprimé.</p>}
          </EmptyState>
        ) : (
          <>
            <div className="node-list">
              {paged.visible.map((child) => (
                <NodeCard key={child.id} node={child} onHover={child.anchor && child.anchor.start >= 0 ? setHovered : undefined} />
              ))}
            </div>
            <ListMore remaining={paged.remaining} step={PAGE_SIZE} noun="rebond" more={paged.more} end={paged.end} />
          </>
        )}
      </section>
    </div>
  );
}

function FocusCard({
  node,
  parent,
  anchors,
  activeIds,
  canRebound,
  onPassage,
}: {
  node: NodeDTO;
  parent: NodeDTO | null;
  anchors: AnchoredRebound[];
  activeIds: ReadonlySet<string>;
  canRebound: boolean;
  onPassage: (ids: string[]) => void;
}) {
  const ui = useTopicUI();
  const menu = useNodeMenu(node);
  const toast = useToast();
  const removed = node.status === "deleted";
  const isRoot = node.parentId === null;

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(window.location.href);
      toast("Lien copié.", "ok");
    } catch {
      toast("Impossible de copier le lien. Copie l'adresse de la page à la place.", "error");
    }
  };

  return (
    <WindowCard name={isRoot ? "reflexion.txt" : "rebond.txt"} className={`focus ${ui.flashId === node.id ? "node-card-flash" : ""}`}>
      <header className="node-head">
        <NodeMeta node={node} />
        <Menu label="Actions sur ce texte" items={menu} />
      </header>
      <NodeChips node={node} />
      {node.anchor && (
        <div className="focus-quote">
          <span className="focus-quote-label">
            {isRoot ? "Sur ce passage de la présentation du sujet" : `Sur ce passage du texte de ${parent?.author?.pseudo ?? "quelqu'un"}`}
          </span>
          <blockquote className="quote">{node.anchor.quote}</blockquote>
        </div>
      )}
      {removed ? (
        <p className="node-removed">Ce texte a été supprimé par son auteur. Les rebonds qu'il avait reçus restent en place.</p>
      ) : (
        <SelectableText
          className="focus-text"
          text={node.body}
          anchors={anchors}
          activeIds={activeIds}
          onPick={canRebound ? (anchor: Anchor) => ui.compose({ parent: node, anchor }) : undefined}
          onMarkClick={onPassage}
        />
      )}
      {!removed && (
        <footer className="focus-foot">
          <HeartButton node={node} />
          {canRebound && (
            <Button variant="primary" icon={<BranchIcon size={19} />} onClick={() => ui.compose({ parent: node, anchor: null })}>
              Rebondir sur l'ensemble
            </Button>
          )}
          <LinkButton href={`/sujet/${ui.store.slug}/arbre?c=${node.id}`} variant="ghost" small icon={<TreeIcon size={17} />}>
            Voir dans l'arbre
          </LinkButton>
          <Button variant="ghost" small onClick={() => void copyLink()}>
            Copier le lien
          </Button>
        </footer>
      )}
    </WindowCard>
  );
}
