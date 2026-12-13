/** Ce qui accompagne un texte partout où il s'affiche : son auteur, son état, le soutien, le menu d'actions. */
import type { NodeDTO } from "../../shared/types";
import { count, fullDate, timeAgo } from "../lib/format";
import { isStaff, useSession } from "../lib/session";
import type { AnchoredRebound } from "./SelectableText";
import { useTopicUI } from "./topic-ui";
import { CheckIcon, EyeIcon, EyeOffIcon, FlagIcon, HeartIcon, PenIcon, StarIcon, TrashIcon } from "./icons";
import { Author, Chip, type MenuItem } from "./ui";

/** Nom d'un texte en une ligne, pour le titre de sa page et celui de l'onglet. */
export function nodeHeading(node: NodeDTO): string {
  if (node.status === "deleted") return "Texte supprimé";
  const root = node.parentId === null;
  if (!node.author) return root ? "Réflexion" : "Rebond";
  return root ? `Réflexion écrite par ${node.author.pseudo}` : `Rebond écrit par ${node.author.pseudo}`;
}

/** Passages d'un texte sur lesquels quelqu'un a rebondi, d'après ses rebonds visibles. */
export function anchorsOf(children: NodeDTO[] | undefined): AnchoredRebound[] {
  const list: AnchoredRebound[] = [];
  for (const child of children ?? []) {
    if (child.anchor && child.anchor.start >= 0 && child.status !== "hidden" && child.status !== "pending") {
      list.push({ id: child.id, start: child.anchor.start, end: child.anchor.end });
    }
  }
  return list;
}

/** Actions possibles sur une contribution, selon la personne connectée. */
export function useNodeMenu(node: NodeDTO): MenuItem[] {
  const { user } = useSession();
  const ui = useTopicUI();
  const staff = isStaff(user);
  const mine = user !== null && node.author?.id === user.id;
  const hasRebounds = (ui.store.tree().children.get(node.id)?.length ?? 0) > 0;
  const items: MenuItem[] = [];
  if (node.status === "deleted") return items;

  if (mine && !hasRebounds && ui.canWrite && node.status !== "hidden") {
    items.push({ label: "Modifier", icon: <PenIcon size={18} />, run: () => ui.edit(node) });
  }
  if (staff && node.status === "pending") {
    items.push({ label: "Valider et publier", icon: <CheckIcon size={18} />, run: () => ui.moderate(node, "publish") });
  }
  if (staff && node.status === "hidden") {
    items.push({ label: "Republier", icon: <EyeIcon size={18} />, run: () => ui.moderate(node, "publish") });
  }
  if (staff && node.status === "published") {
    items.push({
      label: node.featured ? "Retirer le coup de cœur" : "Marquer comme coup de cœur",
      icon: <StarIcon size={18} filled={node.featured} />,
      run: () => ui.moderate(node, node.featured ? "unfeature" : "feature"),
    });
  }
  if (staff && (node.status === "published" || node.status === "pending")) {
    items.push({ label: "Masquer", icon: <EyeOffIcon size={18} />, run: () => ui.moderate(node, "hide") });
  }
  if (!mine && node.status === "published" && !ui.store.reported.has(node.id)) {
    items.push({ label: "Signaler", icon: <FlagIcon size={18} />, run: () => ui.report(node) });
  }
  if (mine || user?.role === "admin") {
    items.push({ label: "Supprimer", icon: <TrashIcon size={18} />, danger: true, run: () => ui.remove(node) });
  }
  return items;
}

export function NodeMeta({ node }: { node: NodeDTO }) {
  return (
    <div className="node-meta">
      <Author user={node.author} />
      <time className="node-time" dateTime={new Date(node.createdAt).toISOString()} title={fullDate(node.createdAt)}>
        {timeAgo(node.createdAt)}
        {node.editedAt && node.status !== "deleted" ? " · modifié" : ""}
      </time>
    </div>
  );
}

export function NodeChips({ node }: { node: NodeDTO }) {
  const ui = useTopicUI();
  if (node.status === "published" && !node.featured && !ui.store.reported.has(node.id)) return null;
  return (
    <div className="node-chips">
      {node.featured && node.status === "published" && (
        <Chip kind="pink">
          <StarIcon size={14} filled /> Coup de cœur de Louloutic
        </Chip>
      )}
      {node.status === "pending" && <Chip kind="warn">En attente de validation</Chip>}
      {node.status === "hidden" && <Chip kind="danger">Masqué par la modération</Chip>}
      {ui.store.reported.has(node.id) && <Chip kind="plain">Signalé par toi</Chip>}
    </div>
  );
}

export function HeartButton({ node }: { node: NodeDTO }) {
  const ui = useTopicUI();
  const on = ui.store.hearts.has(node.id);
  const disabled = node.status !== "published";
  return (
    <button
      type="button"
      className={`heart ${on ? "heart-on" : ""}`}
      // Un bouton à bascule garde le même nom : seul son état « enfoncé » change.
      // Ce nom reprend le nombre affiché dans le bouton.
      aria-pressed={on}
      aria-label={`Soutenir ce texte, ${count(node.hearts, "soutien")}`}
      title={on ? "Retirer mon soutien" : "Soutenir ce texte"}
      disabled={disabled}
      onClick={() => ui.heart(node)}
    >
      <HeartIcon size={20} filled={on} />
      <span>{node.hearts}</span>
    </button>
  );
}
