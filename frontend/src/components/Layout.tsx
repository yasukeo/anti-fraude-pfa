import clsx from "clsx";
import {
  Activity,
  ArrowLeftRight,
  Bell,
  BrainCircuit,
  FlaskConical,
  LayoutDashboard,
  LogOut,
  Mail,
  MessageSquareText,
  Network,
  Play,
  ScrollText,
  Settings,
  Shapes,
  Upload,
  Users,
  type LucideIcon,
} from "lucide-react";
import { motion } from "motion/react";
import { NavLink, Outlet, useLocation } from "react-router-dom";
import { useAuth } from "../auth";
import { fmtDate, fmtInt } from "../format";

interface NavItem {
  to: string;
  label: string;
  icon: LucideIcon;
  perm: string;
  badge?: "alerts";
}

const GROUPS: { title: string; items: NavItem[] }[] = [
  {
    title: "Investigation",
    items: [
      { to: "/", label: "Tableau de bord", icon: LayoutDashboard, perm: "dashboard:read" },
      { to: "/alertes", label: "Alertes", icon: Bell, perm: "alerts:read", badge: "alerts" },
      { to: "/transactions", label: "Transactions", icon: ArrowLeftRight, perm: "transactions:read" },
      { to: "/graphe", label: "Graphe des comptes", icon: Network, perm: "graph:read" },
      { to: "/temporel", label: "Analyse temporelle", icon: Activity, perm: "temporal:read" },
      { to: "/motifs", label: "Motifs détectés", icon: Shapes, perm: "graph:read" },
      { to: "/assistant", label: "Assistant", icon: MessageSquareText, perm: "assistant:use" },
      { to: "/simulateur", label: "Soumettre une opération", icon: FlaskConical, perm: "detection:run" },
      { to: "/notifications", label: "Notifications clients", icon: Mail, perm: "notifications:read" },
    ],
  },
  {
    title: "Administration",
    items: [
      { to: "/admin/imports", label: "Imports de données", icon: Upload, perm: "data:import" },
      { to: "/admin/analyses", label: "Analyses", icon: Play, perm: "analysis:run" },
      { to: "/admin/modeles", label: "Modèles IA", icon: BrainCircuit, perm: "models:manage" },
      { to: "/admin/utilisateurs", label: "Utilisateurs", icon: Users, perm: "users:manage" },
      { to: "/admin/parametres", label: "Paramètres", icon: Settings, perm: "settings:manage" },
      { to: "/admin/audit", label: "Journal d'audit", icon: ScrollText, perm: "audit:read" },
    ],
  },
];

/** Logo : trois comptes reliés (le graphe des flux). */
export function LogoMark({ className, tone = "light" }: { className?: string; tone?: "light" | "dark" }) {
  return (
    <span className={clsx("grid place-items-center rounded-[12px]", tone === "light" ? "bg-guilloche text-white" : "bg-white text-guilloche", className)}>
      <svg viewBox="0 0 24 24" className="h-[56%] w-[56%]" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <circle cx="6" cy="6" r="2.5" />
        <circle cx="18" cy="8" r="2.5" />
        <circle cx="11" cy="18" r="2.5" />
        <path d="M8.2 7.2 15.6 8M7 8.4l2.9 7.4M16.6 10.2l-4.2 5.8" />
      </svg>
    </span>
  );
}
/** Compatibilité avec les anciens imports. */
export const SealMark = LogoMark;

export default function Layout() {
  const { user, logout, can, overview } = useAuth();
  const location = useLocation();
  if (!user) return null;
  const groups = GROUPS.map((g) => ({ ...g, items: g.items.filter((i) => can(i.perm)) })).filter((g) => g.items.length);
  const initials = user.full_name.split(" ").map((w) => w[0]).slice(0, 2).join("");

  return (
    <div className="flex min-h-screen flex-wrap gap-6 p-5">
      <aside className="flex min-w-[220px] max-w-[260px] flex-[1_1_232px] flex-col">
        <div className="flex flex-col gap-5 rounded-[28px] border border-rule bg-sheet px-3.5 py-5 md:sticky md:top-5 md:max-h-[calc(100vh-40px)]">
          <div className="flex items-center gap-2.5 px-2.5">
            <LogoMark className="h-9 w-9" />
            <div>
              <p className="font-display text-[17px] font-bold leading-tight">FraudGraph</p>
              <p className="text-xs text-muted">Investigation des fraudes</p>
            </div>
          </div>
          <nav className="scroll-thin flex flex-col gap-4 overflow-y-auto" aria-label="Navigation principale">
            {groups.map((g) => (
              <div key={g.title}>
                {groups.length > 1 && <p className="px-3 pb-1.5 text-xs font-medium text-muted">{g.title}</p>}
                <div className="flex flex-col gap-0.5">
                  {g.items.map((item) => (
                    <NavLink
                      key={item.to}
                      to={item.to}
                      end={item.to === "/"}
                      className={({ isActive }) =>
                        clsx(
                          "relative flex items-center gap-2.5 rounded-[14px] px-3 py-2.5 text-sm transition-colors",
                          isActive ? "font-semibold text-accent-dark" : "text-ink-3 hover:bg-[#f1f2f6] hover:text-ink",
                        )
                      }
                    >
                      {({ isActive }) => (
                        <>
                          {isActive && (
                            <motion.span layoutId="nav-active" className="absolute inset-0 rounded-[14px] bg-mint" transition={{ type: "spring", stiffness: 380, damping: 32 }} />
                          )}
                          <item.icon className="relative h-[18px] w-[18px] shrink-0" strokeWidth={1.8} />
                          <span className="relative flex-1">{item.label}</span>
                          {item.badge === "alerts" && overview && overview.alerts > 0 && (
                            <span className="relative rounded-full bg-stamp-soft px-2 py-0.5 text-[11px] font-semibold text-stamp">{fmtInt(overview.alerts)}</span>
                          )}
                        </>
                      )}
                    </NavLink>
                  ))}
                </div>
              </div>
            ))}
          </nav>
          <div className="mt-auto flex items-center gap-2.5 rounded-[20px] bg-paper p-3">
            <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-[#e0e3ff] text-[13px] font-semibold text-accent-dark">{initials}</span>
            <div className="min-w-0 flex-1">
              <p className="truncate text-[13px] font-semibold">{user.full_name}</p>
              <p className="text-xs text-muted">{user.role === "admin" ? "Administrateur" : "Analyste"}</p>
            </div>
            <button onClick={logout} title="Se déconnecter" aria-label="Se déconnecter" className="grid h-9 w-9 place-items-center rounded-full text-muted transition-colors hover:bg-white hover:text-ink">
              <LogOut className="h-4 w-4" />
            </button>
          </div>
        </div>
      </aside>

      <div className="min-w-0 flex-[999_1_560px]">
        <div className="mb-2 flex flex-wrap items-center gap-2.5 px-1 pt-1.5 text-[13px] text-muted">
          <span className="fg-ping h-2 w-2 rounded-full bg-low" />
          Données jusqu'au <span className="text-ink-3">{fmtDate(overview?.last_datetime)}</span>
          {overview?.model && <>· modèle <span className="font-mono text-[12px] text-ink-3">{overview.model.version}</span></>}
        </div>
        <motion.main
          key={location.pathname}
          className="mx-auto max-w-[1440px]"
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.4, ease: [0.22, 1, 0.36, 1] }}
        >
          <Outlet />
        </motion.main>
      </div>
    </div>
  );
}
