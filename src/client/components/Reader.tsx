/**
 * Panneau de lecture : le texte choisi dans l'arbre, en entier, avec ce à quoi il répond
 * et les rebonds qu'il a reçus. C'est ici qu'on lit, qu'on sélectionne un passage
 * pour l'approfondir et qu'on rebondit.
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type AnchorHTMLAttributes, type MouseEvent as ReactMouseEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { excerpt } from "../../shared/text";
import type { Anchor, NodeDTO } from "../../shared/types";
import { count, fullDate, longDate, quoted, timeAgo, typo } from "../lib/format";
import { closeReading, nodeHref, openReading, ROOT_ID, selectionHref } from "../lib/paths";
import { PAGE_SIZE, useProgressive } from "../lib/progressive";
import { Link } from "../lib/router";
import { useSession } from "../lib/session";
import { useToast } from "../lib/toast";
import { ArrowLeftIcon, ArrowRightIcon, BranchIcon, CloseIcon, HeartIcon, PenIcon, Sparkle, StarIcon, UsersIcon } from "./icons";
import { anchorsOf, HeartButton, NodeChips, NodeMeta, useNodeMenu } from "./node";
import { SelectableText } from "./SelectableText";
import { useTopicUI } from "./topic-ui";
import { Avatar, Button, Chip, LinkButton, ListMore, Menu, RoleBadge, Segmented } from "./ui";

/** Lien vers un autre texte du sujet (ou sa présentation) : il s'ouvre en lecture, sans quitter l'arbre. */
function ReadingLink({ id, children, ...rest }: { id: string; children: ReactNode } & Omit<AnchorHTMLAttributes<HTMLAnchorElement>, "href" | "onClick">) {
  const slug = useTopicUI().store.slug;
  const open = (event: ReactMouseEvent<HTMLAnchorElement>) => {
    // Un clic qui demande un nouvel onglet est laissé au navigateur.
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    openReading(slug, id);
  };
  return (
    <Link href={selectionHref(slug, id)} onClick={open} {...rest}>
      {children}
    </Link>
  );
}

/* ---- En-tête : qui a écrit le texte, son menu, le bouton pour fermer ---- */

export function ReaderHead({ selected, onClose }: { selected: string; onClose: () => void }) {
  const ui = useTopicUI();
  const node = selected === ROOT_ID ? null : (ui.store.tree().byId.get(selected) ?? null);
  return (
    <div className="reader-head">
      {selected === ROOT_ID ? (
        <p className="reader-kicker">Présentation du sujet</p>
      ) : node ? (
        <NodeMeta node={node} />
      ) : (
        <p className="reader-kicker">Texte indisponible</p>
      )}
      {node && <NodeMenu node={node} />}
      <button type="button" className="window-close reader-close" aria-label="Fermer la lecture" onClick={onClose}>
        <CloseIcon size={18} />
      </button>
    </div>
  );
}

function NodeMenu({ node }: { node: NodeDTO }) {
  return <Menu label="Actions sur ce texte" items={useNodeMenu(node)} />;
}

/* ---- Corps : la présentation du sujet, ou un texte ---- */

export function ReaderBody({ selected }: { selected: string }) {
  const ui = useTopicUI();
  if (selected === ROOT_ID) return <SubjectReader />;
  const node = ui.store.tree().byId.get(selected);
  if (!node) {
    return (
      <div className="reader-body">
        <p className="reader-note">Ce texte n'est plus disponible. Il a peut-être été supprimé ou masqué.</p>
        <Button variant="primary" small onClick={() => closeReading(ui.store.slug)}>
          Revenir à l'arbre
        </Button>
      </div>
    );
  }
  // Une lecture par texte : les filtres et les survols ne passent pas d'un texte à l'autre.
  return <NodeReader key={node.id} node={node} />;
}

type RootSort = "recent" | "hearts" | "active";
type ReplySort = "order" | "hearts";

function SubjectReader() {
  const ui = useTopicUI();
  const { store } = ui;
  const { user } = useSession();
  const topic = store.topic!;
  const tree = store.tree();
  const stats = store.stats();
  const roots = tree.children.get(null);
  const anchors = useMemo(() => anchorsOf(roots), [roots]);
  const [sort, setSort] = useState<RootSort>("recent");
  const [hovered, setHovered] = useState<string | null>(null);
  const [pop, setPop] = useState<PassageTarget | null>(null);
  const activeIds = useMemo(() => new Set(hovered ? [hovered] : (pop?.ids ?? [])), [hovered, pop]);
  const version = store.getVersion();

  const shown = useMemo(() => {
    const list = [...(roots ?? [])];
    const replies = (node: NodeDTO) => tree.descendants.get(node.id) ?? 0;
    if (sort === "recent") list.sort((a, b) => b.createdAt - a.createdAt);
    if (sort === "hearts") list.sort((a, b) => b.hearts - a.hearts || b.createdAt - a.createdAt);
    if (sort === "active") list.sort((a, b) => replies(b) - replies(a) || b.createdAt - a.createdAt);
    return list;
    // version : la liste dépend de l'état du sujet, qui change sans que ces références changent.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [roots, sort, tree, version]);
  // Un sujet peut recevoir des centaines de réflexions : on n'en dessine qu'une page à la fois.
  const paged = useProgressive(shown, ui.pages, `lecture|sujet|${sort}`, null);

  return (
    <div className="reader-body">
      <div className="reader-context-plain">
        <Chip kind={topic.status === "open" ? "ok" : topic.status === "closed" ? "plain" : "warn"}>
          {topic.status === "open" ? "Sujet ouvert" : topic.status === "closed" ? "Sujet clos" : "Brouillon"}
        </Chip>
        <span>
          Lancé {topic.author ? `par ${topic.author.pseudo} ` : ""}le {longDate(topic.createdAt)}
        </span>
      </div>
      <h2 className="reader-title">{typo(topic.title)}</h2>
      {topic.intro && (
        <SelectableText
          className="reader-text"
          text={topic.intro}
          anchors={anchors}
          activeIds={activeIds}
          pickLabel="Réagir à ce passage"
          onPick={ui.canWrite ? (anchor: Anchor) => ui.compose({ parent: null, anchor }) : undefined}
          onMarkClick={(ids, mark) => setPop({ ids, mark })}
        />
      )}
      <ul className="topic-stats">
        <li>
          <PenIcon size={17} /> {count(stats.reflections, "réflexion")}
        </li>
        <li>
          <BranchIcon size={17} /> {count(stats.replies, "rebond")}
        </li>
        {store.online > 0 && (
          <li>
            <UsersIcon size={17} /> {count(store.online, "personne")} en ligne
          </li>
        )}
      </ul>
      {(ui.canWrite || user?.role === "admin") && (
        <div className="reader-actions">
          {ui.canWrite && (
            <Button variant="primary" icon={<PenIcon size={19} />} onClick={() => ui.compose({ parent: null, anchor: null })}>
              Proposer une réflexion
            </Button>
          )}
          {user?.role === "admin" && (
            <LinkButton href={`/admin/sujets?modifier=${topic.id}`} variant="ghost" small>
              Modifier le sujet
            </LinkButton>
          )}
        </div>
      )}
      {ui.canWrite && topic.intro && (
        <p className="tip">
          <Sparkle size={16} /> Tu peux aussi sélectionner un passage de la présentation pour y réagir précisément.
        </p>
      )}

      <section className="reader-replies" aria-labelledby="lecture-reflexions">
        <div className="reader-replies-head">
          <h3 id="lecture-reflexions">{count(shown.length, "réflexion")}</h3>
          {shown.length > 1 && (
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
          )}
        </div>
        {shown.length === 0 ? (
          <p className="reader-note">
            {ui.canWrite ? "Aucune réflexion pour le moment. Lance-toi, la première ouvre la discussion." : "Ce sujet n'a reçu aucun texte."}
          </p>
        ) : (
          <>
            <ul className="reply-list">
              {paged.visible.map((node) => (
                <li key={node.id}>
                  <ReplyItem node={node} onHover={node.anchor && node.anchor.start >= 0 ? setHovered : undefined} />
                </li>
              ))}
            </ul>
            <ListMore remaining={paged.remaining} step={PAGE_SIZE} noun="réflexion" more={paged.more} end={paged.end} />
          </>
        )}
      </section>
      {pop && <PassagePop target={pop} onClose={() => setPop(null)} />}
    </div>
  );
}

function NodeReader({ node }: { node: NodeDTO }) {
  const ui = useTopicUI();
  const { store } = ui;
  const toast = useToast();
  const tree = store.tree();
  const parent = node.parentId ? (tree.byId.get(node.parentId) ?? null) : null;
  const children = tree.children.get(node.id);
  const anchors = useMemo(() => anchorsOf(children), [children]);
  const [sort, setSort] = useState<ReplySort>("order");
  const [hovered, setHovered] = useState<string | null>(null);
  const [pop, setPop] = useState<PassageTarget | null>(null);
  const activeIds = useMemo(() => new Set(hovered ? [hovered] : (pop?.ids ?? [])), [hovered, pop]);

  const removed = node.status === "deleted";
  const canRebound = ui.canWrite && node.status === "published";
  const all = children ?? [];
  // Les rebonds listés ici répondent à ce texte. La branche compte aussi les rebonds sur ces rebonds.
  const branch = tree.descendants.get(node.id) ?? 0;
  const shown = sort === "hearts" ? [...all].sort((a, b) => b.hearts - a.hearts || a.createdAt - b.createdAt) : all;
  // Un texte très discuté peut recevoir beaucoup de rebonds : on n'en dessine qu'une page à la fois.
  const paged = useProgressive(shown, ui.pages, `lecture|${node.id}|${sort}`, null);

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(window.location.origin + nodeHref(store.slug, node.id));
      toast("Lien copié.", "ok");
    } catch {
      toast("Impossible de copier le lien. Copie l'adresse de la page à la place.", "error");
    }
  };

  return (
    <div className="reader-body">
      <Context node={node} parent={parent} />
      <NodeChips node={node} />
      {removed ? (
        <p className="node-removed">Ce texte a été supprimé par son auteur. Les rebonds qu'il avait reçus restent en place.</p>
      ) : (
        <SelectableText
          className="reader-text"
          text={node.body}
          anchors={anchors}
          activeIds={activeIds}
          onPick={canRebound ? (anchor: Anchor) => ui.compose({ parent: node, anchor }) : undefined}
          onMarkClick={(ids, mark) => setPop({ ids, mark })}
        />
      )}
      {!removed && (
        <div className="reader-actions">
          <HeartButton node={node} />
          {canRebound && (
            <Button variant="primary" icon={<BranchIcon size={19} />} onClick={() => ui.compose({ parent: node, anchor: null })}>
              Rebondir sur l'ensemble
            </Button>
          )}
          <Button variant="ghost" small onClick={() => void copyLink()}>
            Copier le lien
          </Button>
        </div>
      )}
      {canRebound && (
        <p className="tip">
          <Sparkle size={16} /> Pour approfondir un passage précis, sélectionne-le dans le texte.
        </p>
      )}

      <section className="reader-replies" aria-labelledby="lecture-rebonds">
        <div className="reader-replies-head">
          <h3 id="lecture-rebonds">
            {count(all.length, "rebond")}
            {branch > all.length && <small className="section-aside">{branch} dans toute la branche</small>}
          </h3>
          {all.length > 1 && (
            <Segmented<ReplySort>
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
        {all.length === 0 ? (
          <p className="reader-note">
            {removed
              ? "Ce texte n'a reçu aucun rebond."
              : canRebound
                ? "Personne n'a encore rebondi sur ce texte. Sois la première personne à prolonger cette idée."
                : "Personne n'a rebondi sur ce texte."}
          </p>
        ) : (
          <>
            <ul className="reply-list">
              {paged.visible.map((child) => (
                <li key={child.id}>
                  <ReplyItem node={child} onHover={child.anchor && child.anchor.start >= 0 ? setHovered : undefined} />
                </li>
              ))}
            </ul>
            <ListMore remaining={paged.remaining} step={PAGE_SIZE} noun="rebond" more={paged.more} end={paged.end} />
          </>
        )}
      </section>
      {pop && <PassagePop target={pop} onClose={() => setPop(null)} />}
    </div>
  );
}

/** Ce à quoi le texte répond : le sujet, ou un passage (ou l'ensemble) du texte d'une autre personne. */
function Context({ node, parent }: { node: NodeDTO; parent: NodeDTO | null }) {
  const isRoot = node.parentId === null;
  const who = parent?.status === "deleted" ? "un texte supprimé" : `le texte de ${parent?.author?.pseudo ?? "quelqu'un"}`;
  const label = isRoot
    ? node.anchor
      ? "Réflexion sur ce passage de la présentation du sujet"
      : "Réflexion sur le sujet"
    : node.anchor
      ? `Rebond sur ce passage, dans ${who}`
      : `Rebond sur l'ensemble : ${who}`;
  return (
    <ReadingLink id={isRoot ? ROOT_ID : node.parentId!} className="reader-context">
      <span className="reader-context-label">
        <ArrowLeftIcon size={16} />
        <span>{label}</span>
      </span>
      {node.anchor && <span className="quote reader-context-quote">{node.anchor.quote}</span>}
    </ReadingLink>
  );
}

/* ---- Un rebond (ou une réflexion) dans une liste : on y entre d'un geste ---- */

function ReplyItem({ node, onHover, showQuote = true }: { node: NodeDTO; onHover?: (id: string | null) => void; showQuote?: boolean }) {
  const ui = useTopicUI();
  const rebounds = ui.store.tree().descendants.get(node.id) ?? 0;
  const removed = node.status === "deleted";
  const offline = node.status === "pending" || node.status === "hidden";
  return (
    <ReadingLink
      id={node.id}
      className={`reply ${offline ? "reply-offline" : ""} ${removed ? "reply-removed" : ""}`}
      onMouseEnter={onHover ? () => onHover(node.id) : undefined}
      onMouseLeave={onHover ? () => onHover(null) : undefined}
      onFocus={onHover ? () => onHover(node.id) : undefined}
      onBlur={onHover ? () => onHover(null) : undefined}
    >
      <span className="reply-top">
        <Avatar pseudo={node.author?.pseudo ?? null} size={26} />
        <span className="reply-name">{node.author?.pseudo ?? (removed ? "Texte supprimé" : "Compte supprimé")}</span>
        {node.author && <RoleBadge role={node.author.role} />}
        <time className="node-time" dateTime={new Date(node.createdAt).toISOString()} title={fullDate(node.createdAt)}>
          {timeAgo(node.createdAt)}
        </time>
      </span>
      {showQuote && node.anchor && <span className="reply-quote">{quoted(excerpt(node.anchor.quote, 120))}</span>}
      {!removed && <span className="reply-text">{excerpt(node.body, 180)}</span>}
      <span className="reply-foot">
        <span>
          <HeartIcon size={15} /> {node.hearts}
        </span>
        <span>
          <BranchIcon size={15} /> {count(rebounds, "rebond")}
        </span>
        {node.featured && node.status === "published" && (
          <span className="reply-star">
            <StarIcon size={14} filled /> Coup de cœur
          </span>
        )}
        {node.status === "pending" && <span>En attente de validation</span>}
        {node.status === "hidden" && <span>Masqué</span>}
        <ArrowRightIcon size={17} className="reply-go" />
      </span>
    </ReadingLink>
  );
}

/* ---- Rebonds sur un passage : ils s'ouvrent à côté du passage surligné ---- */

interface PassageTarget {
  ids: string[];
  mark: HTMLElement;
}

function PassagePop({ target, onClose }: { target: PassageTarget; onClose: () => void }) {
  const ui = useTopicUI();
  const tree = ui.store.tree();
  const ref = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState<{ top: number; left: number } | null>(null);
  const nodes = target.ids.map((id) => tree.byId.get(id)).filter((node): node is NodeDTO => node !== undefined);
  // La fenêtre reste dans la largeur du panneau de lecture : elle ne déborde pas sur l'arbre.
  const host = target.mark.closest(".reader-scroll, .sheet-scroll")?.getBoundingClientRect();
  const hostLeft = host?.left ?? 0;
  const hostRight = host?.right ?? window.innerWidth;
  const width = Math.min(400, hostRight - hostLeft - 16);

  useLayoutEffect(() => {
    // Un passage peut tenir sur plusieurs lignes : la fenêtre se place sous la dernière.
    const lines = target.mark.getClientRects();
    const line = lines[lines.length - 1] ?? target.mark.getBoundingClientRect();
    const height = ref.current?.offsetHeight ?? 0;
    const left = Math.min(Math.max(line.left + line.width / 2 - width / 2, hostLeft + 8), hostRight - width - 8);
    const fitsBelow = line.bottom + 8 + height <= window.innerHeight - 12;
    const fitsAbove = line.top - 8 - height >= 12;
    const top = fitsBelow || !fitsAbove ? Math.min(line.bottom + 8, Math.max(12, window.innerHeight - height - 12)) : line.top - 8 - height;
    setPlace({ top, left });
  }, [target, width, hostLeft, hostRight, nodes.length]);

  useEffect(() => {
    const inside = (event: Event) => event.target instanceof Node && ref.current?.contains(event.target) === true;
    const onPointer = (event: Event) => {
      if (!inside(event)) onClose();
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      onClose();
      target.mark.focus();
    };
    const onMove = (event: Event) => {
      if (!inside(event)) onClose();
    };
    document.addEventListener("pointerdown", onPointer);
    document.addEventListener("keydown", onKey);
    // Le texte défile sous la fenêtre : elle ne désignerait plus le bon passage.
    window.addEventListener("scroll", onMove, true);
    window.addEventListener("resize", onMove);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      document.removeEventListener("keydown", onKey);
      window.removeEventListener("scroll", onMove, true);
      window.removeEventListener("resize", onMove);
    };
  }, [onClose, target]);

  if (nodes.length === 0) return null;
  return createPortal(
    <div
      ref={ref}
      className="passage-pop"
      role="dialog"
      aria-label="Rebonds sur ce passage"
      style={{ width, top: place?.top ?? 0, left: place?.left ?? 0, visibility: place ? "visible" : "hidden" }}
    >
      <p className="passage-pop-title">{nodes.length > 1 ? `${nodes.length} rebonds sur ce passage` : "Un rebond sur ce passage"}</p>
      <ul className="reply-list">
        {nodes.map((node) => (
          <li key={node.id}>
            <ReplyItem node={node} showQuote={false} />
          </li>
        ))}
      </ul>
    </div>,
    document.body,
  );
}
