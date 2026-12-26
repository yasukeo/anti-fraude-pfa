import { useState, type FormEvent } from "react";
import { api, useApi } from "../../api";
import { useAuth } from "../../auth";
import { Button, Card, ErrorBox, Field, Input, Loading, PageHeader, Select, Table } from "../../components/ui";
import { fmtDate } from "../../format";
import type { Role, User } from "../../types";

const ROLE_LABELS: Record<Role, string> = { admin: "Administrateur", analyst: "Analyste", client: "Client" };
const EMPTY_FORM = { username: "", full_name: "", email: "", role: "analyst", password: "", account_id: "" };

export default function Users() {
  const { user: me } = useAuth();
  const users = useApi<User[]>("/users");
  const [form, setForm] = useState(EMPTY_FORM);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const create = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    try {
      await api("/users", {
        method: "POST",
        json: { ...form, email: form.email || null, account_id: form.role === "client" ? form.account_id.trim() : null },
      });
      setNotice(`Compte « ${form.username} » créé.`);
      setForm(EMPTY_FORM);
      users.reload();
    } catch (err) {
      setError((err as Error).message);
    }
  };
  const update = async (u: User, changes: Partial<User> & { password?: string }) => {
    setError(null);
    setNotice(null);
    try {
      await api(`/users/${u.id}`, { method: "PATCH", json: changes });
      users.reload();
    } catch (err) {
      setError((err as Error).message);
    }
  };
  const resetPassword = (u: User) => {
    const pwd = window.prompt(`Nouveau mot de passe pour ${u.username} (8 caractères minimum)`);
    if (pwd) void update(u, { password: pwd }).then(() => setNotice(`Mot de passe de « ${u.username} » modifié.`));
  };

  return (
    <>
      <PageHeader eyebrow="Administration" title="Utilisateurs et rôles" subtitle="L'administrateur gère la plateforme ; l'analyste traite les alertes ; le client, rattaché à son compte bancaire, utilise l'application client." />
      <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_340px]">
        <Card bodyClass="p-0">
          {error && <div className="p-4"><ErrorBox message={error} /></div>}
          {notice && <p className="border-b border-rule-2 bg-mint px-4 py-2 text-sm">{notice}</p>}
          {users.loading && !users.data && <Loading />}
          {users.data && (
            <Table head={["Identifiant", "Nom", "Rôle", "Statut", "Dernière connexion", "Actions"]}>
              {users.data.map((u) => (
                <tr key={u.id}>
                  <td className="font-mono text-xs">{u.username}</td>
                  <td>
                    {u.full_name}
                    <span className="block text-xs text-muted">{u.role === "client" ? `Compte ${u.account_id}` : u.email}</span>
                  </td>
                  <td>
                    <Select
                      value={u.role}
                      disabled={u.id === me?.id}
                      onChange={(e) => update(u, { role: e.target.value as Role })}
                      className="w-40 py-1 text-xs"
                      aria-label={`Rôle de ${u.username}`}
                    >
                      {Object.entries(ROLE_LABELS).map(([k, v]) => (
                        <option key={k} value={k}>{v}</option>
                      ))}
                    </Select>
                  </td>
                  <td className={u.is_active ? "text-xs text-low" : "text-xs text-stamp"}>{u.is_active ? "Actif" : "Désactivé"}</td>
                  <td className="font-mono text-xs">{fmtDate(u.last_login_at)}</td>
                  <td className="space-x-1 whitespace-nowrap">
                    <Button size="sm" disabled={u.id === me?.id} onClick={() => update(u, { is_active: !u.is_active })}>
                      {u.is_active ? "Désactiver" : "Réactiver"}
                    </Button>
                    <Button size="sm" tone="ghost" onClick={() => resetPassword(u)}>Mot de passe</Button>
                  </td>
                </tr>
              ))}
            </Table>
          )}
        </Card>
        <Card title="Créer un compte">
          <form onSubmit={create} className="space-y-3">
            <Field label="Identifiant">
              <Input required minLength={3} pattern="[A-Za-z0-9_.\-]+" value={form.username} onChange={(e) => setForm({ ...form, username: e.target.value })} />
            </Field>
            <Field label="Nom complet">
              <Input required minLength={2} value={form.full_name} onChange={(e) => setForm({ ...form, full_name: e.target.value })} />
            </Field>
            <Field label="Courriel (optionnel)">
              <Input type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
            </Field>
            <Field label="Rôle">
              <Select value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value })}>
                <option value="analyst">Analyste</option>
                <option value="admin">Administrateur</option>
                <option value="client">Client</option>
              </Select>
            </Field>
            {form.role === "client" && (
              <Field label="Compte bancaire" hint="Identifiant du compte client, par exemple C1039979813.">
                <Input required pattern="C[0-9]+" value={form.account_id} onChange={(e) => setForm({ ...form, account_id: e.target.value })} />
              </Field>
            )}
            <Field label="Mot de passe initial" hint="8 caractères minimum.">
              <Input type="password" required minLength={8} value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} />
            </Field>
            <Button tone="primary" type="submit" className="w-full">Créer le compte</Button>
          </form>
        </Card>
      </div>
    </>
  );
}
