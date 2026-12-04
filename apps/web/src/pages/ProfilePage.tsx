import { useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../api";
import { useAuth } from "../auth";
import { useLayout } from "../components/Layout";
import { useToast } from "../components/Toast";
import { errMsg, fullDate, timeAgo } from "../util";

export function ProfilePage() {
  const { user, setUser } = useAuth();
  return (
    <>
      <div className="page-head">
        <div>
          <h1>Profile</h1>
          <p className="muted">{user!.email}, {user!.role === "ADMIN" ? "admin" : "member"}</p>
        </div>
      </div>
      <div className="settings">
        <NameForm name={user!.name} onSaved={setUser} />
        <PasswordForm />
        <TokensSection />
        {user!.role === "ADMIN" && <WebhooksSection />}
      </div>
    </>
  );
}

function NameForm({ name, onSaved }: { name: string; onSaved: (u: Awaited<ReturnType<typeof api.updateProfile>>) => void }) {
  const toast = useToast();
  const [value, setValue] = useState(name);
  const m = useMutation({ mutationFn: () => api.updateProfile(value.trim()), onSuccess: (u) => (onSaved(u), toast({ message: "Name updated" })) });
  return (
    <section className="panel" aria-labelledby="name-h">
      <h2 id="name-h">Display name</h2>
      <form className="stack" onSubmit={(e: FormEvent) => (e.preventDefault(), m.mutate())}>
        <label>
          Name
          <input value={value} onChange={(e) => setValue(e.target.value)} required maxLength={80} />
        </label>
        {m.isError && <div className="banner error" role="alert">{errMsg(m.error)}</div>}
        <div><button className="btn primary" disabled={!value.trim() || value.trim() === name || m.isPending}>Save name</button></div>
      </form>
    </section>
  );
}

function PasswordForm() {
  const toast = useToast();
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const m = useMutation({
    mutationFn: () => api.changePassword(current, next),
    onSuccess: () => (setCurrent(""), setNext(""), toast({ message: "Password changed" })),
  });
  return (
    <section className="panel" aria-labelledby="pw-h">
      <h2 id="pw-h">Password</h2>
      <form className="stack" onSubmit={(e: FormEvent) => (e.preventDefault(), m.mutate())}>
        <label>
          Current password
          <input type="password" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} required />
        </label>
        <label>
          New password
          <input type="password" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} minLength={8} required />
          <small className="muted">At least 8 characters.</small>
        </label>
        {m.isError && <div className="banner error" role="alert">{errMsg(m.error)}</div>}
        <div><button className="btn primary" disabled={m.isPending}>Change password</button></div>
      </form>
    </section>
  );
}

function TokensSection() {
  const qc = useQueryClient();
  const [name, setName] = useState("");
  const [fresh, setFresh] = useState<string | null>(null);
  const tokens = useQuery({ queryKey: ["tokens"], queryFn: api.tokens });
  const create = useMutation({
    mutationFn: () => api.createToken(name.trim()),
    onSuccess: (r) => (setFresh(r.token), setName(""), qc.invalidateQueries({ queryKey: ["tokens"] })),
  });
  const revoke = useMutation({ mutationFn: (id: number) => api.revokeToken(id), onSuccess: () => qc.invalidateQueries({ queryKey: ["tokens"] }) });

  return (
    <section className="panel" aria-labelledby="tok-h">
      <h2 id="tok-h">API tokens</h2>
      <p className="muted">Use a token as <code>Authorization: Bearer tkt_...</code> from scripts and CI. It acts as you.</p>
      {fresh && (
        <div className="banner token-new" role="status">
          Copy this token now, it won't be shown again:
          <code className="token-value">{fresh}</code>
          <button className="btn small" onClick={() => navigator.clipboard?.writeText(fresh)}>Copy</button>
          <button className="btn-link" onClick={() => setFresh(null)}>Hide</button>
        </div>
      )}
      <form className="row" onSubmit={(e: FormEvent) => (e.preventDefault(), name.trim() && create.mutate())}>
        <input aria-label="Token name" placeholder="Token name, e.g. ci" value={name} onChange={(e) => setName(e.target.value)} maxLength={60} />
        <button className="btn primary" disabled={!name.trim() || create.isPending}>Create token</button>
      </form>
      {create.isError && <div className="banner error" role="alert">{errMsg(create.error)}</div>}
      {tokens.data && tokens.data.length > 0 && (
        <ul className="rows">
          {tokens.data.map((t) => (
            <li key={t.id}>
              <span><strong>{t.name}</strong> <code>{t.prefix}...</code></span>
              <span className="muted" title={t.lastUsedAt ? fullDate(t.lastUsedAt) : undefined}>
                {t.lastUsedAt ? `used ${timeAgo(t.lastUsedAt)}` : "never used"}
              </span>
              <button className="btn danger small" onClick={() => window.confirm(`Revoke "${t.name}"?`) && revoke.mutate(t.id)}>Revoke</button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function WebhooksSection() {
  const qc = useQueryClient();
  const { project } = useLayout();
  const [url, setUrl] = useState("");
  const [secret, setSecret] = useState("");
  const [scoped, setScoped] = useState(false);
  const hooks = useQuery({ queryKey: ["webhooks"], queryFn: api.webhooks });
  const create = useMutation({
    mutationFn: () => api.createWebhook(url.trim(), secret, scoped ? project.id : null),
    onSuccess: () => (setUrl(""), setSecret(""), qc.invalidateQueries({ queryKey: ["webhooks"] })),
  });
  const remove = useMutation({ mutationFn: (id: number) => api.deleteWebhook(id), onSuccess: () => qc.invalidateQueries({ queryKey: ["webhooks"] }) });

  return (
    <section className="panel" aria-labelledby="hook-h">
      <h2 id="hook-h">Webhooks</h2>
      <p className="muted">
        Ticketing POSTs JSON to these URLs when tickets change, signed with <code>X-Ticketing-Signature</code> (HMAC SHA-256) when a secret is set.
        GitHub can post to <code>/api/integrations/github</code> to link commits and pull requests (set <code>GITHUB_WEBHOOK_SECRET</code>).
      </p>
      <form className="stack" onSubmit={(e: FormEvent) => (e.preventDefault(), url.trim() && create.mutate())}>
        <div className="grid2">
          <label>
            URL
            <input type="url" placeholder="https://example.com/hooks/ticketing" value={url} onChange={(e) => setUrl(e.target.value)} required />
          </label>
          <label>
            Secret
            <input value={secret} onChange={(e) => setSecret(e.target.value)} placeholder="Optional" maxLength={100} />
          </label>
        </div>
        <label className="check-label">
          <input type="checkbox" checked={scoped} onChange={(e) => setScoped(e.target.checked)} />
          Only for {project.name} ({project.key})
        </label>
        {create.isError && <div className="banner error" role="alert">{errMsg(create.error)}</div>}
        <div><button className="btn primary" disabled={!url.trim() || create.isPending}>Add webhook</button></div>
      </form>
      {hooks.data && hooks.data.length > 0 && (
        <ul className="rows">
          {hooks.data.map((h) => (
            <li key={h.id}>
              <span className="hook-url">{h.url}</span>
              <span className="muted">{h.projectId ? "one project" : "all projects"}</span>
              <button className="btn danger small" onClick={() => window.confirm("Remove this webhook?") && remove.mutate(h.id)}>Remove</button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
