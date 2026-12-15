"use client";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { MarketShell } from "@/features/marketplace/marketplace";

type Notification = { id: string; type: string; message: string; entityId: string | null; readAt: string | null; createdAt: string };
type Meta = { page: number; limit: number; total: number; unread: number };
type Preferences = { reminderEmail: boolean; reviewEmail: boolean };
async function api<T>(path: string, init?: RequestInit): Promise<{ data: T; meta?: Meta }> {
  const options = { ...init, cache: "no-store" as const, headers: { "content-type": "application/json" } };
  let response = await fetch(`/api/v1${path}`, options);
  if (response.status === 401 && (await fetch("/api/v1/auth/refresh", { method: "POST" })).ok) response = await fetch(`/api/v1${path}`, options);
  const result = await response.json();
  if (!response.ok) throw new Error(response.status === 401 ? "Please sign in to see your notifications." : result.error?.message ?? "The request could not be completed.");
  return result;
}
const patch = (value: unknown): RequestInit => ({ method: "PATCH", body: JSON.stringify(value) });
export function Notifications() {
  const [items, setItems] = useState<Notification[]>([]), [meta, setMeta] = useState<Meta>(), [page, setPage] = useState(1);
  const [preferences, setPreferences] = useState<Preferences>(), [loading, setLoading] = useState(true), [busy, setBusy] = useState(false), [error, setError] = useState(""), [notice, setNotice] = useState("");
  const [listError, setListError] = useState(""), [preferenceError, setPreferenceError] = useState(""), [preferenceLoading, setPreferenceLoading] = useState(true);
  const requestVersion = useRef(0);
  const load = useCallback(async () => {
    const version = ++requestVersion.current;
    try {
      const result = await api<Notification[]>(`/notifications?page=${page}&limit=20`);
      if (version === requestVersion.current) { setItems(result.data); setMeta(result.meta); setListError(""); }
      return true;
    } catch (cause) {
      if (version === requestVersion.current) setListError(cause instanceof Error ? cause.message : "Notifications could not be loaded.");
      return false;
    } finally { if (version === requestVersion.current) setLoading(false); }
  }, [page]);
  const loadPreferences = useCallback(async () => {
    setPreferenceLoading(true); setPreferenceError("");
    try { setPreferences((await api<Preferences>("/me/notification-preferences")).data); }
    catch (cause) { setPreferenceError(cause instanceof Error ? cause.message : "Preferences could not be loaded."); }
    finally { setPreferenceLoading(false); }
  }, []);
  useEffect(() => {
    const versionRef = requestVersion;
    void Promise.resolve().then(load);
    const poll = () => { if (document.visibilityState === "visible") void load(); };
    const timer = window.setInterval(poll, 30_000); document.addEventListener("visibilitychange", poll);
    return () => { versionRef.current++; window.clearInterval(timer); document.removeEventListener("visibilitychange", poll); };
  }, [load]);
  useEffect(() => { void Promise.resolve().then(loadPreferences); }, [loadPreferences]);
  async function perform(work: () => Promise<void>, message: string) {
    setBusy(true); setError(""); setNotice("");
    try { await work(); setNotice(message); await load(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "Please try again."); }
    finally { setBusy(false); }
  }
  return <MarketShell><div className="profile-heading"><h1>Notifications</h1><p>Keep up with your exchanges and manage optional email.</p></div>
    <div className="session-feedback" aria-live="polite">{error && <p className="auth-error" role="alert">{error}</p>}{notice && <p role="status">{notice}</p>}</div>
    <section className="profile-section"><h2>Updates {meta ? `(${meta.unread} unread)` : ""}</h2><button className="profile-button secondary" disabled={busy || !meta?.unread} onClick={() => void perform(async () => { await api("/notifications/read-all", { method: "POST" }); }, "All notifications marked as read.")}>Mark all as read</button>
      {loading ? <p role="status">Loading notifications…</p> : listError ? <div><p role="alert">{listError}</p><button className="profile-button secondary" disabled={busy} onClick={() => { setLoading(true); void load(); }}>Try again</button>{page > 1 && <button className="profile-button secondary" disabled={busy} onClick={() => { setLoading(true); setPage(page - 1); }}>Previous page</button>}</div> : !items.length ? <p className="profile-empty">No notifications to show.</p> : <ul className="profile-list">{items.map((item) => <li key={item.id}><div><strong>{item.readAt ? "Read" : "Unread"}</strong><p>{item.message}</p><span>{new Intl.DateTimeFormat("en", { dateStyle: "medium", timeStyle: "short" }).format(new Date(item.createdAt))}</span>{item.type === "moderation.hidden" && item.entityId ? <Link href={`/reports?appeal=${encodeURIComponent(item.entityId)}`}>Appeal this decision</Link> : item.type.startsWith("proposal.") ? <Link href="/proposals" aria-label={`View proposals: ${item.message}`}>View proposals</Link> : item.entityId && (item.type.startsWith("session.") || item.type.startsWith("review.")) ? <Link href={`/sessions?session=${encodeURIComponent(item.entityId)}`} aria-label={`View session: ${item.message}`}>View session</Link> : null}</div><button className="profile-button secondary" aria-label={`${item.readAt ? "Mark unread" : "Mark read"}: ${item.message}`} disabled={busy} onClick={() => void perform(async () => { await api(`/notifications/${item.id}`, patch({ read: !item.readAt })); }, item.readAt ? "Marked as unread." : "Marked as read.")}>{item.readAt ? "Mark unread" : "Mark read"}</button></li>)}</ul>}
      {!listError && meta && meta.page === page && meta.total > meta.limit && <div className="profile-options market-pagination"><button className="profile-button secondary" disabled={busy || loading || page <= 1} onClick={() => { setLoading(true); setPage(page - 1); }}>Previous page</button><span>Page {page} of {Math.ceil(meta.total / meta.limit)}</span><button className="profile-button secondary" disabled={busy || loading || page * meta.limit >= meta.total} onClick={() => { setLoading(true); setPage(page + 1); }}>Next page</button></div>}
    </section><section className="profile-section"><h2>Email preferences</h2><p>Security and exchange emails are always enabled. In-app updates stay on.</p>{preferenceLoading ? <p role="status">Loading preferences…</p> : preferenceError ? <div><p role="alert">{preferenceError}</p><button className="profile-button secondary" onClick={() => void loadPreferences()}>Try again</button></div> : preferences && <div className="profile-form">{([ ["reminderEmail", "Session reminder emails"], ["reviewEmail", "Review emails"] ] as const).map(([key, label]) => <label className="profile-check-label notification-preference" key={key}><input type="checkbox" checked={preferences[key]} disabled={busy} onChange={(event) => { const value = event.target.checked, previous = preferences; setPreferences({ ...preferences, [key]: value }); void perform(async () => { try { const result = await api<Preferences>("/me/notification-preferences", patch({ [key]: value })); setPreferences(result.data); } catch (cause) { setPreferences(previous); throw cause; } }, "Email preference saved."); }} /> {label}</label>)}</div>}</section>
  </MarketShell>;
}
