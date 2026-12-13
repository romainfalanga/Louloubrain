/** Espace d'administration : sujets, modération, membres, réglages. */
import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { LIMITS } from "../../shared/limits";
import { normalizeBody, normalizeLine } from "../../shared/text";
import type {
  AdminOverview,
  AdminSettings,
  AdminUser,
  AdminUsersPage,
  QueueItem,
  RegistrationMode,
  ReportItem,
  Role,
  TopicDTO,
  TopicStatus,
} from "../../shared/types";
import { CheckIcon, EyeIcon, EyeOffIcon, LogoMark, PenIcon, PlusIcon, TrashIcon } from "../components/icons";
import { nodeHref } from "../components/NodeCard";
import {
  Author,
  Avatar,
  Button,
  Chip,
  ConfirmDialog,
  Dialog,
  EmptyState,
  Field,
  LinkButton,
  Menu,
  Notice,
  RoleBadge,
  Spinner,
  TextArea,
  WindowCard,
  type MenuItem,
} from "../components/ui";
import { api, errorMessage } from "../lib/api";
import { count, fullDate, longDate, quoted, timeAgo, typo } from "../lib/format";
import { Link, loginHref, navigate, useLocation } from "../lib/router";
import { isStaff, useSession } from "../lib/session";
import { useToast } from "../lib/toast";
import { useTitle } from "../lib/use-title";

type Tab = "sujets" | "moderation" | "membres" | "reglages";
const TAB_LABELS: Record<Tab, string> = {
  sujets: "Sujets",
  moderation: "Modération",
  membres: "Membres",
  reglages: "Réglages",
};

type Load<T> = { phase: "loading" } | { phase: "error"; message: string } | { phase: "ready"; data: T };

export default function Admin({ tab }: { tab: string | null }) {
  const { user, patchUser } = useSession();
  const location = useLocation();
  const [overview, setOverview] = useState<Load<AdminOverview>>({ phase: "loading" });
  useTitle("Administration");

  const userId = user?.id ?? null;
  const staff = isStaff(user);
  const here = location.full;
  useEffect(() => {
    if (!userId) navigate(loginHref(here), { replace: true });
  }, [userId, here]);

  const reloadOverview = useCallback(async () => {
    try {
      const data = await api.get<AdminOverview>("/api/admin/overview");
      setOverview({ phase: "ready", data });
      patchUser({ todo: data.stats.pending + data.stats.reports });
    } catch (error) {
      setOverview((previous) => (previous.phase === "ready" ? previous : { phase: "error", message: errorMessage(error) }));
    }
  }, [patchUser]);

  useEffect(() => {
    if (staff) void reloadOverview();
  }, [staff, reloadOverview]);

  if (!user) return null;
  if (!staff) {
    return (
      <div className="page">
        <EmptyState page face="(・_・ヾ" title="Cette page est réservée à l'équipe">
          <LinkButton href="/" variant="primary">
            Retourner à l'accueil
          </LinkButton>
        </EmptyState>
      </div>
    );
  }

  const tabs: Tab[] = user.role === "admin" ? ["sujets", "moderation", "membres", "reglages"] : ["moderation", "membres"];
  const active = tabs.find((candidate) => candidate === tab) ?? tabs[0]!;

  return (
    <div className="page admin-page">
      <header className="admin-head">
        <h1>Administration</h1>
        {overview.phase === "ready" && (
          <ul className="stat-row">
            <li>
              <strong>{overview.data.stats.users}</strong> {overview.data.stats.users > 1 ? "membres" : "membre"}
            </li>
            <li>
              <strong>{overview.data.stats.topics}</strong> {overview.data.stats.topics > 1 ? "sujets" : "sujet"}
            </li>
            <li>
              <strong>{overview.data.stats.contributions}</strong> {overview.data.stats.contributions > 1 ? "textes publiés" : "texte publié"}
            </li>
          </ul>
        )}
      </header>

      <nav className="tabs" aria-label="Rubriques de l'administration">
        {tabs.map((candidate) => (
          <Link
            key={candidate}
            href={`/admin/${candidate}`}
            className="tabs-item"
            aria-current={candidate === active ? "page" : undefined}
          >
            {TAB_LABELS[candidate]}
            {candidate === "moderation" && user.todo > 0 && (
              <span className="bubble" aria-label={`${user.todo} à traiter`}>
                {user.todo}
              </span>
            )}
          </Link>
        ))}
      </nav>

      {active === "sujets" && <TopicsTab />}
      {active === "moderation" && <ModerationTab overview={overview} reload={reloadOverview} />}
      {active === "membres" && <MembersTab />}
      {active === "reglages" && <SettingsTab />}
    </div>
  );
}

/* ====================================================================== */
/* Sujets                                                                 */
/* ====================================================================== */

const STATUS_LABELS: Record<TopicStatus, string> = { draft: "Brouillon", open: "Ouvert", closed: "Clos" };

function TopicsTab() {
  const location = useLocation();
  const toast = useToast();
  const [load, setLoad] = useState<Load<TopicDTO[]>>({ phase: "loading" });
  const [removing, setRemoving] = useState<TopicDTO | null>(null);

  const reload = useCallback(async () => {
    try {
      const data = await api.get<{ topics: TopicDTO[] }>("/api/topics");
      setLoad({ phase: "ready", data: data.topics });
    } catch (error) {
      setLoad({ phase: "error", message: errorMessage(error) });
    }
  }, []);
  useEffect(() => {
    void reload();
  }, [reload]);

  const editId = location.query.get("modifier");
  const creating = location.query.get("nouveau") === "1";

  if (creating) {
    return (
      <TopicForm
        key="nouveau"
        onCancel={() => navigate("/admin/sujets")}
        onSaved={(topic) => {
          toast(topic.status === "open" ? "Sujet créé et ouvert." : "Brouillon enregistré.", "ok");
          navigate(`/sujet/${topic.slug}`);
        }}
      />
    );
  }

  if (load.phase === "loading") return <Spinner label="Chargement des sujets" />;
  if (load.phase === "error") return <Notice kind="error">{load.message}</Notice>;

  if (editId) {
    const topic = load.data.find((candidate) => candidate.id === editId);
    if (!topic) {
      return (
        <EmptyState face="(・_・ヾ" title="Ce sujet n'existe plus">
          <LinkButton href="/admin/sujets" variant="primary">
            Retourner à la liste
          </LinkButton>
        </EmptyState>
      );
    }
    return (
      <TopicForm
        key={topic.id}
        topic={topic}
        onCancel={() => navigate("/admin/sujets")}
        onSaved={() => {
          toast("Sujet enregistré.", "ok");
          navigate("/admin/sujets");
          void reload();
        }}
      />
    );
  }

  const setStatus = async (topic: TopicDTO, status: TopicStatus) => {
    try {
      await api.patch(`/api/topics/${topic.id}`, { status });
      const done: Record<TopicStatus, string> = {
        open: "Le sujet est ouvert.",
        closed: "Le sujet est clos.",
        draft: "Le sujet est repassé en brouillon.",
      };
      toast(done[status], "ok");
      await reload();
    } catch (error) {
      toast(errorMessage(error), "error");
    }
  };

  return (
    <section className="section" aria-label="Sujets">
      <div className="section-head">
        <h2>Tous les sujets</h2>
        <LinkButton href="/admin/sujets?nouveau=1" variant="primary" small icon={<PlusIcon size={17} />}>
          Nouveau sujet
        </LinkButton>
      </div>
      {load.data.length === 0 ? (
        <EmptyState face="( ˶ˆᗜˆ˵ )" title="Aucun sujet pour le moment">
          <p>Crée ton premier sujet. Tu peux le garder en brouillon le temps de le préparer.</p>
          <LinkButton href="/admin/sujets?nouveau=1" variant="primary">
            Créer un sujet
          </LinkButton>
        </EmptyState>
      ) : (
        <ul className="admin-list">
          {load.data.map((topic) => {
            const items: MenuItem[] = [
              { label: "Modifier", icon: <PenIcon size={18} />, run: () => navigate(`/admin/sujets?modifier=${topic.id}`) },
            ];
            if (topic.status !== "draft") {
              items.push({ label: "Repasser en brouillon", icon: <EyeOffIcon size={18} />, run: () => void setStatus(topic, "draft") });
            }
            items.push({ label: "Supprimer", icon: <TrashIcon size={18} />, danger: true, run: () => setRemoving(topic) });
            return (
              <li key={topic.id} className="admin-row">
                <div className="admin-row-main">
                  <Link href={`/sujet/${topic.slug}`} className="admin-row-title">
                    {typo(topic.title)}
                  </Link>
                  <div className="admin-row-meta">
                    <Chip kind={topic.status === "open" ? "ok" : topic.status === "draft" ? "warn" : "plain"}>
                      {STATUS_LABELS[topic.status]}
                    </Chip>
                    {topic.premoderated && <Chip kind="plain">Textes relus avant publication</Chip>}
                    <span>
                      {count(topic.reflections, "réflexion")} · {count(topic.replies, "rebond")} · créé le {longDate(topic.createdAt)}
                    </span>
                  </div>
                </div>
                <div className="admin-row-actions">
                  {topic.status === "draft" && (
                    <Button small variant="primary" onClick={() => void setStatus(topic, "open")}>
                      Ouvrir le sujet
                    </Button>
                  )}
                  {topic.status === "open" && (
                    <Button small onClick={() => void setStatus(topic, "closed")}>
                      Clore
                    </Button>
                  )}
                  {topic.status === "closed" && (
                    <Button small onClick={() => void setStatus(topic, "open")}>
                      Rouvrir
                    </Button>
                  )}
                  <Menu label={`Autres actions pour « ${topic.title} »`} items={items} />
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {removing && (
        <ConfirmDialog
          name="supprimer.txt"
          title={`Supprimer « ${removing.title} » ?`}
          confirmLabel="Supprimer le sujet"
          danger
          onClose={() => setRemoving(null)}
          onConfirm={async () => {
            try {
              await api.delete(`/api/topics/${removing.id}`);
            } catch (error) {
              throw new Error(errorMessage(error));
            }
            toast("Sujet supprimé.", "ok");
            await reload();
          }}
        >
          <p>
            Le sujet et tous ses textes ({count(removing.reflections, "réflexion")}, {count(removing.replies, "rebond")}) seront
            supprimés définitivement.
          </p>
          <p>Pour arrêter la discussion sans rien effacer, tu peux plutôt clore le sujet.</p>
        </ConfirmDialog>
      )}
    </section>
  );
}

function TopicForm({ topic, onCancel, onSaved }: { topic?: TopicDTO; onCancel: () => void; onSaved: (topic: TopicDTO) => void }) {
  const [title, setTitle] = useState(topic?.title ?? "");
  const [intro, setIntro] = useState(topic?.intro ?? "");
  const [status, setStatus] = useState<TopicStatus>(topic?.status ?? "draft");
  const [premoderated, setPremoderated] = useState(topic?.premoderated ?? false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const choices: { value: TopicStatus; label: string; help: string }[] = [
    { value: "draft", label: "Brouillon", help: "Visible seulement par l'équipe, le temps de le préparer." },
    { value: "open", label: "Ouvert", help: "Tout le monde peut le lire. Les membres peuvent y écrire." },
  ];
  if (topic) choices.push({ value: "closed", label: "Clos", help: "Il reste lisible, mais n'accepte plus de nouveaux textes." });

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    if (normalizeLine(title).length < LIMITS.titleMin) {
      setError(`Le titre doit faire au moins ${LIMITS.titleMin} caractères.`);
      return;
    }
    if (normalizeBody(intro).length > LIMITS.introMax) {
      setError(`La présentation ne peut pas dépasser ${LIMITS.introMax} caractères.`);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const body = { title, intro, status, premoderated };
      const saved = topic ? await api.patch<TopicDTO>(`/api/topics/${topic.id}`, body) : await api.post<TopicDTO>("/api/topics", body);
      onSaved(saved);
    } catch (caught) {
      setError(errorMessage(caught));
      setBusy(false);
    }
  };

  return (
    <WindowCard name={topic ? "modifier-le-sujet.txt" : "nouveau-sujet.txt"}>
      <h2 className="card-title">{topic ? "Modifier le sujet" : "Nouveau sujet"}</h2>
      <form className="form" onSubmit={(event) => void submit(event)} noValidate>
        <Field
          label="Titre"
          name="title"
          value={title}
          maxLength={LIMITS.titleMax}
          onChange={(event) => setTitle(event.target.value)}
          hint="La question ou le thème, en une phrase."
          autoFocus={!topic}
          required
        />
        <TextArea
          label="Présentation"
          name="intro"
          value={intro}
          rows={9}
          maxLength={LIMITS.introMax}
          onChange={(event) => setIntro(event.target.value)}
          hint={
            topic && topic.reflections > 0
              ? "Les membres peuvent réagir à un passage précis de ce texte. Si tu le modifies, leurs réactions suivent le passage tant qu'il existe encore."
              : "Quelques lignes pour lancer la réflexion. Les membres pourront réagir à un passage précis de ce texte."
          }
        />
        <fieldset className="choices">
          <legend>Statut</legend>
          {choices.map((choice) => (
            <label key={choice.value} className="choice">
              <input type="radio" name="status" checked={status === choice.value} onChange={() => setStatus(choice.value)} />
              <span>
                <strong>{choice.label}</strong>
                <small>{choice.help}</small>
              </span>
            </label>
          ))}
        </fieldset>
        <label className="check">
          <input type="checkbox" checked={premoderated} onChange={(event) => setPremoderated(event.target.checked)} />
          <span>
            Relire chaque texte avant sa publication
            <small>Les textes des membres restent en attente tant que l'équipe ne les a pas validés.</small>
          </span>
        </label>
        {error && <Notice kind="error">{error}</Notice>}
        <div className="form-actions">
          <Button variant="ghost" onClick={onCancel} disabled={busy}>
            Annuler
          </Button>
          <Button type="submit" variant="primary" busy={busy}>
            {topic ? "Enregistrer" : status === "open" ? "Créer et ouvrir le sujet" : "Enregistrer le brouillon"}
          </Button>
        </div>
      </form>
    </WindowCard>
  );
}

/* ====================================================================== */
/* Modération                                                             */
/* ====================================================================== */

function ModerationTab({ overview, reload }: { overview: Load<AdminOverview>; reload: () => Promise<void> }) {
  const toast = useToast();
  const [busyId, setBusyId] = useState<string | null>(null);

  if (overview.phase === "loading") return <Spinner label="Chargement de la modération" />;
  if (overview.phase === "error") return <Notice kind="error">{overview.message}</Notice>;
  const { pending, reports, hidden } = overview.data;

  const act = async (id: string, request: () => Promise<unknown>, done: string) => {
    setBusyId(id);
    try {
      await request();
      toast(done, "ok");
      await reload();
    } catch (error) {
      toast(errorMessage(error), "error");
    }
    setBusyId(null);
  };
  const moderate = (id: string, action: "hide" | "publish", done: string) =>
    act(id, () => api.post(`/api/nodes/${id}/moderate`, { action }), done);

  return (
    <>
      <section className="section" aria-labelledby="attente-titre">
        <div className="section-head">
          <h2 id="attente-titre">En attente de validation ({pending.length})</h2>
        </div>
        {pending.length === 0 ? (
          <p className="quiet">Aucun texte n'attend de validation.</p>
        ) : (
          <div className="mod-list">
            {pending.map((item) => (
              <ModerationItem key={item.node.id} item={item}>
                <Button
                  small
                  variant="primary"
                  icon={<CheckIcon size={17} />}
                  busy={busyId === item.node.id}
                  onClick={() => void moderate(item.node.id, "publish", "Texte publié.")}
                >
                  Publier
                </Button>
                <Button
                  small
                  icon={<EyeOffIcon size={17} />}
                  disabled={busyId === item.node.id}
                  onClick={() => void moderate(item.node.id, "hide", "Texte masqué.")}
                >
                  Refuser
                </Button>
              </ModerationItem>
            ))}
          </div>
        )}
      </section>

      <section className="section" aria-labelledby="signalements-titre">
        <div className="section-head">
          <h2 id="signalements-titre">Signalements ({reports.length})</h2>
        </div>
        {reports.length === 0 ? (
          <p className="quiet">Aucun signalement à traiter.</p>
        ) : (
          <div className="mod-list">
            {reports.map((item) => (
              <ModerationItem key={item.node.id} item={item} reports={item.reports}>
                <Button
                  small
                  variant="danger"
                  icon={<EyeOffIcon size={17} />}
                  busy={busyId === item.node.id}
                  onClick={() => void moderate(item.node.id, "hide", "Texte masqué.")}
                >
                  Masquer le texte
                </Button>
                <Button
                  small
                  disabled={busyId === item.node.id}
                  onClick={() =>
                    void act(item.node.id, () => api.post(`/api/admin/reports/${item.node.id}/resolve`), "Signalement classé.")
                  }
                >
                  Classer sans suite
                </Button>
              </ModerationItem>
            ))}
          </div>
        )}
      </section>

      <section className="section" aria-labelledby="masques-titre">
        <div className="section-head">
          <h2 id="masques-titre">Textes masqués ({hidden.length})</h2>
        </div>
        {hidden.length === 0 ? (
          <p className="quiet">Aucun texte n'est masqué.</p>
        ) : (
          <div className="mod-list">
            {hidden.map((item) => (
              <ModerationItem key={item.node.id} item={item}>
                <Button
                  small
                  icon={<EyeIcon size={17} />}
                  busy={busyId === item.node.id}
                  onClick={() => void moderate(item.node.id, "publish", "Texte republié.")}
                >
                  Republier
                </Button>
              </ModerationItem>
            ))}
          </div>
        )}
      </section>
    </>
  );
}

function ModerationItem({
  item,
  reports,
  children,
}: {
  item: QueueItem;
  reports?: ReportItem["reports"];
  children: ReactNode;
}) {
  const { node, topic, parentExcerpt } = item;
  return (
    <article className="mod-item">
      <header className="mod-head">
        <Author user={node.author} size={30} />
        <time className="node-time" dateTime={new Date(node.createdAt).toISOString()} title={fullDate(node.createdAt)}>
          {timeAgo(node.createdAt)}
        </time>
      </header>
      <p className="mod-context">
        Dans le sujet <Link href={`/sujet/${topic.slug}`}>{typo(topic.title)}</Link>
        {parentExcerpt ? ` · en réponse à ${quoted(parentExcerpt)}` : ""}
      </p>
      {node.anchor && <blockquote className="quote quote-small">{node.anchor.quote}</blockquote>}
      <p className="mod-body">{node.body || "Texte supprimé par son auteur."}</p>
      {reports && (
        <ul className="mod-reports">
          {reports.map((report, index) => (
            <li key={index}>
              <strong>{report.pseudo}</strong> a signalé ce texte {timeAgo(report.createdAt)}
              {report.reason ? typo(` : ${quoted(report.reason)}`) : ", sans préciser pourquoi."}
            </li>
          ))}
        </ul>
      )}
      <footer className="mod-actions">
        {children}
        <LinkButton href={nodeHref(topic.slug, node.id)} variant="ghost" small>
          Voir dans le sujet
        </LinkButton>
      </footer>
    </article>
  );
}

/* ====================================================================== */
/* Membres                                                                */
/* ====================================================================== */

type MemberDialog =
  | { kind: "ban"; target: AdminUser }
  | { kind: "role"; target: AdminUser; role: Role }
  | { kind: "link"; pseudo: string; url: string }
  | null;

function MembersTab() {
  const { user } = useSession();
  const toast = useToast();
  const [query, setQuery] = useState("");
  const [page, setPage] = useState<AdminUsersPage | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [dialog, setDialog] = useState<MemberDialog>(null);
  const latest = useRef(0);
  const admin = user?.role === "admin";

  const fetchPage = useCallback(async (search: string, offset: number) => {
    const id = ++latest.current;
    setLoading(true);
    try {
      const data = await api.get<AdminUsersPage>(`/api/admin/users?q=${encodeURIComponent(search)}&offset=${offset}`);
      if (id !== latest.current) return; // une recherche plus récente est partie entre-temps
      setPage((previous) => {
        if (offset === 0 || !previous) return data;
        const known = new Set(previous.users.map((entry) => entry.id));
        return { total: data.total, users: [...previous.users, ...data.users.filter((entry) => !known.has(entry.id))] };
      });
      setError(null);
    } catch (caught) {
      if (id === latest.current) setError(errorMessage(caught));
    }
    if (id === latest.current) setLoading(false);
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => void fetchPage(query.trim(), 0), query ? 300 : 0);
    return () => window.clearTimeout(timer);
  }, [query, fetchPage]);

  const replace = (updated: AdminUser) =>
    setPage((previous) =>
      previous ? { ...previous, users: previous.users.map((entry) => (entry.id === updated.id ? updated : entry)) } : previous,
    );

  const update = async (target: AdminUser, change: { role?: Role; status?: "active" | "banned"; hideContent?: boolean }, done: string) => {
    try {
      replace(await api.patch<AdminUser>(`/api/admin/users/${target.id}`, change));
      toast(done, "ok");
    } catch (caught) {
      throw new Error(errorMessage(caught));
    }
  };

  const resetLink = async (target: AdminUser) => {
    try {
      const data = await api.post<{ token: string; pseudo: string }>(`/api/admin/users/${target.id}/reset-link`);
      setDialog({ kind: "link", pseudo: data.pseudo, url: `${window.location.origin}/reinitialisation#jeton=${data.token}` });
    } catch (caught) {
      toast(errorMessage(caught), "error");
    }
  };

  const menuFor = (target: AdminUser): MenuItem[] => {
    const items: MenuItem[] = [];
    if (!user || target.id === user.id) return items;
    const quick = (change: { role?: Role; status?: "active" | "banned" }, done: string) => () =>
      void update(target, change, done).catch((caught: unknown) => toast(caught instanceof Error ? caught.message : "Erreur", "error"));

    if (admin && target.status === "active") {
      if (target.role === "member") {
        items.push({ label: "Nommer à la modération", run: quick({ role: "moderator" }, `${target.pseudo} fait partie de la modération.`) });
      }
      if (target.role === "moderator") {
        items.push({ label: "Retirer de la modération", run: quick({ role: "member" }, `${target.pseudo} ne fait plus partie de l'équipe.`) });
      }
      if (target.role !== "admin") {
        items.push({ label: "Donner les droits d'administration", run: () => setDialog({ kind: "role", target, role: "admin" }) });
      } else {
        items.push({ label: "Retirer les droits d'administration", run: () => setDialog({ kind: "role", target, role: "member" }) });
      }
    }
    if (admin) items.push({ label: "Créer un lien de nouveau mot de passe", run: () => void resetLink(target) });
    if (target.status === "banned") {
      items.push({ label: "Rétablir le compte", run: quick({ status: "active" }, `Le compte de ${target.pseudo} est rétabli.`) });
    } else if (target.role === "member" || (admin && target.role === "moderator")) {
      items.push({ label: "Suspendre le compte", danger: true, run: () => setDialog({ kind: "ban", target }) });
    }
    return items;
  };

  return (
    <section className="section" aria-label="Membres">
      <div className="section-head">
        <h2>Membres{page && !query.trim() ? ` (${page.total})` : ""}</h2>
      </div>
      <Field
        label="Chercher un membre"
        type="search"
        name="q"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        placeholder={admin ? "Pseudo ou adresse e-mail" : "Pseudo"}
        autoComplete="off"
      />
      {error && <Notice kind="error">{error}</Notice>}
      {!page && loading && <Spinner label="Chargement des membres" />}
      {page && page.users.length === 0 && <p className="quiet">Aucun membre ne correspond à cette recherche.</p>}
      {page && page.users.length > 0 && (
        <ul className="admin-list">
          {page.users.map((entry) => (
            <li key={entry.id} className="admin-row">
              <div className="member-id">
                <Avatar pseudo={entry.pseudo} size={42} />
                <div className="admin-row-main">
                  <span className="admin-row-title">
                    {entry.pseudo} <RoleBadge role={entry.role} />
                    {entry.id === user?.id && <span className="quiet"> (toi)</span>}
                  </span>
                  <div className="admin-row-meta">
                    {entry.status === "banned" && <Chip kind="danger">Compte suspendu</Chip>}
                    <span>
                      {entry.email ? `${entry.email} · ` : ""}
                      compte créé le {longDate(entry.createdAt)} · {count(entry.contributions, "texte")}
                      {entry.lastSeenAt ? ` · dernière visite ${timeAgo(entry.lastSeenAt)}` : ""}
                    </span>
                  </div>
                </div>
              </div>
              <div className="admin-row-actions">
                <Menu label={`Actions pour ${entry.pseudo}`} items={menuFor(entry)} />
              </div>
            </li>
          ))}
        </ul>
      )}
      {page && !query.trim() && page.users.length < page.total && (
        <div className="more">
          <Button busy={loading} onClick={() => void fetchPage("", page.users.length)}>
            Afficher plus de membres
          </Button>
        </div>
      )}

      {dialog?.kind === "ban" && (
        <BanDialog
          target={dialog.target}
          onClose={() => setDialog(null)}
          onConfirm={(hideContent) =>
            update(dialog.target, { status: "banned", hideContent }, `Le compte de ${dialog.target.pseudo} est suspendu.`)
          }
        />
      )}
      {dialog?.kind === "role" && (
        <ConfirmDialog
          name="equipe.txt"
          title={
            dialog.role === "admin"
              ? `Donner les droits d'administration à ${dialog.target.pseudo} ?`
              : `Retirer les droits d'administration à ${dialog.target.pseudo} ?`
          }
          confirmLabel={dialog.role === "admin" ? "Donner les droits" : "Retirer les droits"}
          danger={dialog.role !== "admin"}
          onClose={() => setDialog(null)}
          onConfirm={() =>
            update(
              dialog.target,
              { role: dialog.role },
              dialog.role === "admin"
                ? `${dialog.target.pseudo} fait partie de l'administration.`
                : `${dialog.target.pseudo} n'a plus les droits d'administration.`,
            )
          }
        >
          {dialog.role === "admin" ? (
            <p>
              Cette personne pourra créer et supprimer des sujets, nommer ou retirer des membres de l'équipe et modifier les
              réglages du site.
            </p>
          ) : (
            <p>Cette personne redeviendra un membre comme les autres.</p>
          )}
        </ConfirmDialog>
      )}
      {dialog?.kind === "link" && <ResetLinkDialog pseudo={dialog.pseudo} url={dialog.url} onClose={() => setDialog(null)} />}
    </section>
  );
}

function BanDialog({
  target,
  onClose,
  onConfirm,
}: {
  target: AdminUser;
  onClose: () => void;
  onConfirm: (hideContent: boolean) => Promise<void>;
}) {
  const [hideContent, setHideContent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <Dialog name="suspendre.txt" title={`Suspendre le compte de ${target.pseudo} ?`} onClose={onClose}>
      <p className="dialog-text">
        Cette personne sera déconnectée et ne pourra plus se connecter ni écrire. Tu pourras rétablir son compte plus tard.
      </p>
      <label className="check">
        <input type="checkbox" checked={hideContent} onChange={(event) => setHideContent(event.target.checked)} />
        <span>
          Masquer aussi tous ses textes
          <small>Les rebonds écrits sous ses textes ne seront plus visibles non plus.</small>
        </span>
      </label>
      {error && <Notice kind="error">{error}</Notice>}
      <div className="dialog-actions">
        <Button variant="ghost" onClick={onClose} disabled={busy}>
          Annuler
        </Button>
        <Button
          variant="danger"
          busy={busy}
          onClick={async () => {
            setBusy(true);
            setError(null);
            try {
              await onConfirm(hideContent);
              onClose();
            } catch (caught) {
              setError(caught instanceof Error ? caught.message : "Une erreur est survenue.");
              setBusy(false);
            }
          }}
        >
          Suspendre
        </Button>
      </div>
    </Dialog>
  );
}

function ResetLinkDialog({ pseudo, url, onClose }: { pseudo: string; url: string; onClose: () => void }) {
  const toast = useToast();
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      toast("Lien copié.", "ok");
    } catch {
      toast("Impossible de copier le lien. Sélectionne-le et copie-le à la main.", "error");
    }
  };
  return (
    <Dialog name="lien.txt" title={`Lien de nouveau mot de passe pour ${pseudo}`} onClose={onClose}>
      <p className="dialog-text">
        Envoie ce lien en privé à {pseudo}. Il fonctionne une seule fois, pendant 48 heures. Assure-toi d'abord que la demande
        vient bien de cette personne. Ce lien donne accès à son compte.
      </p>
      <Field label="Lien à transmettre" value={url} readOnly onFocus={(event) => event.target.select()} />
      <div className="dialog-actions">
        <Button variant="ghost" onClick={onClose}>
          Fermer
        </Button>
        <Button variant="primary" onClick={() => void copy()}>
          Copier le lien
        </Button>
      </div>
    </Dialog>
  );
}

/* ====================================================================== */
/* Réglages                                                               */
/* ====================================================================== */

const REGISTRATION_CHOICES: { value: RegistrationMode; label: string; help: string }[] = [
  { value: "open", label: "Ouvertes", help: "Tout le monde peut créer un compte." },
  { value: "code", label: "Avec un code d'accès", help: "Il faut connaître le code que tu donnes à ta communauté." },
  { value: "closed", label: "Fermées", help: "Personne ne peut créer de compte pour le moment." },
];

function SettingsTab() {
  const { patchSite } = useSession();
  const toast = useToast();
  const [settings, setSettings] = useState<AdminSettings | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api
      .get<AdminSettings>("/api/admin/settings")
      .then(setSettings)
      .catch((caught: unknown) => setLoadError(errorMessage(caught)));
  }, []);

  if (loadError) return <Notice kind="error">{loadError}</Notice>;
  if (!settings) return <Spinner label="Chargement des réglages" />;

  const setLink = (key: keyof AdminSettings["links"], value: string) =>
    setSettings({ ...settings, links: { ...settings.links, [key]: value } });

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const saved = await api.put<AdminSettings>("/api/admin/settings", settings);
      setSettings(saved);
      patchSite({ registration: saved.registration, links: saved.links });
      toast("Réglages enregistrés.", "ok");
    } catch (caught) {
      setError(errorMessage(caught));
    }
    setBusy(false);
  };

  return (
    <div className="settings">
      <AvatarCard />
      <WindowCard name="reglages.txt">
        <form className="form" onSubmit={(event) => void submit(event)} noValidate>
          <h2 className="card-title">Inscriptions</h2>
          <fieldset className="choices">
            <legend className="sr-only">Inscriptions</legend>
            {REGISTRATION_CHOICES.map((choice) => (
              <label key={choice.value} className="choice">
                <input
                  type="radio"
                  name="registration"
                  checked={settings.registration === choice.value}
                  onChange={() => setSettings({ ...settings, registration: choice.value })}
                />
                <span>
                  <strong>{choice.label}</strong>
                  <small>{choice.help}</small>
                </span>
              </label>
            ))}
          </fieldset>
          {settings.registration === "code" && (
            <Field
              label="Code d'accès"
              name="accessCode"
              value={settings.accessCode}
              maxLength={64}
              autoComplete="off"
              onChange={(event) => setSettings({ ...settings, accessCode: event.target.value })}
              hint="Au moins 4 caractères. Les majuscules et les minuscules ne comptent pas."
            />
          )}

          <h2 className="card-title">Liens affichés en bas du site</h2>
          <Field
            label="Twitch"
            type="url"
            inputMode="url"
            value={settings.links.twitch}
            onChange={(event) => setLink("twitch", event.target.value)}
            placeholder="https://www.twitch.tv/…"
          />
          <Field
            label="Discord"
            type="url"
            inputMode="url"
            value={settings.links.discord}
            onChange={(event) => setLink("discord", event.target.value)}
            placeholder="https://discord.gg/…"
            hint="Ce lien est aussi proposé aux personnes qui ont oublié leur mot de passe."
          />
          <Field
            label="Linktree"
            type="url"
            inputMode="url"
            value={settings.links.linktree}
            onChange={(event) => setLink("linktree", event.target.value)}
            placeholder="https://linktr.ee/…"
          />
          {error && <Notice kind="error">{error}</Notice>}
          <div className="form-actions">
            <Button type="submit" variant="primary" busy={busy}>
              Enregistrer les réglages
            </Button>
          </div>
        </form>
      </WindowCard>
    </div>
  );
}

/* ---- Image de profil affichée dans l'en-tête du site ---- */

const AVATAR_SIZE = 256;

function canvasBlob(canvas: HTMLCanvasElement, type: string): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob(resolve, type, 0.9));
}

/** Recadre l'image en carré, la réduit, et la renvoie encodée en base64. */
async function prepareAvatar(file: File): Promise<string> {
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const canvas = document.createElement("canvas");
    canvas.width = AVATAR_SIZE;
    canvas.height = AVATAR_SIZE;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("canvas");
    const side = Math.min(image.naturalWidth, image.naturalHeight);
    context.imageSmoothingQuality = "high";
    context.drawImage(
      image,
      (image.naturalWidth - side) / 2,
      (image.naturalHeight - side) / 2,
      side,
      side,
      0,
      0,
      AVATAR_SIZE,
      AVATAR_SIZE,
    );
    let blob = await canvasBlob(canvas, "image/webp");
    if (!blob || blob.type !== "image/webp") {
      // Navigateur sans WebP : on passe au JPEG, qui n'a pas de transparence, donc sur fond blanc.
      context.globalCompositeOperation = "destination-over";
      context.fillStyle = "#ffffff";
      context.fillRect(0, 0, AVATAR_SIZE, AVATAR_SIZE);
      blob = await canvasBlob(canvas, "image/jpeg");
    }
    if (!blob) throw new Error("encodage");
    const bytes = new Uint8Array(await blob.arrayBuffer());
    let binary = "";
    for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return btoa(binary);
  } finally {
    URL.revokeObjectURL(url);
  }
}

function AvatarCard() {
  const { site, patchSite } = useSession();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  const upload = async (file: File | undefined) => {
    if (!file) return;
    setBusy(true);
    try {
      let data: string;
      try {
        data = await prepareAvatar(file);
      } catch {
        toast("Cette image est illisible. Essaie avec un fichier PNG ou JPEG.", "error");
        return;
      }
      const result = await api.put<{ avatarUrl: string }>("/api/admin/avatar", { data });
      patchSite({ avatarUrl: result.avatarUrl });
      toast("Image de profil enregistrée.", "ok");
    } catch (caught) {
      toast(errorMessage(caught), "error");
    } finally {
      setBusy(false);
      if (input.current) input.current.value = "";
    }
  };

  const clear = async () => {
    setBusy(true);
    try {
      const result = await api.delete<{ avatarUrl: string }>("/api/admin/avatar");
      patchSite({ avatarUrl: result.avatarUrl });
      toast("Image de profil retirée.", "ok");
    } catch (caught) {
      toast(errorMessage(caught), "error");
    }
    setBusy(false);
  };

  return (
    <WindowCard name="image-de-profil.txt">
      <h2 className="card-title">Image de profil du site</h2>
      <div className="avatar-edit">
        {site.avatarUrl ? (
          <img className="avatar-preview" src={site.avatarUrl} alt="Image de profil actuelle" width={96} height={96} />
        ) : (
          <span className="avatar-preview avatar-preview-empty">
            <LogoMark size={96} />
          </span>
        )}
        <div className="avatar-edit-body">
          <p className="card-text">
            Elle s'affiche en haut de chaque page, à côté du nom du site. Tu peux y mettre ta photo de profil Twitch. Sans
            image, le site affiche son petit nuage.
          </p>
          <div className="form-actions form-actions-start">
            <input
              ref={input}
              className="sr-only"
              type="file"
              accept="image/png,image/jpeg,image/webp"
              tabIndex={-1}
              aria-hidden="true"
              onChange={(event) => void upload(event.target.files?.[0])}
            />
            <Button variant="primary" small busy={busy} onClick={() => input.current?.click()}>
              {site.avatarUrl ? "Changer l'image" : "Choisir une image"}
            </Button>
            {site.avatarUrl && (
              <Button small variant="soft" disabled={busy} onClick={() => void clear()}>
                Retirer l'image
              </Button>
            )}
          </div>
        </div>
      </div>
    </WindowCard>
  );
}
