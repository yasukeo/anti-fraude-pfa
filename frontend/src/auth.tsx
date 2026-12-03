import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { api, getToken, setToken } from "./api";
import type { Overview, User } from "./types";

interface AuthValue {
  user: User | null;
  ready: boolean;
  overview: Overview | null;
  login: (username: string, password: string) => Promise<void>;
  logout: () => void;
  can: (perm: string) => boolean;
  refreshOverview: () => void;
}

const AuthContext = createContext<AuthValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [ready, setReady] = useState(false);
  const [overview, setOverview] = useState<Overview | null>(null);

  const refreshOverview = useCallback(() => {
    api<Overview>("/overview").then(setOverview).catch(() => setOverview(null));
  }, []);

  useEffect(() => {
    if (!getToken()) {
      setReady(true);
      return;
    }
    api<User>("/auth/me")
      .then((u) => {
        setUser(u);
        refreshOverview();
      })
      .catch(() => setToken(null))
      .finally(() => setReady(true));
  }, [refreshOverview]);

  useEffect(() => {
    const onLogout = () => setUser(null);
    window.addEventListener("fg:logout", onLogout);
    return () => window.removeEventListener("fg:logout", onLogout);
  }, []);

  const login = useCallback(
    async (username: string, password: string) => {
      const res = await api<{ access_token: string; user: User }>("/auth/login", {
        method: "POST",
        json: { username, password },
      });
      setToken(res.access_token);
      setUser(res.user);
      refreshOverview();
    },
    [refreshOverview],
  );

  const logout = useCallback(() => {
    setToken(null);
    setUser(null);
    setOverview(null);
  }, []);

  const value = useMemo<AuthValue>(
    () => ({
      user,
      ready,
      overview,
      login,
      logout,
      refreshOverview,
      can: (perm: string) => Boolean(user?.permissions.includes(perm)),
    }),
    [user, ready, overview, login, logout, refreshOverview],
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth doit être utilisé dans AuthProvider");
  return ctx;
}

/** Préréglages de période relatifs au dernier pas disponible (1 pas = 1 heure). */
export function usePeriodPresets() {
  const { overview } = useAuth();
  const last = overview?.last_step ?? null;
  return useMemo(() => {
    const mk = (hours: number | null) =>
      last == null || hours == null ? { step_from: undefined, step_to: undefined } : { step_from: last - hours + 1, step_to: last };
    return {
      last,
      presets: [
        { key: "24h", label: "24 h", ...mk(24) },
        { key: "72h", label: "72 h", ...mk(72) },
        { key: "7d", label: "7 jours", ...mk(168) },
        { key: "all", label: "Tout", ...mk(null) },
      ],
    };
  }, [last]);
}
