"use client";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { MarketShell } from "@/features/marketplace/marketplace";

type Action = { id: string; reason: string; createdAt: string };
type Appeal = { id: string; details: string; status: string; createdAt: string };
type Result = { data: { actions: Action[]; appeals: Appeal[] }; meta: { page: number; limit: number; actionsTotal: number; appealsTotal: number } };

export function SuspensionAppeals() {
  const [email, setEmail] = useState(""), [password, setPassword] = useState(""), [details, setDetails] = useState(""), [actionId, setActionId] = useState("");
  const [result, setResult] = useState<Result>(), [page, setPage] = useState(1), [signedIn, setSignedIn] = useState(false), [loading, setLoading] = useState(true), [busy, setBusy] = useState(false), [error, setError] = useState(""), [notice, setNotice] = useState("");
  const load = useCallback(async () => {
    setLoading(true);
    try {
      const response = await fetch(`/api/v1/appeals?page=${page}`, { cache: "no-store" });
      if (response.status === 401) { setSignedIn(false); setResult(undefined); return; }
      if (!response.ok) throw new Error("Appeals could not be loaded. Please try again.");
      setResult(await response.json()); setSignedIn(true); setError("");
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Please try again."); }
    finally { setLoading(false); }
  }, [page]);
  useEffect(() => { void Promise.resolve().then(load); }, [load]);
  async function login(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBusy(true); setError(""); setNotice("");
    try {
      const response = await fetch("/api/v1/appeals/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email, password }) });
      if (!response.ok) throw new Error(response.status === 429 ? "Too many attempts. Please wait and try again." : response.status === 401 ? "The email or password is incorrect, or appeal access is unavailable." : "Could not sign in. Please try again.");
      setPassword(""); await load();
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Please try again."); } finally { setBusy(false); }
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBusy(true); setError(""); setNotice("");
    try {
      const response = await fetch("/api/v1/appeals", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ actionId, details }) });
      if (response.status === 401) { setSignedIn(false); setResult(undefined); throw new Error("Your appeal session expired. Sign in again; your draft is saved on this page."); }
      if (!response.ok) throw new Error("Your appeal could not be submitted. Please try again.");
      setDetails(""); setNotice("Appeal submitted for administrator review."); await load();
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Please try again."); } finally { setBusy(false); }
  }
  return <MarketShell><div className="profile-heading"><h1>Appeal a suspension</h1><p>Sign in to view your suspension and submit an appeal. This access is limited to appeals.</p></div>
    {error && <p role="alert" className="auth-error">{error}</p>}{notice && <p role="status">{notice}</p>}
    {loading ? <p role="status">Loading appeal access…</p> : !signedIn ? <section className="profile-section"><h2>Sign in for appeal access</h2><form className="profile-form" onSubmit={login}><label>Email address<input type="email" autoComplete="email" required maxLength={320} value={email} onChange={(event) => setEmail(event.target.value)} /></label><label>Password<input type="password" autoComplete="current-password" required value={password} onChange={(event) => setPassword(event.target.value)} /></label><button className="profile-button" disabled={busy}>{busy ? "Signing in…" : "Sign in"}</button></form></section> : result && <>
      <section className="profile-section"><h2>Suspension actions</h2>{result.data.actions.length ? <form className="profile-form" onSubmit={submit}><label>Suspension<select required value={actionId} onChange={(event) => setActionId(event.target.value)}><option value="">Select a suspension</option>{result.data.actions.map((action) => <option key={action.id} value={action.id}>{new Date(action.createdAt).toLocaleDateString()} — {action.reason}</option>)}</select></label><label>Why are you appealing?<textarea required maxLength={2000} value={details} onChange={(event) => setDetails(event.target.value)} /></label><button className="profile-button" disabled={busy || !actionId}>{busy ? "Submitting…" : "Submit appeal"}</button></form> : <p className="profile-empty">No suspension actions on this page.</p>}</section>
      <section className="profile-section"><h2>Your appeals</h2>{result.data.appeals.length ? <ul className="profile-list">{result.data.appeals.map((appeal) => <li key={appeal.id}><div><strong>{appeal.status.toLowerCase()}</strong><p>{appeal.details}</p><span>{new Date(appeal.createdAt).toLocaleDateString()}</span></div></li>)}</ul> : <p className="profile-empty">No appeals on this page.</p>}
        {Math.max(result.meta.actionsTotal, result.meta.appealsTotal) > result.meta.limit && <div className="profile-options market-pagination"><button className="profile-button secondary" disabled={busy || page <= 1} onClick={() => setPage(page - 1)}>Previous</button><span>Page {page}</span><button className="profile-button secondary" disabled={busy || page * result.meta.limit >= Math.max(result.meta.actionsTotal, result.meta.appealsTotal)} onClick={() => setPage(page + 1)}>Next</button></div>}
      </section><button className="profile-button secondary" disabled={busy} onClick={() => { setBusy(true); void fetch("/api/v1/appeals/logout", { method: "POST" }).then((response) => { if (!response.ok) throw new Error("Could not sign out. Please try again."); setSignedIn(false); setResult(undefined); setNotice("Signed out of appeal access."); }).catch((cause) => setError(cause.message)).finally(() => setBusy(false)); }}>Sign out of appeal access</button>
    </>}
  </MarketShell>;
}
