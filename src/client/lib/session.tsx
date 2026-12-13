/** Session de la personne connectée et réglages publics du site, partagés par toutes les pages. */
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import type { MeDTO, SessionDTO, SiteDTO } from "../../shared/types";
import { api, errorMessage } from "./api";

interface SessionValue {
  user: MeDTO | null;
  site: SiteDTO;
  /** Remplace la session après une connexion, une inscription ou une déconnexion. */
  setSession(session: SessionDTO): void;
  patchUser(patch: Partial<MeDTO>): void;
  patchSite(patch: Partial<SiteDTO>): void;
  refresh(): Promise<void>;
}

const SessionContext = createContext<SessionValue | null>(null);

export function useSession(): SessionValue {
  const value = useContext(SessionContext);
  if (!value) throw new Error("useSession doit être utilisé à l'intérieur de SessionProvider");
  return value;
}

type Boot = { phase: "loading" } | { phase: "error"; message: string } | { phase: "ready"; session: SessionDTO };

export function SessionProvider({
  children,
  splash,
  failure,
}: {
  children: ReactNode;
  splash: ReactNode;
  failure: (message: string, retry: () => void) => ReactNode;
}) {
  const [boot, setBoot] = useState<Boot>({ phase: "loading" });

  const load = useCallback(async () => {
    try {
      const session = await api.get<SessionDTO>("/api/session");
      setBoot({ phase: "ready", session });
    } catch (error) {
      setBoot((previous) => (previous.phase === "ready" ? previous : { phase: "error", message: errorMessage(error) }));
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  // Ces fonctions gardent la même identité d'un rendu à l'autre : une page peut les citer
  // dans les dépendances d'un effet sans le relancer à chaque changement de session.
  const update = useCallback((change: (current: SessionDTO) => SessionDTO) => {
    setBoot((previous) => {
      if (previous.phase !== "ready") return previous;
      const next = change(previous.session);
      return next === previous.session ? previous : { phase: "ready", session: next };
    });
  }, []);
  const setSession = useCallback((next: SessionDTO) => setBoot({ phase: "ready", session: next }), []);
  const patchUser = useCallback(
    (patch: Partial<MeDTO>) =>
      update((s) => (!s.user || unchanged(s.user, patch) ? s : { ...s, user: { ...s.user, ...patch } })),
    [update],
  );
  const patchSite = useCallback(
    (patch: Partial<SiteDTO>) => update((s) => (unchanged(s.site, patch) ? s : { ...s, site: { ...s.site, ...patch } })),
    [update],
  );

  const session = boot.phase === "ready" ? boot.session : null;
  const value = useMemo<SessionValue | null>(
    () => (session ? { user: session.user, site: session.site, setSession, patchUser, patchSite, refresh: load } : null),
    [session, setSession, patchUser, patchSite, load],
  );

  if (boot.phase === "loading") return <>{splash}</>;
  if (boot.phase === "error" || !value) {
    return (
      <>
        {failure(boot.phase === "error" ? boot.message : "", () => {
          setBoot({ phase: "loading" });
          void load();
        })}
      </>
    );
  }
  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

/** Vrai si la modification demandée ne changerait rien : on évite alors un rendu inutile. */
function unchanged<T extends object>(current: T, patch: Partial<T>): boolean {
  return (Object.keys(patch) as (keyof T)[]).every((key) => Object.is(current[key], patch[key]));
}

export function isStaff(user: MeDTO | null): boolean {
  return user !== null && (user.role === "admin" || user.role === "moderator");
}
