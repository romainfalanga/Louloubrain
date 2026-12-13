/** Connexion, inscription, installation du compte administrateur, choix d'un nouveau mot de passe. */
import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import type { SessionDTO } from "../../shared/types";
import { LIMITS } from "../../shared/limits";
import { emailProblem, passwordProblem, pseudoProblem } from "../../shared/validation";
import { Button, EmptyState, Field, LinkButton, Notice, PasswordField, Spinner, WindowCard } from "../components/ui";
import { api, errorMessage } from "../lib/api";
import { deriveKey } from "../lib/kdf";
import { Link, navigate, safeReturn, useLocation } from "../lib/router";
import { useSession } from "../lib/session";
import { useTitle } from "../lib/use-title";

const PASSWORD_HINT = `${LIMITS.passwordMin} caractères au minimum. Une phrase de plusieurs mots fait un très bon mot de passe.`;

/** Lit un paramètre placé après le # de l'adresse. Ce qui suit le # n'est jamais envoyé au serveur. */
function hashParam(name: string): string {
  for (const part of window.location.hash.replace(/^#/, "").split("&")) {
    const [key, ...rest] = part.split("=");
    if (key !== name) continue;
    try {
      return decodeURIComponent(rest.join("="));
    } catch {
      return "";
    }
  }
  return "";
}

function AuthPage({ name, title, children }: { name: string; title: string; children: ReactNode }) {
  return (
    <div className="page auth-page">
      <WindowCard name={name} className="auth-card">
        <h1 className="auth-title">{title}</h1>
        {children}
      </WindowCard>
    </div>
  );
}

/** Une fois connectée, la personne retourne à la page d'où elle venait. */
function useReturnWhenSignedIn(): string {
  const { user } = useSession();
  const location = useLocation();
  const back = safeReturn(location.query.get("retour"));
  useEffect(() => {
    if (user) navigate(back, { replace: true });
  }, [user, back]);
  return back;
}

function withReturn(page: string, back: string): string {
  return back === "/" ? page : `${page}?retour=${encodeURIComponent(back)}`;
}

/* ---- Connexion ---- */

export function Login() {
  const { site, setSession } = useSession();
  const back = useReturnWhenSignedIn();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useTitle("Connexion");

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    const problem = emailProblem(email);
    if (problem || !password) {
      setError(problem ?? "Saisis ton mot de passe.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const key = await deriveKey(email, password);
      setSession(await api.post<SessionDTO>("/api/auth/login", { email: email.trim(), key }));
    } catch (caught) {
      setError(errorMessage(caught));
      setBusy(false);
    }
  };

  return (
    <AuthPage name="connexion.txt" title="Bon retour parmi nous !">
      <form className="form" onSubmit={(event) => void submit(event)} noValidate>
        <Field
          label="Adresse e-mail"
          type="email"
          name="email"
          autoComplete="username"
          inputMode="email"
          value={email}
          onChange={(event) => setEmail(event.target.value)}
          required
        />
        <PasswordField
          label="Mot de passe"
          name="password"
          autoComplete="current-password"
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          required
        />
        {error && <Notice kind="error">{error}</Notice>}
        <Button type="submit" variant="primary" busy={busy}>
          Me connecter
        </Button>
      </form>
      <details className="auth-help">
        <summary>Mot de passe oublié ?</summary>
        <p>
          Le site n'envoie pas d'e-mail. Écris à Louloutic ou à son équipe
          {site.links.discord ? (
            <>
              {" "}
              sur{" "}
              <a href={site.links.discord} target="_blank" rel="noopener noreferrer">
                son Discord
              </a>
            </>
          ) : null}
          . Tu recevras en privé un lien pour choisir un nouveau mot de passe.
        </p>
      </details>
      {site.registration !== "closed" && (
        <div className="auth-other">
          <p>Pas encore de compte ?</p>
          <LinkButton href={withReturn("/inscription", back)} variant="soft" className="auth-other-btn">
            Créer mon compte
          </LinkButton>
        </div>
      )}
    </AuthPage>
  );
}

/* ---- Inscription ---- */

export function Register() {
  const { site, setSession } = useSession();
  const back = useReturnWhenSignedIn();
  const [pseudo, setPseudo] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [agreed, setAgreed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<{ pseudo?: string; email?: string; password?: string; form?: string }>({});
  useTitle("Créer mon compte");

  if (site.registration === "closed") {
    return (
      <AuthPage name="inscription.txt" title="Les inscriptions sont fermées">
        <p className="auth-text">Il n'est pas possible de créer un compte pour le moment. Reviens un peu plus tard !</p>
        <p className="auth-switch">
          Tu as déjà un compte ? <Link href={withReturn("/connexion", back)}>Me connecter</Link>
        </p>
      </AuthPage>
    );
  }

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    const found = {
      pseudo: pseudoProblem(pseudo) ?? undefined,
      email: emailProblem(email) ?? undefined,
      password: passwordProblem(password) ?? undefined,
      form:
        site.registration === "code" && !code.trim()
          ? "Saisis le code d'accès donné par Louloutic."
          : !agreed
            ? "Coche la case pour accepter la charte."
            : undefined,
    };
    setErrors(found);
    if (found.pseudo || found.email || found.password || found.form) return;
    setBusy(true);
    try {
      const key = await deriveKey(email, password);
      setSession(
        await api.post<SessionDTO>("/api/auth/register", { pseudo: pseudo.trim(), email: email.trim(), key, code: code.trim() }),
      );
    } catch (caught) {
      setErrors({ form: errorMessage(caught) });
      setBusy(false);
    }
  };

  return (
    <AuthPage name="inscription.txt" title="Bienvenue !">
      <p className="auth-text">Un pseudo, une adresse e-mail, un mot de passe, et tu peux participer.</p>
      <form className="form" onSubmit={(event) => void submit(event)} noValidate>
        <Field
          label="Pseudo"
          name="pseudo"
          autoComplete="nickname"
          maxLength={LIMITS.pseudoMax}
          value={pseudo}
          onChange={(event) => setPseudo(event.target.value)}
          hint="C'est le nom que les autres verront à côté de tes textes."
          error={errors.pseudo}
          required
        />
        <Field
          label="Adresse e-mail"
          type="email"
          name="email"
          autoComplete="username"
          inputMode="email"
          value={email}
          onChange={(event) => setEmail(event.target.value)}
          hint="Elle sert seulement à te connecter. Elle n'est jamais affichée."
          error={errors.email}
          required
        />
        <PasswordField
          label="Mot de passe"
          name="password"
          autoComplete="new-password"
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          hint={PASSWORD_HINT}
          error={errors.password}
          required
        />
        {site.registration === "code" && (
          <Field
            label="Code d'accès"
            name="code"
            autoComplete="off"
            value={code}
            onChange={(event) => setCode(event.target.value)}
            hint="Louloutic le donne à sa communauté, en stream ou sur son Discord."
            required
          />
        )}
        <label className="check">
          <input type="checkbox" checked={agreed} onChange={(event) => setAgreed(event.target.checked)} />
          <span>
            J'ai lu{" "}
            <Link href="/charte" target="_blank">
              la charte
            </Link>{" "}
            et je l'accepte.
          </span>
        </label>
        {errors.form && <Notice kind="error">{errors.form}</Notice>}
        <Button type="submit" variant="primary" busy={busy}>
          Créer mon compte
        </Button>
      </form>
      <div className="auth-other">
        <p>Tu as déjà un compte ?</p>
        <LinkButton href={withReturn("/connexion", back)} variant="soft" className="auth-other-btn">
          Me connecter
        </LinkButton>
      </div>
    </AuthPage>
  );
}

/* ---- Installation : création du compte administrateur ---- */

export function Setup() {
  const { site, user, setSession } = useSession();
  const [token, setToken] = useState(() => hashParam("jeton"));
  const [fromLink] = useState(() => hashParam("jeton") !== "");
  const [pseudo, setPseudo] = useState("Louloutic");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<{ pseudo?: string; email?: string; password?: string; confirm?: string; form?: string }>({});
  useTitle("Installation");

  if (!site.needsSetup) {
    return (
      <AuthPage name="installation.txt" title="Le site est déjà installé">
        <p className="auth-text">Le compte administrateur existe déjà. Ce lien d'installation ne sert plus.</p>
        <div className="form">
          <LinkButton href={user ? "/" : "/connexion"} variant="primary">
            {user ? "Aller à l'accueil" : "Me connecter"}
          </LinkButton>
        </div>
      </AuthPage>
    );
  }

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    const found = {
      pseudo: pseudoProblem(pseudo, { allowReserved: true }) ?? undefined,
      email: emailProblem(email) ?? undefined,
      password: passwordProblem(password) ?? undefined,
      confirm: password === confirm ? undefined : "Les deux mots de passe ne sont pas identiques.",
      form: token.trim() ? undefined : "Saisis le jeton d'installation.",
    };
    setErrors(found);
    if (found.pseudo || found.email || found.password || found.confirm || found.form) return;
    setBusy(true);
    try {
      const key = await deriveKey(email, password);
      const session = await api.post<SessionDTO>("/api/setup", {
        setupToken: token.trim(),
        pseudo: pseudo.trim(),
        email: email.trim(),
        key,
      });
      setSession(session);
      navigate("/admin", { replace: true });
    } catch (caught) {
      setErrors({ form: errorMessage(caught) });
      setBusy(false);
    }
  };

  return (
    <AuthPage name="installation.txt" title="Installer LoulouBrain">
      <p className="auth-text">
        Crée ici le compte administrateur du site. Il permet de lancer les sujets, de modérer les textes et de nommer une
        équipe.
      </p>
      <form className="form" onSubmit={(event) => void submit(event)} noValidate>
        {!fromLink && (
          <Field
            label="Jeton d'installation"
            name="jeton"
            autoComplete="off"
            value={token}
            onChange={(event) => setToken(event.target.value)}
            hint="Il se trouve dans le lien d'installation que tu as reçu."
            required
          />
        )}
        <Field
          label="Pseudo"
          name="pseudo"
          autoComplete="nickname"
          maxLength={LIMITS.pseudoMax}
          value={pseudo}
          onChange={(event) => setPseudo(event.target.value)}
          error={errors.pseudo}
          required
        />
        <Field
          label="Adresse e-mail"
          type="email"
          name="email"
          autoComplete="username"
          inputMode="email"
          value={email}
          onChange={(event) => setEmail(event.target.value)}
          hint="Elle sert seulement à te connecter. Elle n'est jamais affichée."
          error={errors.email}
          required
        />
        <PasswordField
          label="Mot de passe"
          name="password"
          autoComplete="new-password"
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          hint={PASSWORD_HINT}
          error={errors.password}
          required
        />
        <PasswordField
          label="Confirme le mot de passe"
          name="confirm"
          autoComplete="new-password"
          value={confirm}
          onChange={(event) => setConfirm(event.target.value)}
          error={errors.confirm}
          required
        />
        <Notice kind="info">
          Note bien ce mot de passe. Sans lui, personne d'autre ne pourra te redonner l'accès à ce compte.
        </Notice>
        {errors.form && <Notice kind="error">{errors.form}</Notice>}
        <Button type="submit" variant="primary" busy={busy}>
          Créer le compte administrateur
        </Button>
      </form>
    </AuthPage>
  );
}

/* ---- Nouveau mot de passe, depuis un lien transmis par l'administration ---- */

type ResetInfo = { phase: "loading" } | { phase: "invalid"; message: string } | { phase: "ready"; email: string; pseudo: string };

export function ResetPassword() {
  const { setSession } = useSession();
  const [token] = useState(() => hashParam("jeton"));
  const [info, setInfo] = useState<ResetInfo>({ phase: "loading" });
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<{ password?: string; confirm?: string; form?: string }>({});
  useTitle("Nouveau mot de passe");

  useEffect(() => {
    if (token.length < 16) {
      setInfo({ phase: "invalid", message: "Ce lien est incomplet. Vérifie que tu l'as copié en entier." });
      return;
    }
    api
      .post<{ email: string; pseudo: string }>("/api/auth/reset/info", { resetToken: token })
      .then((data) => setInfo({ phase: "ready", ...data }))
      .catch((error: unknown) => setInfo({ phase: "invalid", message: errorMessage(error) }));
  }, [token]);

  if (info.phase === "loading") {
    return (
      <div className="page">
        <Spinner label="Vérification du lien" />
      </div>
    );
  }
  if (info.phase === "invalid") {
    return (
      <div className="page">
        <EmptyState page face="(・_・ヾ" title="Ce lien ne fonctionne pas">
          <p>{info.message}</p>
          <LinkButton href="/connexion" variant="primary">
            Retourner à la connexion
          </LinkButton>
        </EmptyState>
      </div>
    );
  }

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    const found = {
      password: passwordProblem(password) ?? undefined,
      confirm: password === confirm ? undefined : "Les deux mots de passe ne sont pas identiques.",
    };
    setErrors(found);
    if (found.password || found.confirm) return;
    setBusy(true);
    try {
      const key = await deriveKey(info.email, password);
      const session = await api.post<SessionDTO>("/api/auth/reset", { resetToken: token, key });
      setSession(session);
      navigate("/", { replace: true });
    } catch (caught) {
      setErrors({ form: errorMessage(caught) });
      setBusy(false);
    }
  };

  return (
    <AuthPage name="mot-de-passe.txt" title={`Bonjour ${info.pseudo} !`}>
      <p className="auth-text">Choisis ton nouveau mot de passe. Tu arriveras ensuite directement sur le site.</p>
      <form className="form" onSubmit={(event) => void submit(event)} noValidate>
        {/* Champ caché : il aide les gestionnaires de mots de passe à rattacher le nouveau mot de passe au bon compte. */}
        <input type="text" name="email" autoComplete="username" value={info.email} readOnly hidden />
        <PasswordField
          label="Nouveau mot de passe"
          name="password"
          autoComplete="new-password"
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          hint={PASSWORD_HINT}
          error={errors.password}
          required
        />
        <PasswordField
          label="Confirme le mot de passe"
          name="confirm"
          autoComplete="new-password"
          value={confirm}
          onChange={(event) => setConfirm(event.target.value)}
          error={errors.confirm}
          required
        />
        {errors.form && <Notice kind="error">{errors.form}</Notice>}
        <Button type="submit" variant="primary" busy={busy}>
          Enregistrer et me connecter
        </Button>
      </form>
    </AuthPage>
  );
}
