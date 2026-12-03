import { useMemo, useState, type FormEvent } from "react";
import { Navigate, useLocation } from "react-router-dom";
import { useAuth } from "../auth";
import { SealMark } from "../components/Layout";
import { Button, ErrorBox, Field, Input } from "../components/ui";

/** Fond guilloché (rosaces de sécurité), généré une fois. */
function GuillocheField() {
  const paths = useMemo(() => {
    const out: string[] = [];
    for (let k = 0; k < 26; k++) {
      let d = "";
      const base = 120 + k * 22;
      for (let i = 0; i <= 360; i++) {
        const t = (i / 360) * Math.PI * 2;
        const r = base + 14 * Math.sin(9 * t + k * 0.35) + 6 * Math.sin(23 * t - k * 0.2);
        d += `${i ? "L" : "M"}${(600 + r * Math.cos(t)).toFixed(1)} ${(420 + r * Math.sin(t)).toFixed(1)}`;
      }
      out.push(d + "Z");
    }
    return out;
  }, []);
  return (
    <svg className="pointer-events-none absolute inset-0 h-full w-full" viewBox="0 0 1200 840" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
      {paths.map((d, i) => (
        <path key={i} d={d} fill="none" stroke="#7fc4b0" strokeOpacity={0.1 + (i % 4) * 0.04} strokeWidth="0.8" />
      ))}
    </svg>
  );
}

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
    <div className="relative grid min-h-screen place-items-center overflow-hidden bg-ink px-4">
      <GuillocheField />
      <div className="relative w-full max-w-[380px]">
        <div className="mb-6 flex items-center gap-3 text-white">
          <SealMark className="h-11 w-11 text-guilloche-3" />
          <div>
            <p className="font-display text-2xl leading-none">FraudGraph</p>
            <p className="mt-1 text-sm text-white/60">Détection et investigation des fraudes bancaires</p>
          </div>
        </div>
        <form onSubmit={submit} className="space-y-4 rounded-md border border-white/10 bg-sheet p-6 shadow-[0_24px_60px_-20px_rgba(0,0,0,0.6)]">
          <h1 className="font-display text-lg">Connexion</h1>
          {error && <ErrorBox message={error} />}
          <Field label="Identifiant">
            <Input autoFocus autoComplete="username" value={username} onChange={(e) => setUsername(e.target.value)} required />
          </Field>
          <Field label="Mot de passe">
            <Input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
          </Field>
          <Button tone="primary" type="submit" disabled={busy} className="w-full">
            {busy ? "Connexion…" : "Se connecter"}
          </Button>
          <p className="border-t border-rule-2 pt-3 text-xs text-muted">
            Démonstration : <span className="font-mono">analyste / Analyste123!</span> (investigation) ou{" "}
            <span className="font-mono">admin / Admin123!</span> (administration). Données fictives.
          </p>
        </form>
      </div>
    </div>
  );
}
