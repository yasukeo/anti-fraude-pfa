import { useCallback, useEffect, useState } from "react";
import { Navigate, NavLink, Route, Routes, useLocation, useNavigate } from "react-router-dom";
import { BellRing, Home, ListOrdered, Settings, ShieldAlert } from "lucide-react";
import clsx from "clsx";
import { api, getToken, money, type ClientAlert } from "./api";
import { AlertDetail, AlertsPage, HomePage, LoginPage, OperationsPage, SettingsPage } from "./pages";

const POLL_MS = 15_000;

export default function App() {
  const location = useLocation();
  if (!getToken() && location.pathname !== "/connexion") return <Navigate to="/connexion" replace />;
  if (location.pathname === "/connexion") return <LoginPage />;
  return <Shell />;
}

function Shell() {
  const [alerts, setAlerts] = useState<ClientAlert[]>([]);
  const [dismissed, setDismissed] = useState<string | null>(null);
  const navigate = useNavigate();
  const location = useLocation();

  const refresh = useCallback(() => {
    api<ClientAlert[]>("/client/alerts").then(setAlerts).catch(() => {});
  }, []);

  useEffect(() => {
    refresh();
    const id = window.setInterval(refresh, POLL_MS);
    const onMsg = (e: MessageEvent) => e.data?.type === "alerte-urgente" && refresh();
    navigator.serviceWorker?.addEventListener("message", onMsg);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.clearInterval(id);
      navigator.serviceWorker?.removeEventListener("message", onMsg);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [refresh]);

  const pending = alerts.filter((a) => !a.closed && !a.client_response);
  const urgent = pending[0];
  const onAlertPage = urgent && location.pathname === `/alertes/${urgent.ref}`;
  const showUrgent = urgent && !onAlertPage && dismissed !== urgent.ref;

  useEffect(() => {
    if (showUrgent && "vibrate" in navigator) navigator.vibrate([500, 200, 500, 200, 900]);
  }, [showUrgent, urgent?.ref]);

  return (
    <div className="mx-auto flex min-h-dvh max-w-md flex-col bg-paper">
      <header className="sticky top-0 z-10 flex items-center gap-2.5 border-b border-rule bg-sheet/95 px-5 py-3.5 backdrop-blur">
        <img src="/bouclier.svg" alt="" className="h-7 w-7" />
        <div className="leading-tight">
          <div className="text-[15px] font-semibold">Anti-Fraude</div>
          <div className="text-xs text-muted">Mon espace client</div>
        </div>
        {pending.length > 0 && (
          <button
            onClick={() => navigate(`/alertes/${pending[0].ref}`)}
            className="ml-auto flex items-center gap-1.5 rounded-full bg-stamp px-3 py-1.5 text-xs font-semibold text-white"
          >
            <BellRing className="h-3.5 w-3.5" /> {pending.length} à vérifier
          </button>
        )}
      </header>

      <main className="flex-1 px-4 pb-28 pt-4">
        <Routes>
          <Route path="/" element={<HomePage alerts={alerts} />} />
          <Route path="/operations" element={<OperationsPage />} />
          <Route path="/alertes" element={<AlertsPage alerts={alerts} />} />
          <Route path="/alertes/:ref" element={<AlertDetail onAnswered={refresh} />} />
          <Route path="/reglages" element={<SettingsPage />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </main>

      <nav className="fixed inset-x-0 bottom-0 z-10 mx-auto max-w-md border-t border-rule bg-sheet pb-[env(safe-area-inset-bottom)]">
        <div className="grid grid-cols-4">
          <Tab to="/" icon={Home} label="Accueil" end />
          <Tab to="/operations" icon={ListOrdered} label="Opérations" />
          <Tab to="/alertes" icon={ShieldAlert} label="Alertes" badge={pending.length} />
          <Tab to="/reglages" icon={Settings} label="Réglages" />
        </div>
      </nav>

      {showUrgent && (
        <UrgentOverlay
          alert={urgent}
          onOpen={() => navigate(`/alertes/${urgent.ref}`)}
          onLater={() => setDismissed(urgent.ref)}
        />
      )}
    </div>
  );
}

function Tab(props: { to: string; icon: typeof Home; label: string; end?: boolean; badge?: number }) {
  const Icon = props.icon;
  return (
    <NavLink
      to={props.to}
      end={props.end}
      className={({ isActive }) =>
        clsx("relative flex flex-col items-center gap-1 py-2.5 text-[11px] font-medium", isActive ? "text-accent" : "text-muted")
      }
    >
      <Icon className="h-5 w-5" />
      {props.label}
      {!!props.badge && (
        <span className="absolute right-[calc(50%-20px)] top-1.5 grid h-4 min-w-4 place-items-center rounded-full bg-stamp px-1 text-[10px] font-bold text-white">
          {props.badge}
        </span>
      )}
    </NavLink>
  );
}

/* Écran d'urgence plein écran : s'affiche tant qu'une alerte attend la réponse du client. */
function UrgentOverlay({ alert, onOpen, onLater }: { alert: ClientAlert; onOpen: () => void; onLater: () => void }) {
  const op = alert.operation;
  return (
    <div role="alertdialog" aria-modal="true" aria-labelledby="urgent-title" className="fixed inset-0 z-50 flex flex-col bg-stamp px-6 pb-8 pt-16 text-white">
      <div className="mx-auto grid h-20 w-20 place-items-center rounded-full bg-white/15 pulse-ring">
        <ShieldAlert className="h-10 w-10" />
      </div>
      <h1 id="urgent-title" className="mt-8 text-center text-2xl font-bold">Alerte de sécurité</h1>
      <p className="mt-3 text-center text-[15px] leading-relaxed text-white/90">
        Une opération inhabituelle a été détectée sur votre compte. Merci de confirmer s'il s'agit bien de vous.
      </p>
      {op && (
        <div className="mt-8 rounded-2xl bg-white/12 p-5 ring-1 ring-white/25">
          <div className="text-sm text-white/80">{op.type}</div>
          <div className="mt-1 text-3xl font-bold tabular">{money(op.amount)}</div>
          {op.beneficiary && <div className="mt-2 text-sm text-white/80">Vers le compte {op.beneficiary}</div>}
        </div>
      )}
      <div className="mt-auto flex flex-col gap-3">
        <button onClick={onOpen} className="rounded-xl bg-white py-4 text-base font-bold text-stamp">
          Vérifier l'opération
        </button>
        <button onClick={onLater} className="py-2 text-sm font-medium text-white/85 underline underline-offset-4">
          Plus tard
        </button>
      </div>
    </div>
  );
}
