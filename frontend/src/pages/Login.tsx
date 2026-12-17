import { useState, type FormEvent } from "react";
import { Navigate, useLocation } from "react-router-dom";
import { useAuth } from "../auth";
import { LogoMark } from "../components/Layout";
import { ErrorBox } from "../components/ui";

/** Illustration : des comptes qui convergent vers un compte pivot, puis se dispersent. */
function FlowArt() {
  const inbound = ["M120 520 C220 470 260 420 350 430", "M150 690 C250 600 300 470 350 430", "M90 380 C190 400 270 420 350 430"];
  const outbound = ["M350 430 C450 420 500 330 590 300", "M350 430 C440 450 520 520 610 560", "M350 430 C430 470 470 640 540 700"];
  return (
    <svg viewBox="40 250 640 500" preserveAspectRatio="xMidYMid meet" className="pointer-events-none absolute inset-x-0 top-[8%] h-[58%] w-full" aria-hidden="true">
      <g fill="none" strokeWidth="1.4" strokeLinecap="round">
        {inbound.map((d, i) => <path key={d} className="fg-draw" pathLength={1} d={d} stroke="#a5b4fc" style={{ animationDelay: `${0.3 + i * 0.15}s` }} />)}
        {outbound.map((d, i) => <path key={d} className="fg-draw" pathLength={1} d={d} stroke="#fca5a5" style={{ animationDelay: `${0.9 + i * 0.15}s` }} />)}
      </g>
      <g className="fg-float">
        <circle cx="350" cy="430" r="26" fill="#f87171" />
        <circle cx="350" cy="430" r="44" fill="none" stroke="#f87171" strokeWidth="1.5" className="animate-pulse" />
      </g>
      <g fill="#818cf8"><circle cx="120" cy="520" r="10" /><circle cx="150" cy="690" r="10" /><circle cx="90" cy="380" r="10" /></g>
      <g fill="#fdba74"><circle cx="590" cy="300" r="10" /><circle cx="610" cy="560" r="10" /><circle cx="540" cy="700" r="10" /></g>
    </svg>
  );
}

const input =
  "h-[52px] rounded-2xl border border-rule bg-white px-4 text-[15px] font-normal text-ink transition-shadow focus:border-guilloche focus:outline-none focus:ring-4 focus:ring-guilloche/15";

export default function Login() {
  const { user, login } = useAuth();
  const location = useLocation();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (user) {
    const from = (location.state as { from?: string } | null)?.from ?? "/";
    return <Navigate to={from} replace />;
  }

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await login(username.trim(), password);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex min-h-screen flex-wrap gap-5 p-5">
      <section className="relative flex min-h-[420px] flex-[1.15_1_520px] flex-col justify-between overflow-hidden rounded-[36px] bg-[#1e1b4b] p-10 text-white md:p-14">
        <FlowArt />
        <div className="fg-rise relative flex items-center gap-3">
          <LogoMark tone="dark" className="h-11 w-11 rounded-[14px]" />
          <span className="font-display text-[22px] font-bold">Anti-Fraude</span>
        </div>
        <div className="fg-rise relative max-w-[520px]" style={{ animationDelay: "0.15s" }}>
          <h1 className="font-display text-[clamp(2.2rem,4vw,3.25rem)] leading-[1.05] tracking-[-0.03em]">Voir les flux d'argent, pas seulement les opérations.</h1>
          <p className="mt-[18px] text-[17px] leading-relaxed text-[#c7d2fe]">
            Détection par IA, analyse des graphes de comptes et de leur évolution dans le temps, assistant d'investigation.
          </p>
        </div>
      </section>

      <section className="grid flex-[1_1_420px] place-items-center py-8">
        <form onSubmit={submit} className="fg-rise flex w-full max-w-[420px] flex-col gap-[18px]" style={{ animationDelay: "0.1s" }}>
          <div>
            <h2 className="font-display text-[32px]">Connexion</h2>
            <p className="mt-2 text-[15px] text-muted">Accès réservé aux analystes et administrateurs.</p>
          </div>
          {error && <ErrorBox message={error} />}
          <label className="flex flex-col gap-2 text-sm font-medium text-ink-3">
            Identifiant
            <input autoFocus autoComplete="username" value={username} onChange={(e) => setUsername(e.target.value)} required className={input} />
          </label>
          <label className="flex flex-col gap-2 text-sm font-medium text-ink-3">
            Mot de passe
            <input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required className={input} />
          </label>
          <button
            type="submit"
            disabled={busy}
            className="h-[54px] rounded-full bg-guilloche text-[15px] font-semibold text-white shadow-[0_12px_26px_-14px_rgb(79_70_229/0.8)] transition-all hover:bg-guilloche-2 hover:shadow-[0_16px_30px_-14px_rgb(79_70_229/0.9)] active:scale-[0.98] disabled:opacity-60"
          >
            {busy ? "Connexion…" : "Se connecter"}
          </button>
          <div className="rounded-[20px] border border-rule bg-white px-4 py-3.5 text-[13px] leading-relaxed text-muted">
            Comptes de démonstration : <span className="font-mono text-ink">analyste / Analyste123!</span> ou{" "}
            <span className="font-mono text-ink">admin / Admin123!</span>. Données fictives.
          </div>
        </form>
      </section>
    </div>
  );
}
