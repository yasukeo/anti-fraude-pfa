// Accès à l'API client (port 8001). En production, VITE_API_URL donne son adresse publique.
const BASE = (import.meta.env.VITE_API_URL ?? "").replace(/\/$/, "") + "/api";
const TOKEN_KEY = "af_client_token";

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

let token: string | null = localStorage.getItem(TOKEN_KEY);
export const getToken = () => token;
export function setToken(value: string | null) {
  token = value;
  if (value) localStorage.setItem(TOKEN_KEY, value);
  else localStorage.removeItem(TOKEN_KEY);
}

export async function api<T>(path: string, opts: { method?: string; json?: unknown } = {}): Promise<T> {
  const headers = new Headers();
  if (token) headers.set("Authorization", `Bearer ${token}`);
  if (opts.json !== undefined) headers.set("Content-Type", "application/json");
  let res: Response;
  try {
    res = await fetch(BASE + path, {
      method: opts.method ?? (opts.json !== undefined ? "POST" : "GET"),
      headers,
      body: opts.json !== undefined ? JSON.stringify(opts.json) : undefined,
    });
  } catch {
    throw new ApiError(0, "Service momentanément injoignable. Réessayez dans un instant.");
  }
  if (res.status === 401 && token) {
    setToken(null);
    window.location.assign("/connexion");
  }
  if (!res.ok) {
    let msg = `Erreur ${res.status}`;
    try {
      const data = await res.json();
      if (typeof data.detail === "string") msg = data.detail;
      else if (Array.isArray(data.detail)) msg = data.detail.map((d: { msg: string }) => d.msg).join(" ; ");
    } catch {
      /* corps non JSON */
    }
    throw new ApiError(res.status, msg);
  }
  return (res.status === 204 ? undefined : await res.json()) as T;
}

export type Me = {
  user: { username: string; full_name: string };
  account: { id: string; holder_name: string | null; balance: number | null };
  alerts_pending: number;
};
export type Operation = {
  ref: string;
  occurred_at: string;
  type: string;
  direction: "debit" | "credit";
  amount: number;
  counterparty: string | null;
  flagged: boolean;
};
export type ClientAlert = {
  ref: string;
  created_at: string;
  operation: { ref: string; occurred_at: string; type: string; amount: number; beneficiary: string | null } | null;
  message: string;
  closed: boolean;
  client_response: { recognized: boolean; at: string } | null;
};

// Même format que la plateforme : PaySim n'indique pas de devise.
const amountFmt = new Intl.NumberFormat("fr-FR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const money = (v: number | null | undefined) => (v == null ? "—" : amountFmt.format(v));

export const dateTime = (iso: string) =>
  new Date(iso).toLocaleString("fr-FR", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });
