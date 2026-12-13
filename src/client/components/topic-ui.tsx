/**
 * Ce qui est commun aux pages d'un sujet : l'éditeur de texte, les confirmations,
 * le signalement, et l'invitation à se connecter quand une action le demande.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { LIMITS } from "../../shared/limits";
import { excerpt, normalizeBody } from "../../shared/text";
import type { Anchor, NodeDTO } from "../../shared/types";
import { errorMessage } from "../lib/api";
import { clearDraft, readDraft, saveIntent, takeIntent, writeDraft } from "../lib/drafts";
import { loginHref, navigate, useLocation } from "../lib/router";
import { isStaff, useSession } from "../lib/session";
import { useToast } from "../lib/toast";
import type { TopicStore } from "../lib/topic-store";
import { Author, Button, ConfirmDialog, Dialog, LinkButton, Notice, TextArea } from "./ui";

export interface ComposeTarget {
  parent: NodeDTO | null;
  anchor: Anchor | null;
}

interface TopicUI {
  store: TopicStore;
  /** Ouvre l'éditeur pour une réflexion (parent vide) ou un rebond. */
  compose(target: ComposeTarget): void;
  edit(node: NodeDTO): void;
  remove(node: NodeDTO): void;
  report(node: NodeDTO): void;
  heart(node: NodeDTO): void;
  moderate(node: NodeDTO, action: "hide" | "publish" | "feature" | "unfeature"): void;
  /** Contribution à mettre en évidence un instant (celle qu'on vient de publier). */
  flashId: string | null;
  canWrite: boolean;
  /** Nombre de textes déjà affichés dans chaque liste, pour la retrouver telle quelle en revenant dessus. */
  pages: Map<string, number>;
}

const TopicUIContext = createContext<TopicUI | null>(null);

export function useTopicUI(): TopicUI {
  const value = useContext(TopicUIContext);
  if (!value) throw new Error("useTopicUI doit être utilisé dans une page de sujet");
  return value;
}

type Open =
  | { kind: "compose"; target: ComposeTarget }
  | { kind: "edit"; node: NodeDTO }
  | { kind: "remove"; node: NodeDTO }
  | { kind: "report"; node: NodeDTO }
  | { kind: "login"; reason: string }
  | null;

export function TopicUIProvider({ store, children }: { store: TopicStore; children: ReactNode }) {
  const { user } = useSession();
  const toast = useToast();
  const location = useLocation();
  const [open, setOpen] = useState<Open>(null);
  const [flashId, setFlashId] = useState<string | null>(null);
  const flashTimer = useRef<number | undefined>(undefined);
  const [pages] = useState(() => new Map<string, number>());

  const flash = useCallback((id: string) => {
    setFlashId(id);
    window.clearTimeout(flashTimer.current);
    flashTimer.current = window.setTimeout(() => setFlashId(null), 2600);
  }, []);
  useEffect(() => () => window.clearTimeout(flashTimer.current), []);

  const topicStatus = store.topic?.status;
  const canWrite = topicStatus === "open" || (topicStatus === "draft" && isStaff(user));

  // Au retour d'une connexion, on rouvre l'éditeur là où la personne s'était arrêtée.
  const phase = store.phase;
  useEffect(() => {
    if (!user || phase !== "ready") return;
    const intent = takeIntent(store.slug);
    if (!intent) return;
    const parent = intent.parentId ? (store.nodes.get(intent.parentId) ?? null) : null;
    if (intent.parentId && !parent) return;
    setOpen({ kind: "compose", target: { parent, anchor: intent.anchor } });
  }, [user, phase, store]);

  const value = useMemo<TopicUI>(() => {
    const needAccount = (reason: string, intent?: ComposeTarget): boolean => {
      if (user) return false;
      if (intent) saveIntent({ slug: store.slug, parentId: intent.parent?.id ?? null, anchor: intent.anchor });
      setOpen({ kind: "login", reason });
      return true;
    };
    return {
      store,
      flashId,
      canWrite,
      pages,
      compose(target) {
        if (needAccount("Pour participer, il te faut un compte. C'est gratuit et ça prend une minute.", target)) return;
        setOpen({ kind: "compose", target });
      },
      edit(node) {
        setOpen({ kind: "edit", node });
      },
      remove(node) {
        setOpen({ kind: "remove", node });
      },
      report(node) {
        if (needAccount("Connecte-toi pour signaler une contribution.")) return;
        setOpen({ kind: "report", node });
      },
      heart(node) {
        if (needAccount("Connecte-toi pour soutenir une contribution.")) return;
        store.heart(node.id, !store.hearts.has(node.id)).catch((error: unknown) => toast(errorMessage(error), "error"));
      },
      moderate(node, action) {
        store
          .moderate(node.id, action)
          .then(() => {
            const done = { hide: "Contribution masquée.", publish: "Contribution publiée.", feature: "Coup de cœur ajouté.", unfeature: "Coup de cœur retiré." };
            toast(done[action], "ok");
          })
          .catch((error: unknown) => toast(errorMessage(error), "error"));
      },
    };
  }, [store, user, flashId, canWrite, pages, toast]);

  return (
    <TopicUIContext.Provider value={value}>
      {children}
      {open?.kind === "compose" && (
        <Composer
          store={store}
          target={open.target}
          onClose={() => setOpen(null)}
          onDone={(node) => {
            const parentId = open.target.parent?.id ?? null;
            setOpen(null);
            flash(node.id);
            // Un rebond écrit depuis une liste n'apparaît pas sur la page en cours : on propose d'aller le voir.
            const parentPath = parentId ? `/sujet/${store.slug}/c/${parentId}` : null;
            const shownHere = parentPath === null || location.path === parentPath || location.path.endsWith("/arbre");
            toast(
              node.status === "pending" ? "C'est envoyé ! Ton texte sera visible après validation par l'équipe." : "C'est publié !",
              "ok",
              shownHere || !parentPath
                ? undefined
                : {
                    label: "Voir",
                    run: () => {
                      navigate(parentPath);
                      flash(node.id);
                    },
                  },
            );
          }}
        />
      )}
      {open?.kind === "edit" && (
        <Composer
          store={store}
          editing={open.node}
          target={{ parent: open.node.parentId ? (store.nodes.get(open.node.parentId) ?? null) : null, anchor: open.node.anchor }}
          onClose={() => setOpen(null)}
          onDone={(node) => {
            setOpen(null);
            flash(node.id);
            toast(node.status === "pending" ? "Modification envoyée. Elle sera visible après validation." : "Modification enregistrée.", "ok");
          }}
        />
      )}
      {open?.kind === "remove" && (
        <ConfirmDialog
          name="supprimer.txt"
          title="Supprimer ce texte ?"
          confirmLabel="Supprimer"
          danger
          onClose={() => setOpen(null)}
          onConfirm={async () => {
            try {
              await store.remove(open.node.id);
            } catch (error) {
              throw new Error(errorMessage(error));
            }
            toast("Texte supprimé.", "ok");
          }}
        >
          <p>
            {(store.tree().children.get(open.node.id)?.length ?? 0) > 0
              ? "Des personnes ont rebondi sur ce texte. Ton texte et ton pseudo seront retirés, mais leurs rebonds resteront en place."
              : "Cette suppression est définitive."}
          </p>
        </ConfirmDialog>
      )}
      {open?.kind === "report" && <ReportDialog store={store} node={open.node} onClose={() => setOpen(null)} />}
      {open?.kind === "login" && (
        <Dialog name="bienvenue.txt" title="Rejoins la discussion" onClose={() => setOpen(null)}>
          <p className="dialog-text">{open.reason}</p>
          <div className="dialog-actions">
            <LinkButton href={loginHref(location.full)} variant="secondary">
              J'ai déjà un compte
            </LinkButton>
            <LinkButton href={loginHref(location.full, "inscription")} variant="primary">
              Créer mon compte
            </LinkButton>
          </div>
        </Dialog>
      )}
    </TopicUIContext.Provider>
  );
}

/* ---- Éditeur ---- */

function draftKey(slug: string, target: ComposeTarget, editing?: NodeDTO): string {
  if (editing) return `${slug}:modif:${editing.id}`;
  const where = target.anchor ? `${target.anchor.start}-${target.anchor.end}` : "tout";
  return `${slug}:${target.parent?.id ?? "sujet"}:${where}`;
}

function Composer({
  store,
  target,
  editing,
  onClose,
  onDone,
}: {
  store: TopicStore;
  target: ComposeTarget;
  editing?: NodeDTO;
  onClose: () => void;
  onDone: (node: NodeDTO) => void;
}) {
  const { user } = useSession();
  const key = draftKey(store.slug, target, editing);
  const [text, setText] = useState(() => readDraft(key) || editing?.body || "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const area = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    const element = area.current;
    if (!element) return;
    element.focus();
    element.setSelectionRange(element.value.length, element.value.length);
  }, []);

  // Le brouillon est gardé à chaque frappe : fermer la fenêtre ne fait rien perdre.
  useEffect(() => {
    if (editing && text === editing.body) clearDraft(key);
    else writeDraft(key, text);
  }, [key, text, editing]);

  const length = normalizeBody(text).length;
  const tooLong = length > LIMITS.bodyMax;
  const empty = length < LIMITS.bodyMin;
  const premoderated = store.topic?.premoderated === true && !isStaff(user);

  const isRoot = target.parent === null;
  const title = editing
    ? "Modifier mon texte"
    : isRoot
      ? target.anchor
        ? "Réagir à ce passage"
        : "Proposer une réflexion"
      : target.anchor
        ? "Approfondir ce passage"
        : "Rebondir sur ce texte";
  const placeholder = isRoot
    ? "Qu'est-ce que ce sujet t'inspire ? Prends la place qu'il te faut."
    : target.anchor
      ? "Qu'est-ce que ce passage t'inspire ? Tu peux le nuancer, le contredire, le prolonger…"
      : "Que veux-tu ajouter à ce texte ?";

  const submit = async () => {
    if (busy || empty || tooLong) return;
    setBusy(true);
    setError(null);
    try {
      const node = editing
        ? await store.edit(editing.id, text)
        : await store.create({ body: text, parentId: target.parent?.id ?? null, anchor: target.anchor });
      clearDraft(key);
      onDone(node);
    } catch (caught) {
      setError(errorMessage(caught));
      setBusy(false);
    }
  };

  return (
    <Dialog name={isRoot ? "reflexion.txt" : "rebond.txt"} title={title} onClose={onClose} wide>
      {target.parent && (
        <div className="composer-context">
          <span className="composer-context-label">En réponse à</span>
          <Author user={target.parent.author} size={26} />
        </div>
      )}
      {target.anchor ? (
        <blockquote className="quote">{target.anchor.quote}</blockquote>
      ) : (
        target.parent && <p className="composer-parent">{excerpt(target.parent.body, 220)}</p>
      )}
      <TextArea
        ref={area}
        label="Ton texte"
        hideLabel
        value={text}
        placeholder={placeholder}
        rows={8}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
            event.preventDefault();
            void submit();
          }
        }}
      />
      <div className="composer-meta">
        <span className={tooLong ? "composer-count composer-count-over" : "composer-count"} aria-live="polite">
          {length} / {LIMITS.bodyMax}
        </span>
        <span>Ton brouillon est gardé sur cet appareil.</span>
      </div>
      {premoderated && <Notice kind="info">Sur ce sujet, chaque texte est relu par l'équipe avant d'être publié.</Notice>}
      {error && <Notice kind="error">{error}</Notice>}
      <div className="dialog-actions">
        <Button variant="ghost" onClick={onClose} disabled={busy}>
          Fermer
        </Button>
        <Button variant="primary" busy={busy} disabled={empty || tooLong} onClick={() => void submit()}>
          {editing ? "Enregistrer" : "Publier"}
        </Button>
      </div>
    </Dialog>
  );
}

/* ---- Signalement ---- */

function ReportDialog({ store, node, onClose }: { store: TopicStore; node: NodeDTO; onClose: () => void }) {
  const toast = useToast();
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const send = async () => {
    setBusy(true);
    setError(null);
    try {
      await store.report(node.id, reason);
      toast("Merci, ton signalement a été transmis à l'équipe.", "ok");
      onClose();
    } catch (caught) {
      setError(errorMessage(caught));
      setBusy(false);
    }
  };

  return (
    <Dialog name="signalement.txt" title="Signaler ce texte" onClose={onClose}>
      <p className="dialog-text">
        L'équipe de modération recevra ton signalement et regardera ce texte. Son auteur ne saura pas qu'il vient de toi.
      </p>
      <TextArea
        label="Qu'est-ce qui pose problème ? (facultatif)"
        value={reason}
        rows={3}
        maxLength={LIMITS.reasonMax}
        onChange={(event) => setReason(event.target.value)}
      />
      {error && <Notice kind="error">{error}</Notice>}
      <div className="dialog-actions">
        <Button variant="ghost" onClick={onClose} disabled={busy}>
          Annuler
        </Button>
        <Button variant="primary" busy={busy} onClick={() => void send()}>
          Envoyer le signalement
        </Button>
      </div>
    </Dialog>
  );
}
