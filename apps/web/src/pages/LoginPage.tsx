import { useState, type FormEvent } from "react";
import { api } from "../api";
import { useAuth } from "../auth";
import { errMsg } from "../util";
import { AsciiCrest } from "../components/AsciiCrest";

export function LoginPage() {
  const { login, register } = useAuth();
  // A reset link looks like /?reset=<token>
  const resetToken = new URLSearchParams(window.location.search).get("reset");
  const [mode, setMode] = useState<"login" | "register" | "forgot" | "reset">(resetToken ? "reset" : "login");
  const [notice, setNotice] = useState<string | null>(null);
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      if (mode === "login") await login(email, password);
      else if (mode === "register") await register(email, name, password);
      else if (mode === "forgot") {
        await api.forgot(email);
        setNotice("If that email has an account, a reset link is on its way. It expires in one hour.");
      } else {
        await api.reset(resetToken!, password);
        window.history.replaceState(null, "", "/login");
        setPassword("");
        setMode("login");
        setNotice("Password updated. Sign in with the new one.");
      }
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="login">
      <div className="login-side">
        <div className="login-crest">
          <AsciiCrest src="/boss-logo-512.png" label="BOSS, Business Owner Strategic System" />
        </div>
        <div className="login-copy">
          <h1>BOSS Tickets</h1>
          <p>Every bug, task and request gets a number, an owner and a history.</p>
        </div>
      </div>
      <div className="login-pane">
      <form className="login-form" onSubmit={submit}>
        {(mode === "login" || mode === "register") ? (
          <div className="tabs" role="tablist">
            <button type="button" role="tab" aria-selected={mode === "login"} onClick={() => (setMode("login"), setNotice(null), setError(null))}>Sign in</button>
            <button type="button" role="tab" aria-selected={mode === "register"} onClick={() => (setMode("register"), setNotice(null), setError(null))}>Create account</button>
          </div>
        ) : (
          <h2>{mode === "forgot" ? "Reset your password" : "Choose a new password"}</h2>
        )}
        {notice && <div className="banner notice" role="status">{notice}</div>}
        {mode === "register" && (
          <label>
            Name
            <input value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" required />
          </label>
        )}
        {mode !== "reset" && <label>
          Email
          <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" required autoFocus />
        </label>}
        {mode !== "forgot" && <label>
          {mode === "reset" ? "New password" : "Password"}
          <input
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete={mode === "login" ? "current-password" : "new-password"}
            minLength={mode === "register" || mode === "reset" ? 8 : undefined}
            required
          />
          {mode === "register" && <small className="muted">At least 8 characters. The first account created becomes the admin.</small>}
        </label>}
        {error && <div className="banner error" role="alert">{error}</div>}
        <button className="btn primary wide" disabled={busy}>
          {{ login: "Sign in", register: "Create account", forgot: "Send reset link", reset: "Set new password" }[mode]}
        </button>
        {mode === "login" && <button type="button" className="btn-link" onClick={() => (setMode("forgot"), setNotice(null), setError(null))}>Forgot your password?</button>}
        {(mode === "forgot" || mode === "reset") && <button type="button" className="btn-link" onClick={() => (setMode("login"), setNotice(null), setError(null))}>Back to sign in</button>}
      </form>
      </div>
    </div>
  );
}
