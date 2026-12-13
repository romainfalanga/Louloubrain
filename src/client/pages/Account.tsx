/** Mon compte : les rebonds reçus, mes textes, mon mot de passe. */
import { useEffect, useRef, useState, type FormEvent } from "react";
import type { MyActivity, NodeStatus, SessionDTO } from "../../shared/types";
import { passwordProblem } from "../../shared/validation";
import { BranchIcon } from "../components/icons";
import { nodeHref } from "../components/NodeCard";
import {
  Author,
  Avatar,
  Button,
  Chip,
  Dialog,
  EmptyState,
  LinkButton,
  Notice,
  PasswordField,
  RoleBadge,
  Segmented,
  Spinner,
  WindowCard,
} from "../components/ui";
import { api, errorMessage } from "../lib/api";
import { count, fullDate, longDate, quoted, timeAgo, typo } from "../lib/format";
import { deriveKey } from "../lib/kdf";
import { Link, loginHref, navigate } from "../lib/router";
import { isStaff, useSession } from "../lib/session";
import { useToast } from "../lib/toast";
import { useTitle } from "../lib/use-title";

type Tab = "recus" | "textes" | "reglages";
type Load = { phase: "loading" } | { phase: "error"; message: string } | { phase: "ready"; data: MyActivity };

export function Account() {
  const { user, setSession, patchUser } = useSession();
  const toast = useToast();
  const [tab, setTab] = useState<Tab>("recus");
  const [load, setLoad] = useState<Load>({ phase: "loading" });
  const [leaving, setLeaving] = useState(false);
  useTitle("Mon compte");

  const userId = user?.id ?? null;
  const unread = useRef(0);
  unread.current = user?.unread ?? 0;
  useEffect(() => {
    if (!userId) {
      navigate(loginHref("/compte"), { replace: true });
      return;
    }
    let cancelled = false;
    api
      .get<MyActivity>("/api/me/activity")
      .then((data) => {
        if (cancelled) return;
        setLoad({ phase: "ready", data });
        // La liste est affichée : on dit au serveur jusqu'où elle a été vue, et la pastille se met à jour.
        // Les marques « Nouveau » restent en place tant que la personne est sur la page.
        if (unread.current > 0 || data.received.some((item) => item.fresh)) {
          api
            .post<{ unread: number }>("/api/me/activity/seen", { until: data.seenUntil })
            .then((seen) => patchUser({ unread: seen.unread }))
            .catch(() => undefined); // sans gravité : la pastille sera juste au prochain passage
        }
      })
      .catch((error: unknown) => {
        if (!cancelled) setLoad({ phase: "error", message: errorMessage(error) });
      });
    return () => {
      cancelled = true;
    };
  }, [userId, patchUser]);

  if (!user) return null;

  const logout = async () => {
    setLeaving(true);
    try {
      const session = await api.post<SessionDTO>("/api/auth/logout");
      navigate("/");
      setSession(session);
    } catch (error) {
      toast(errorMessage(error), "error");
      setLeaving(false);
    }
  };

  const received = load.phase === "ready" ? load.data.received : [];
  const fresh = received.filter((item) => item.fresh).length;

  return (
    <div className="page account-page">
      <WindowCard name="mon-compte.txt" className="account-head">
        <div className="account-id">
          <Avatar pseudo={user.pseudo} size={68} />
          <div className="account-who">
            <h1 className="account-name">
              {user.pseudo} <RoleBadge role={user.role} />
            </h1>
            <p className="account-meta">Membre depuis le {longDate(user.createdAt)}</p>
            <p className="account-meta">{user.email} (visible seulement par toi)</p>
          </div>
        </div>
        <div className="account-actions">
          {isStaff(user) && (
            <LinkButton href="/admin" small>
              Espace d'administration
            </LinkButton>
          )}
          <Button small variant="soft" busy={leaving} onClick={() => void logout()}>
            Me déconnecter
          </Button>
        </div>
      </WindowCard>

      <Segmented<Tab>
        label="Rubriques de mon compte"
        value={tab}
        onChange={setTab}
        options={[
          { value: "recus", label: fresh > 0 ? `Rebonds reçus (${fresh})` : "Rebonds reçus" },
          { value: "textes", label: "Mes textes" },
          { value: "reglages", label: "Réglages" },
        ]}
      />

      {tab !== "reglages" && load.phase === "loading" && <Spinner />}
      {tab !== "reglages" && load.phase === "error" && <Notice kind="error">{load.message}</Notice>}

      {tab === "recus" && load.phase === "ready" && (
        <section className="section" aria-label="Rebonds reçus">
          {received.length === 0 ? (
            <EmptyState face="( ´ ▽ ` )ﾉ" title="Personne n'a encore rebondi sur tes textes">
              <p>Dès que quelqu'un prolongera une de tes idées, tu le verras ici.</p>
              <LinkButton href="/" variant="primary">
                Voir les sujets
              </LinkButton>
            </EmptyState>
          ) : (
            <ul className="activity-list">
              {received.map((item) => (
                <li key={item.id}>
                  <Link href={nodeHref(item.topic.slug, item.id)} className={`activity-item ${item.fresh ? "activity-fresh" : ""}`}>
                    <span className="activity-top">
                      <Author user={item.author} size={28} />
                      {item.fresh && <Chip kind="pink">Nouveau</Chip>}
                      <time className="node-time" dateTime={new Date(item.createdAt).toISOString()} title={fullDate(item.createdAt)}>
                        {timeAgo(item.createdAt)}
                      </time>
                    </span>
                    {item.quote && <span className="quote quote-small">{item.quote}</span>}
                    <span className="activity-text">{item.excerpt}</span>
                    <span className="activity-context">
                      En réponse à ton texte {quoted(item.myExcerpt)}, dans le sujet {quoted(item.topic.title)}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {tab === "textes" && load.phase === "ready" && (
        <section className="section" aria-label="Mes textes">
          {load.data.contributions.length === 0 ? (
            <EmptyState face="(๑•̀ㅂ•́)و" title="Tu n'as encore rien écrit">
              <p>Choisis un sujet et partage ta première réflexion.</p>
              <LinkButton href="/" variant="primary">
                Voir les sujets
              </LinkButton>
            </EmptyState>
          ) : (
            <ul className="activity-list">
              {load.data.contributions.map((item) => (
                <li key={item.id}>
                  <Link href={nodeHref(item.topic.slug, item.id)} className="activity-item">
                    <span className="activity-top">
                      <StatusChip status={item.status} />
                      <time className="node-time" dateTime={new Date(item.createdAt).toISOString()} title={fullDate(item.createdAt)}>
                        {timeAgo(item.createdAt)}
                      </time>
                    </span>
                    <span className="activity-text">{item.excerpt || "Texte supprimé"}</span>
                    <span className="activity-context">
                      <BranchIcon size={16} /> {count(item.rebounds, "rebond")} · {typo(item.topic.title)}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {tab === "reglages" && <Settings />}
    </div>
  );
}

function StatusChip({ status }: { status: NodeStatus }) {
  if (status === "pending") return <Chip kind="warn">En attente de validation</Chip>;
  if (status === "hidden") return <Chip kind="danger">Masqué par la modération</Chip>;
  if (status === "deleted") return <Chip kind="plain">Supprimé</Chip>;
  return <Chip kind="ok">Publié</Chip>;
}

/* ---- Réglages : mot de passe et suppression du compte ---- */

function Settings() {
  const { user } = useSession();
  const toast = useToast();
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<{ next?: string; confirm?: string; form?: string }>({});
  const [deleting, setDeleting] = useState(false);

  if (!user) return null;

  const changePassword = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    const found = {
      next: passwordProblem(next) ?? undefined,
      confirm: next === confirm ? undefined : "Les deux mots de passe ne sont pas identiques.",
      form: current ? undefined : "Saisis ton mot de passe actuel.",
    };
    setErrors(found);
    if (found.next || found.confirm || found.form) return;
    setBusy(true);
    try {
      const [currentKey, newKey] = await Promise.all([deriveKey(user.email, current), deriveKey(user.email, next)]);
      await api.post("/api/auth/password", { currentKey, newKey });
      setCurrent("");
      setNext("");
      setConfirm("");
      toast("Mot de passe modifié. Tes autres appareils ont été déconnectés.", "ok");
    } catch (caught) {
      setErrors({ form: errorMessage(caught) });
    }
    setBusy(false);
  };

  return (
    <div className="settings">
      <WindowCard name="mot-de-passe.txt">
        <h2 className="card-title">Changer mon mot de passe</h2>
        <form className="form" onSubmit={(event) => void changePassword(event)} noValidate>
          <input type="text" name="email" autoComplete="username" value={user.email} readOnly hidden />
          <PasswordField
            label="Mot de passe actuel"
            name="current"
            autoComplete="current-password"
            value={current}
            onChange={(event) => setCurrent(event.target.value)}
            required
          />
          <PasswordField
            label="Nouveau mot de passe"
            name="new"
            autoComplete="new-password"
            value={next}
            onChange={(event) => setNext(event.target.value)}
            error={errors.next}
            required
          />
          <PasswordField
            label="Confirme le nouveau mot de passe"
            name="confirm"
            autoComplete="new-password"
            value={confirm}
            onChange={(event) => setConfirm(event.target.value)}
            error={errors.confirm}
            required
          />
          {errors.form && <Notice kind="error">{errors.form}</Notice>}
          <Button type="submit" variant="primary" busy={busy}>
            Enregistrer
          </Button>
        </form>
      </WindowCard>

      <WindowCard name="supprimer.txt">
        <h2 className="card-title">Supprimer mon compte</h2>
        <p className="card-text">
          Ton compte et tes textes seront supprimés. Si d'autres personnes ont rebondi sur un de tes textes, il sera vidé et ton
          pseudo retiré, pour que leurs rebonds restent en place.
        </p>
        <div className="form">
          <Button variant="danger" onClick={() => setDeleting(true)}>
            Supprimer mon compte
          </Button>
        </div>
      </WindowCard>

      {deleting && <DeleteAccountDialog onClose={() => setDeleting(false)} />}
    </div>
  );
}

function DeleteAccountDialog({ onClose }: { onClose: () => void }) {
  const { user, site, setSession } = useSession();
  const toast = useToast();
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!user) return null;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    if (!password) {
      setError("Saisis ton mot de passe pour confirmer.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const key = await deriveKey(user.email, password);
      await api.post("/api/auth/delete", { key });
      navigate("/");
      setSession({ user: null, site });
      toast("Ton compte a été supprimé.", "ok");
    } catch (caught) {
      setError(errorMessage(caught));
      setBusy(false);
    }
  };

  return (
    <Dialog name="supprimer.txt" title="Supprimer mon compte ?" onClose={onClose}>
      <p className="dialog-text">Cette suppression est définitive. Saisis ton mot de passe pour la confirmer.</p>
      <form className="form" onSubmit={(event) => void submit(event)} noValidate>
        <PasswordField
          label="Mot de passe"
          name="password"
          autoComplete="current-password"
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          required
        />
        {error && <Notice kind="error">{error}</Notice>}
        <div className="dialog-actions">
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            Annuler
          </Button>
          <Button type="submit" variant="danger" busy={busy}>
            Supprimer définitivement
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
