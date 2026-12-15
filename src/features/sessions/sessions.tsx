"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { MarketShell } from "@/features/marketplace/marketplace";
import { SessionReview } from "@/features/reviews/reviews";

type Person = { id: string; name: string };
type Reschedule = { id: string; proposedById: string; startAt: string; endAt: string; meetingLink: string | null; location: string | null; status: string };
type Session = { id: string; memberA: Person; memberB: Person; startAt: string; endAt: string; mode: "REMOTE" | "ONSITE"; meetingLink: string | null; location: string | null; proposedById: string; status: string; confirmedAAt: string | null; confirmedBAt: string | null; version: number; reschedules: Reschedule[] };
type Proposal = { id: string; status: string; memberA: Person; memberB: Person; currentRevisionId: string; session: { status: string } | null; revisions: { id: string; durationMinutes: number; mode: "REMOTE" | "ONSITE" }[] };
type Meta = { page: number; limit: number; total: number };
type Result<T> = { data: T; meta?: Meta };
type Form = { start: string; meeting: string };

async function api<T>(path: string, init?: RequestInit): Promise<Result<T>> {
  const options = { ...init, cache: "no-store" as const };
  let response = await fetch(`/api/v1${path}`, options);
  if (response.status === 401 && (await fetch("/api/v1/auth/refresh", { method: "POST" })).ok) response = await fetch(`/api/v1${path}`, options);
  const result = await response.json();
  if (!response.ok) throw new Error(result.error?.message ?? "The request could not be completed.");
  return result;
}
const post = (value: unknown): RequestInit => ({ method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(value) });
const date = (value: string) => new Intl.DateTimeFormat("en", { dateStyle: "medium", timeStyle: "short" }).format(new Date(value));
function range(anchor: Date, mode: "week" | "month") {
  const from = new Date(anchor.getFullYear(), anchor.getMonth(), mode === "month" ? 1 : anchor.getDate());
  if (mode === "week") from.setDate(from.getDate() - ((from.getDay() + 6) % 7));
  const to = new Date(from);
  if (mode === "week") to.setDate(to.getDate() + 7); else to.setMonth(to.getMonth() + 1);
  return { from, to };
}
function TimeForm({ mode, busy, onSubmit, feedback }: { mode: "REMOTE" | "ONSITE"; busy: boolean; onSubmit: (value: Form) => void; feedback?: React.ReactNode }) {
  const [value, setValue] = useState<Form>({ start: "", meeting: "" });
  return <form className="profile-form" onSubmit={(event) => { event.preventDefault(); onSubmit(value); }}>
    <label>Start date and time<input type="datetime-local" required value={value.start} onChange={(event) => setValue({ ...value, start: event.target.value })} /><span>Use your device’s local time zone.</span></label>
    <label>{mode === "REMOTE" ? "Meeting link" : "Meeting location"}<input type={mode === "REMOTE" ? "url" : "text"} required maxLength={mode === "REMOTE" ? 2048 : 255} value={value.meeting} onChange={(event) => setValue({ ...value, meeting: event.target.value })} /></label>
    {feedback}
    <button className="profile-button" disabled={busy}>Propose time</button>
  </form>;
}
function input(value: Form, mode: "REMOTE" | "ONSITE") {
  const time = new Date(value.start);
  if (Number.isNaN(time.getTime())) throw new Error("Choose a valid date and time.");
  return { startAt: time.toISOString(), ...(mode === "REMOTE" ? { meetingLink: value.meeting } : { location: value.meeting }) };
}

export function Sessions({ proposalId, sessionId }: { proposalId: string; sessionId: string }) {
  const [actor, setActor] = useState(""), [proposal, setProposal] = useState<Proposal>(), [items, setItems] = useState<Session[]>([]), [selected, setSelected] = useState<Session>();
  const [anchor, setAnchor] = useState<Date>(), [view, setView] = useState<"week" | "month">("week"), [page, setPage] = useState(1), [meta, setMeta] = useState<Meta>();
  const [busy, setBusy] = useState(false), [loading, setLoading] = useState(true), [error, setError] = useState(""), [listError, setListError] = useState(""), [feedback, setFeedback] = useState(""), [feedbackOwner, setFeedbackOwner] = useState(""), [rescheduling, setRescheduling] = useState("");
  useEffect(() => { let active = true; void api<{ id: string }>("/me").then((result) => { if (active) setActor(result.data.id); }).catch((cause) => { if (active) setError(cause.message); }); if (proposalId) void api<Proposal>(`/proposals/${encodeURIComponent(proposalId)}`).then((result) => { if (active) setProposal(result.data); }).catch((cause) => { if (active) setError(cause.message); }); if (sessionId) void api<Session>(`/sessions/${encodeURIComponent(sessionId)}`).then((result) => { if (active) { setSelected(result.data); setAnchor(new Date(result.data.startAt)); } }).catch((cause) => { if (active) { setError(cause.message); setAnchor(new Date()); } }); else void Promise.resolve().then(() => { if (active) setAnchor(new Date()); }); return () => { active = false; }; }, [proposalId, sessionId]);
  const load = useCallback(async () => {
    if (!anchor) return;
    const { from, to } = range(anchor, view);
    try { const result = await api<Session[]>(`/sessions?page=${page}&limit=20&from=${encodeURIComponent(from.toISOString())}&to=${encodeURIComponent(to.toISOString())}`); setItems(result.data); setMeta(result.meta); setListError(""); }
    catch { setItems([]); setMeta(undefined); setListError("Sessions could not be loaded. Please try again."); throw new Error("Could not refresh sessions."); }
  }, [anchor, view, page]);
  useEffect(() => { if (!anchor) return; let active = true; void Promise.resolve().then(load).catch(() => {}).finally(() => { if (active) setLoading(false); }); return () => { active = false; }; }, [load, anchor]);
  async function perform(work: () => Promise<void>, message: string, owner = "") {
    if (busy) return;
    setBusy(true); setError(""); setFeedback(""); setFeedbackOwner(owner);
    try { await work(); setFeedback(message); try { await load(); if (sessionId) setSelected((await api<Session>(`/sessions/${encodeURIComponent(sessionId)}`)).data); } catch { setFeedback(`${message} The calendar could not be refreshed.`); } }
    catch (cause) { setError(cause instanceof Error ? cause.message : "Please try again."); }
    finally { setBusy(false); }
  }
  function move(direction: number) {
    if (!anchor) return;
    const next = new Date(anchor);
    if (view === "week") next.setDate(next.getDate() + 7 * direction); else { next.setDate(1); next.setMonth(next.getMonth() + direction); }
    setLoading(true); setPage(1); setAnchor(next);
  }
  const revision = proposal?.revisions.find((item) => item.id === proposal.currentRevisionId), period = anchor && range(anchor, view);
  const showInlineFeedback = !!feedbackOwner && (selected?.id === feedbackOwner || items.some((item) => item.id === feedbackOwner));
  function renderSession(session: Session) {
    const other = session.memberA.id === actor ? session.memberB : session.memberA, pending = session.reschedules.find((item) => item.status === "PENDING"), ownComplete = session.memberA.id === actor ? session.confirmedAAt : session.confirmedBAt, otherComplete = session.memberA.id === actor ? session.confirmedBAt : session.confirmedAAt;
    const inlineFeedback = feedbackOwner === session.id && <div className="session-feedback" aria-live="polite">{feedback && <p role="status">{feedback}</p>}{error && <p role="alert" className="auth-error">{error}</p>}</div>;
    const showForm = rescheduling === session.id && session.status === "CONFIRMED" && !pending;
    const action = (name: "CONFIRM" | "CANCEL" | "COMPLETE") => { if (name === "CANCEL" && !window.confirm("Cancel this session?")) return; void perform(async () => { await api(`/sessions/${session.id}/actions`, post({ action: name, expectedVersion: session.version })); }, "Session updated.", session.id); };
    const respond = (name: "ACCEPT" | "REJECT" | "WITHDRAW") => { if (!pending) return; void perform(async () => { await api(`/sessions/${session.id}/reschedules/${pending.id}/actions`, post({ action: name, expectedVersion: session.version })); }, "Reschedule request updated.", session.id); };
    return <li key={session.id}><div><h3>Session with {other.name}</h3><p>{date(session.startAt)} – {date(session.endAt)}</p><p>Status: {session.status.toLowerCase().replaceAll("_", " ")}</p>{session.meetingLink ? <p><a href={session.meetingLink} target="_blank" rel="noreferrer">Open meeting link</a></p> : <p>Location: {session.location}</p>}
      {session.status === "CONFIRMED" || session.status === "COMPLETED" ? <p>Completion: you {ownComplete ? "confirmed" : "have not confirmed"} · {other.name} {otherComplete ? "confirmed" : "has not confirmed"}</p> : null}
      {pending && <div><p>New time proposed: {date(pending.startAt)} – {date(pending.endAt)}. The current booking stays in place until accepted.</p><p>{pending.meetingLink ? <a href={pending.meetingLink} target="_blank" rel="noreferrer">Proposed meeting link</a> : `Location: ${pending.location}`}</p><div className="profile-options">{pending.proposedById === actor ? <button type="button" disabled={busy} onClick={() => respond("WITHDRAW")}>Withdraw request</button> : <><button type="button" disabled={busy} onClick={() => respond("ACCEPT")}>Accept new time</button><button type="button" disabled={busy} onClick={() => respond("REJECT")}>Reject new time</button></>}</div></div>}
      <div className="profile-options">{session.status === "PENDING_CONFIRMATION" && session.proposedById !== actor && <button type="button" disabled={busy} onClick={() => action("CONFIRM")}>Confirm session</button>}{["PENDING_CONFIRMATION", "CONFIRMED"].includes(session.status) && <button type="button" disabled={busy} onClick={() => action("CANCEL")}>Cancel session</button>}{session.status === "CONFIRMED" && !ownComplete && new Date(session.endAt) <= new Date() && <button type="button" disabled={busy} onClick={() => action("COMPLETE")}>Confirm completion</button>}{session.status === "CONFIRMED" && !pending && <button type="button" disabled={busy} onClick={() => setRescheduling(session.id)}>Request a new time</button>}</div>
      {session.status === "COMPLETED" && <SessionReview sessionId={session.id} />}
      {!showForm && inlineFeedback}
      {showForm && <section className="profile-subform"><h4>Request a new time</h4><TimeForm mode={session.mode} busy={busy} feedback={inlineFeedback} onSubmit={(value) => void perform(async () => { await api(`/sessions/${session.id}/reschedules`, post({ ...input(value, session.mode), expectedVersion: session.version })); setRescheduling(""); }, "New time proposed.", session.id)} /><button type="button" onClick={() => setRescheduling("")}>Discard request</button></section>}
    </div></li>;
  }
  return <MarketShell><div className="profile-heading"><h1>Sessions</h1><p>Arrange your exchanges and keep track of what comes next.</p></div>
    {!showInlineFeedback && <div className="session-feedback" aria-live="polite">{feedback && <p role="status">{feedback}</p>}{error && <p role="alert" className="auth-error">{error}</p>}</div>}
    {proposal && proposal.status === "ACCEPTED" && !proposal.session && revision && <section className="profile-section"><h2>Propose a session</h2><p>With {actor === proposal.memberA.id ? proposal.memberB.name : proposal.memberA.name} · {revision.durationMinutes} minutes · {revision.mode === "REMOTE" ? "Remote" : "In person"}. The other member must confirm, and the time must fit both members’ availability.</p><TimeForm mode={revision.mode} busy={busy} onSubmit={(value) => void perform(async () => { const result = await api<Session>("/sessions", post({ proposalId: proposal.id, ...input(value, revision.mode) })); setProposal({ ...proposal, session: { status: result.data.status } }); setPage(1); setAnchor(new Date(result.data.startAt)); }, "Session time proposed.")} /></section>}
    {selected && <section className="profile-section"><h2>Selected session</h2><ul className="profile-list session-list">{renderSession(selected)}</ul></section>}
    <section className="profile-section"><h2>Calendar</h2><p>Times are shown in your device’s local time zone. Pending requests do not reserve time.</p>
      <div className="profile-options session-calendar-controls"><button type="button" className="profile-button secondary" aria-pressed={view === "week"} onClick={() => { if (view !== "week") { setLoading(true); setPage(1); setView("week"); } }}>Week</button><button type="button" className="profile-button secondary" aria-pressed={view === "month"} onClick={() => { if (view !== "month") { setLoading(true); setPage(1); setView("month"); } }}>Month</button><button type="button" className="profile-button secondary" onClick={() => move(-1)}>Previous</button><strong>{period && `${new Intl.DateTimeFormat("en", { dateStyle: "medium" }).format(period.from)} – ${new Intl.DateTimeFormat("en", { dateStyle: "medium" }).format(new Date(period.to.getTime() - 1))}`}</strong><button type="button" className="profile-button secondary" onClick={() => move(1)}>Next</button></div>
      {loading ? <p role="status">Loading sessions…</p> : listError ? <div role="alert"><p>{listError}</p><button type="button" className="profile-button secondary" onClick={() => { setLoading(true); void load().catch(() => {}).finally(() => setLoading(false)); }}>Try again</button></div> : !items.filter((item) => item.id !== selected?.id).length ? <p className="profile-empty">{items.length ? "No other sessions on this page." : `No sessions in this ${view}.`}</p> : <ul className="profile-list session-list">{items.filter((item) => item.id !== selected?.id).map(renderSession)}</ul>}
      {meta && meta.total > meta.limit && <div className="profile-options market-pagination"><button className="profile-button secondary" disabled={page <= 1} onClick={() => { setLoading(true); setPage(page - 1); }}>Previous page</button><span>Page {page} of {Math.ceil(meta.total / meta.limit)}</span><button className="profile-button secondary" disabled={page * meta.limit >= meta.total} onClick={() => { setLoading(true); setPage(page + 1); }}>Next page</button></div>}
    </section><p>To arrange a new exchange, visit your <Link href="/proposals">proposals</Link>.</p>
  </MarketShell>;
}
