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
import { NavLink, Outlet } from "react-router-dom";
import { useAuth } from "../auth";
import { fmtDate } from "../format";

interface NavItem {
  to: string;
  label: string;
  icon: LucideIcon;
  perm: string;
}

const GROUPS: { title: string; items: NavItem[] }[] = [
  {
    title: "Investigation",
    items: [
      { to: "/", label: "Tableau de bord", icon: LayoutDashboard, perm: "dashboard:read" },
      { to: "/alertes", label: "Alertes", icon: Bell, perm: "alerts:read" },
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

export function SealMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 64 64" className={className} aria-hidden="true">
      <circle cx="32" cy="32" r="30" fill="none" stroke="currentColor" strokeOpacity="0.35" strokeWidth="1" />
      <g fill="none" stroke="currentColor" strokeWidth="1.4">
        <path d="M32 8c6 9 15 9 22 16-9 4-9 13-16 20-4-9-13-9-20-16 9-4 9-13 14-20z" />
        <path d="M32 56c-6-9-15-9-22-16 9-4 9-13 16-20 4 9 13 9 20 16-9 4-9 13-14 20z" strokeOpacity="0.55" />
        <circle cx="32" cy="32" r="8" />
      </g>
    </svg>
  );
}

export default function Layout() {
  const { user, logout, can, overview } = useAuth();
  if (!user) return null;
  const groups = GROUPS.map((g) => ({ ...g, items: g.items.filter((i) => can(i.perm)) })).filter((g) => g.items.length);

  return (
    <div className="min-h-screen md:grid md:grid-cols-[232px_1fr]">
      <aside className="bg-ink text-white">
        <div className="flex flex-col md:sticky md:top-0 md:h-screen">
        <div className="flex items-center gap-2.5 px-5 pb-4 pt-5">
          <SealMark className="h-8 w-8 text-guilloche-3" />
          <div>
            <p className="font-display text-[1.05rem] leading-none">FraudGraph</p>
            <p className="mt-1 text-[11px] text-white/55">Investigation des fraudes</p>
          </div>
        </div>
        <nav className="scroll-thin flex gap-1 overflow-x-auto px-3 pb-3 md:block md:flex-1 md:overflow-y-auto" aria-label="Navigation principale">
          {groups.map((g) => (
            <div key={g.title} className="md:mb-4">
              <p className="eyebrow hidden px-2 pb-1.5 pt-2 text-white/40 md:block">{g.title}</p>
              <div className="flex gap-1 md:block">
                {g.items.map((item) => (
                  <NavLink
                    key={item.to}
                    to={item.to}
                    end={item.to === "/"}
                    className={({ isActive }) =>
                      clsx(
                        "flex items-center gap-2.5 whitespace-nowrap rounded-[5px] px-2.5 py-[7px] text-[13.5px] transition-colors",
                        isActive ? "bg-white/[0.09] text-white shadow-[inset_2px_0_0_var(--color-guilloche-3)]" : "text-white/70 hover:bg-white/[0.05] hover:text-white",
                      )
                    }
                  >
                    <item.icon className="h-4 w-4 shrink-0" strokeWidth={1.7} />
                    {item.label}
                  </NavLink>
                ))}
              </div>
            </div>
          ))}
        </nav>
        <div className="hidden border-t border-white/10 px-5 py-4 md:block">
          <p className="truncate text-sm font-medium">{user.full_name}</p>
          <p className="text-xs text-white/50">{user.role === "admin" ? "Administrateur" : "Analyste"} · {user.username}</p>
          <button onClick={logout} className="mt-3 inline-flex items-center gap-1.5 text-xs text-white/60 hover:text-white">
            <LogOut className="h-3.5 w-3.5" /> Se déconnecter
          </button>
        </div>
        </div>
      </aside>

      <div className="min-w-0">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-rule bg-sheet/70 px-6 py-2 text-xs text-muted">
          <span className="font-mono">
            Données jusqu'au {fmtDate(overview?.last_datetime)}
            {overview?.model && <> · modèle {overview.model.selected_model} ({overview.model.version})</>}
          </span>
          <button onClick={logout} className="inline-flex items-center gap-1 text-muted hover:text-ink md:hidden">
            <LogOut className="h-3.5 w-3.5" /> Se déconnecter
          </button>
        </div>
        <main className="mx-auto max-w-[1440px] px-6 py-6">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
