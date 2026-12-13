/** Ossature du site : en-tête, pied de page, et choix de la page selon l'adresse. */
import { lazy, Suspense, useEffect, useRef } from "react";
import { Bow, Cloud, LogoMark, Sparkle } from "./components/icons";
import { Avatar, Button, EmptyState, LinkButton, Spinner } from "./components/ui";
import { nodeHref, ROOT_ID, topicHref } from "./lib/paths";
import { Link, loginHref, matchPath, navigate, safeReturn, useLocation, type Location } from "./lib/router";
import { isStaff, SessionProvider, useSession } from "./lib/session";
import { ToastProvider } from "./lib/toast";
import { Account } from "./pages/Account";
import { Login, Register, ResetPassword, Setup } from "./pages/Auth";
import { Home } from "./pages/Home";
import { Charter, NotFound } from "./pages/Static";
import { TopicPages } from "./pages/Topic";

const Admin = lazy(() => import("./pages/Admin"));

export function App() {
  return (
    <SessionProvider splash={<Splash />} failure={(message, retry) => <Failure message={message} retry={retry} />}>
      <ToastProvider>
        <Shell />
      </ToastProvider>
    </SessionProvider>
  );
}

function Splash() {
  return (
    <div className="splash" role="status">
      <LogoMark size={84} />
      <span className="spinner" aria-hidden="true" />
      <span className="sr-only">Chargement de LoulouBrain…</span>
    </div>
  );
}

function Failure({ message, retry }: { message: string; retry: () => void }) {
  return (
    <div className="splash">
      <EmptyState page face="(；￣Д￣)" title="Le site ne répond pas">
        <p>{message || "Réessaie dans un instant."}</p>
        <Button variant="primary" onClick={retry}>
          Réessayer
        </Button>
      </EmptyState>
    </div>
  );
}

/** Sujet affiché à cette adresse, s'il y en a un. Toutes les adresses d'un sujet mènent à la même page. */
function topicSlug(path: string): string | null {
  const parts = path.split("/").filter(Boolean);
  if (parts[0] !== "sujet" || !parts[1]) return null;
  try {
    return decodeURIComponent(parts[1]);
  } catch {
    return null;
  }
}

function Shell() {
  const location = useLocation();
  const main = useRef<HTMLElement>(null);
  const first = useRef(true);
  const topic = topicSlug(location.path);
  // Dans un sujet, choisir un texte change l'adresse sans changer de page.
  const page = topic ? `/sujet/${topic}` : location.path;

  // À chaque changement de page, le clavier et les lecteurs d'écran repartent du contenu.
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    main.current?.focus({ preventScroll: true });
  }, [page]);

  return (
    // La page d'un sujet occupe exactement la hauteur de l'écran : l'arbre prend toute la place, sans pied de page.
    <div className={topic ? "app app-fill" : "app"}>
      <a className="skip-link" href="#contenu">
        Aller au contenu
      </a>
      <Decor />
      <Header location={location} />
      <main id="contenu" className="main" ref={main} tabIndex={-1}>
        <Routes location={location} />
      </main>
      {!topic && <Footer />}
    </div>
  );
}

/** Nuages et étincelles en haut de page. Purement décoratif. */
function Decor() {
  return (
    <div className="decor" aria-hidden="true">
      <Cloud className="decor-cloud decor-cloud-1" width={190} />
      <Cloud className="decor-cloud decor-cloud-2" width={130} />
      <Cloud className="decor-cloud decor-cloud-3" width={230} />
      <Sparkle className="decor-sparkle decor-sparkle-1" size={22} />
      <Sparkle className="decor-sparkle decor-sparkle-2" size={16} />
      <Sparkle className="decor-sparkle decor-sparkle-3" size={26} />
    </div>
  );
}

const AUTH_PATHS = ["/connexion", "/inscription", "/installation", "/reinitialisation"];

function Header({ location }: { location: Location }) {
  const { user, site } = useSession();
  // Depuis une page de connexion, on garde la page de retour déjà prévue au lieu d'y revenir en boucle.
  const from = AUTH_PATHS.includes(location.path) ? safeReturn(location.query.get("retour")) : location.full;
  const onAdmin = location.path === "/admin" || location.path.startsWith("/admin/");

  return (
    <header className="site-header">
      {/* Selon ce que l'en-tête contient, les noms se retirent plus ou moins tôt sur un écran étroit. */}
      <div className={`site-header-inner ${user ? (isStaff(user) ? "header-staff" : "header-member") : "header-guest"}`}>
        <Link href="/" className="brand" aria-label="LoulouBrain, retour à l'accueil">
          {site.avatarUrl ? (
            <img className="brand-avatar" src={site.avatarUrl} alt="" width={46} height={46} />
          ) : (
            <LogoMark size={46} />
          )}
          <span className="brand-name">LoulouBrain</span>
        </Link>
        <nav className="site-nav" aria-label="Navigation principale">
          {isStaff(user) && (
            <Link href="/admin" className="nav-link" aria-current={onAdmin ? "page" : undefined}>
              <span>Admin</span>
              {user && user.todo > 0 && (
                <span className="bubble" aria-label={`${user.todo} à traiter en modération`}>
                  {user.todo}
                </span>
              )}
            </Link>
          )}
          {user ? (
            <Link href="/compte" className="nav-account" aria-current={location.path === "/compte" ? "page" : undefined}>
              <Avatar pseudo={user.pseudo} size={34} />
              <span className="nav-account-name">{user.pseudo}</span>
              {user.unread > 0 && (
                <span className="bubble" aria-label={user.unread > 1 ? `${user.unread} nouveaux rebonds` : "1 nouveau rebond"}>
                  {user.unread}
                </span>
              )}
            </Link>
          ) : site.needsSetup ? null : (
            <>
              <LinkButton href={loginHref(from)} small variant="ghost">
                Connexion
              </LinkButton>
              {site.registration !== "closed" && (
                <LinkButton href={loginHref(from, "inscription")} small variant="primary">
                  S'inscrire
                </LinkButton>
              )}
            </>
          )}
        </nav>
      </div>
    </header>
  );
}

function Footer() {
  const { site } = useSession();
  const links = [
    { label: "Twitch", href: site.links.twitch },
    { label: "Discord", href: site.links.discord },
    { label: "Linktree", href: site.links.linktree },
  ].filter((link) => link.href);

  return (
    <footer className="site-footer">
      <div className="site-footer-inner">
        {links.length > 0 && (
          <>
            <p className="footer-title">
              <Bow size={24} />
              <span>Retrouve Louloutic</span>
              <Bow size={24} />
            </p>
            <ul className="footer-links">
              {links.map((link) => (
                <li key={link.label}>
                  <a className="footer-pill" href={link.href} target="_blank" rel="noopener noreferrer">
                    {link.label}
                  </a>
                </li>
              ))}
            </ul>
          </>
        )}
        <p className="footer-note">
          LoulouBrain est l'espace de réflexion de la communauté de Louloutic. <Link href="/charte">Charte et données personnelles</Link>
        </p>
      </div>
    </footer>
  );
}

function Routes({ location }: { location: Location }) {
  const { path } = location;
  let params: Record<string, string> | null;

  if (path === "/") return <Home />;

  // Un sujet, c'est son arbre. L'adresse dit seulement quel texte est ouvert en lecture :
  // passer de l'un à l'autre ne recharge rien.
  if ((params = matchPath("/sujet/:slug", path))) {
    return <TopicPages key={params.slug} slug={params.slug!} selected={null} />;
  }
  if ((params = matchPath("/sujet/:slug/presentation", path))) {
    return <TopicPages key={params.slug} slug={params.slug!} selected={ROOT_ID} />;
  }
  if ((params = matchPath("/sujet/:slug/c/:id", path))) {
    return <TopicPages key={params.slug} slug={params.slug!} selected={params.id!} />;
  }
  // Ancienne adresse de l'arbre, quand il était une page à part.
  if ((params = matchPath("/sujet/:slug/arbre", path))) {
    const chosen = location.query.get("c");
    return <Redirect to={chosen ? nodeHref(params.slug!, chosen) : topicHref(params.slug!)} />;
  }

  if (path === "/connexion") return <Login />;
  if (path === "/inscription") return <Register />;
  if (path === "/installation") return <Setup />;
  if (path === "/reinitialisation") return <ResetPassword />;
  if (path === "/compte") return <Account />;
  if (path === "/charte") return <Charter />;

  if (path === "/admin" || (params = matchPath("/admin/:tab", path))) {
    return (
      <Suspense
        fallback={
          <div className="page">
            <Spinner />
          </div>
        }
      >
        <Admin tab={path === "/admin" ? null : (params?.tab ?? null)} />
      </Suspense>
    );
  }

  return <NotFound />;
}

function Redirect({ to }: { to: string }) {
  useEffect(() => {
    navigate(to, { replace: true });
  }, [to]);
  return null;
}
