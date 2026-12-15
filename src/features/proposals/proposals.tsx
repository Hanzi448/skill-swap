"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { MarketShell } from "@/features/marketplace/marketplace";

type Terms = { offeredSkillId: string; requestedSkillId: string; scope: string; durationMinutes: number; mode: "REMOTE" | "ONSITE" };
type Skill = { id: string; name: string };
type Revision = { id: string; sequence: number; authorId: string; scope: string; durationMinutes: number; mode: string; createdAt: string; offeredSkill: Skill; requestedSkill: Skill };
type Proposal = { id: string; memberA: { id: string; name: string }; memberB: { id: string; name: string }; status: string; currentRevisionId: string; expiresAt: string; revisions: Revision[]; session: { id: string; status: string } | null };
type Meta = { page: number; limit: number; total: number };
type Result<T> = { data: T; meta?: Meta };
const emptyTerms: Terms = { offeredSkillId: "", requestedSkillId: "", scope: "", durationMinutes: 60, mode: "REMOTE" };

async function api<T>(path: string, init?: RequestInit): Promise<Result<T>> {
  const options = { ...init, cache: "no-store" as const };
  let response = await fetch(`/api/v1${path}`, options);
  if (response.status === 401 && (await fetch("/api/v1/auth/refresh", { method: "POST" })).ok) response = await fetch(`/api/v1${path}`, options);
  const result = await response.json();
  if (!response.ok) throw new Error(result.error?.message ?? "The request could not be completed.");
  return result;
}
const send = (value: unknown): RequestInit => ({ method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(value) });
const date = (value: string) => new Intl.DateTimeFormat("en", { dateStyle: "medium", timeStyle: "short" }).format(new Date(value));

function TermsForm({ value, onChange, skills, submit, label, busy }: { value: Terms; onChange: (terms: Terms) => void; skills: Skill[]; submit: () => void; label: string; busy: boolean }) {
  return <form className="profile-form" onSubmit={(event) => { event.preventDefault(); submit(); }}>
    <p>Skills are from your perspective: what you offer and what you request.</p>
    <div className="profile-fields"><label>Your offered skill<select required value={value.offeredSkillId} onChange={(event) => onChange({ ...value, offeredSkillId: event.target.value })}><option value="">Choose a skill</option>{skills.map((skill) => <option key={skill.id} value={skill.id}>{skill.name}</option>)}</select></label><label>Your requested skill<select required value={value.requestedSkillId} onChange={(event) => onChange({ ...value, requestedSkillId: event.target.value })}><option value="">Choose a skill</option>{skills.map((skill) => <option key={skill.id} value={skill.id}>{skill.name}</option>)}</select></label></div>
    <label>What will you exchange?<textarea required maxLength={2000} rows={4} value={value.scope} onChange={(event) => onChange({ ...value, scope: event.target.value })} /></label>
    <div className="profile-fields"><label>Duration in minutes<input required type="number" min={15} max={480} value={value.durationMinutes} onChange={(event) => onChange({ ...value, durationMinutes: Number(event.target.value) })} /></label><label>Delivery<select value={value.mode} onChange={(event) => onChange({ ...value, mode: event.target.value === "ONSITE" ? "ONSITE" : "REMOTE" })}><option value="REMOTE">Remote</option><option value="ONSITE">In person</option></select></label></div>
    <button className="profile-button" disabled={busy}>{label}</button>
  </form>;
}

export function Proposals({ recipientId }: { recipientId: string }) {
  const [items, setItems] = useState<Proposal[]>([]), [meta, setMeta] = useState<Meta>(), [page, setPage] = useState(1);
  const [actorId, setActorId] = useState(""), [recipient, setRecipient] = useState<{ id: string; name: string }>(), [skills, setSkills] = useState<Skill[]>([]);
  const [terms, setTerms] = useState<Terms>(emptyTerms), [counter, setCounter] = useState<Terms>(emptyTerms), [counterId, setCounterId] = useState("");
  const [loading, setLoading] = useState(true), [busy, setBusy] = useState(false), [error, setError] = useState(""), [listError, setListError] = useState(""), [feedback, setFeedback] = useState("");
  const load = useCallback(async () => {
    try { const result = await api<Proposal[]>(`/proposals?page=${page}&limit=10`); setItems(result.data); setMeta(result.meta); setListError(""); }
    catch { setItems([]); setMeta(undefined); setListError("Proposals could not be loaded. Please try again."); throw new Error("Could not refresh proposals."); }
  }, [page]);
  useEffect(() => { let active = true; void Promise.resolve().then(load).catch(() => {}).finally(() => { if (active) setLoading(false); }); return () => { active = false; }; }, [load]);
  useEffect(() => {
    let active = true;
    async function setup() {
      const me = await api<{ id: string }>("/me");
      const all: Skill[] = [];
      for (let index = 1; index <= 10000; index++) { const result = await api<Skill[]>(`/skills?page=${index}&limit=100`); all.push(...result.data); if (!result.meta || all.length >= result.meta.total || !result.data.length) break; }
      const person = recipientId ? (await api<{ id: string; name: string }>(`/members/${encodeURIComponent(recipientId)}`)).data : undefined;
      if (active) { setActorId(me.data.id); setSkills(all); setRecipient(person); }
    }
    void setup().catch((cause) => { if (active) setError(cause.message); });
    return () => { active = false; };
  }, [recipientId]);
  async function perform(work: () => Promise<void>, message: string) {
    if (busy) return; setBusy(true); setError(""); setFeedback("");
    try {
      await work();
      setFeedback(message);
      try { await load(); } catch { setFeedback(`${message} The list could not be refreshed; try again below.`); }
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Please try again."); } finally { setBusy(false); }
  }
  function act(proposal: Proposal, action: string, extra?: Terms) {
    if (["REJECT", "WITHDRAW", "CANCEL"].includes(action) && !window.confirm(`${action[0]}${action.slice(1).toLowerCase()} this proposal?`)) return;
    void perform(async () => { await api(`/proposals/${proposal.id}/actions`, send({ action, expectedRevisionId: proposal.currentRevisionId, ...(extra ? { terms: extra } : {}) })); setCounterId(""); }, "Proposal updated.");
  }
  return <MarketShell><div className="profile-heading"><h1>Proposals</h1><p>Review exchange terms and respond to offers.</p></div>
    <div aria-live="polite">{feedback && <p role="status">{feedback}</p>}{error && <p className="auth-error" role="alert">{error}</p>}</div>
    {recipient && recipient.id !== actorId && <section className="profile-section"><h2>Propose an exchange with {recipient.name}</h2><p>Proposals expire seven days after they are created.</p><TermsForm value={terms} onChange={setTerms} skills={skills} busy={busy} label="Send proposal" submit={() => void perform(async () => { await api("/proposals", send({ ...terms, recipientId: recipient.id })); setTerms(emptyTerms); }, "Proposal sent.")} /></section>}
    {!recipientId && <p>To start a proposal, visit a member’s profile from the <Link href="/marketplace">marketplace</Link>.</p>}
    <section className="profile-section"><h2>Your exchanges</h2>{loading ? <p role="status">Loading proposals…</p> : listError ? <div role="alert"><p>{listError}</p><button className="profile-button secondary" type="button" onClick={() => { setLoading(true); void load().catch(() => {}).finally(() => setLoading(false)); }}>Try again</button></div> : !items.length ? <p className="profile-empty">No proposals yet.</p> : <ul className="profile-list">{items.map((proposal) => {
      const current = proposal.revisions.find((revision) => revision.id === proposal.currentRevisionId), other = actorId === proposal.memberA.id ? proposal.memberB : proposal.memberA;
      const responding = actorId && current && proposal.status === "PENDING" && current.authorId !== actorId;
      return <li key={proposal.id}><div><h3>Exchange with <Link href={`/members/${other.id}`}>{other.name}</Link></h3><p>Status: {proposal.status.toLowerCase()} {proposal.status === "PENDING" && `· expires ${date(proposal.expiresAt)}`}</p>{current && <div><h4>Current terms</h4><p>{current.authorId === actorId ? "You offer" : `${other.name} offers`} {current.offeredSkill.name} and {current.authorId === actorId ? "request" : "requests"} {current.requestedSkill.name}.</p><p>{current.scope}</p><p>{current.durationMinutes} minutes · {current.mode === "REMOTE" ? "Remote" : "In person"}</p></div>}
        <details><summary>Terms and history ({proposal.revisions.length})</summary><ol>{proposal.revisions.map((revision) => <li key={revision.id}><div><strong>Revision {revision.sequence}{revision.id === proposal.currentRevisionId ? " (current)" : ""}</strong><p>{revision.authorId === actorId ? "You offered" : `${other.name} offered`} {revision.offeredSkill.name} and requested {revision.requestedSkill.name}.</p><p>{revision.scope}</p><p>{revision.durationMinutes} minutes · {revision.mode === "REMOTE" ? "Remote" : "In person"} · {date(revision.createdAt)}</p></div></li>)}</ol></details>
        <div className="profile-options">{responding && <><button type="button" className="profile-button" disabled={busy} onClick={() => act(proposal, "ACCEPT")}>Accept</button><button type="button" className="profile-button secondary" disabled={busy} onClick={() => act(proposal, "REJECT")}>Reject</button><button type="button" className="profile-button secondary" disabled={busy} onClick={() => { setCounter({ offeredSkillId: current.requestedSkill.id, requestedSkillId: current.offeredSkill.id, scope: current.scope, durationMinutes: current.durationMinutes, mode: current.mode === "ONSITE" ? "ONSITE" : "REMOTE" }); setCounterId(proposal.id); }}>Counter</button></>}{proposal.status === "PENDING" && current?.authorId === actorId && <button type="button" className="profile-button secondary" disabled={busy} onClick={() => act(proposal, "WITHDRAW")}>Withdraw</button>}{proposal.status === "ACCEPTED" && <Link href={proposal.session ? `/sessions?session=${encodeURIComponent(proposal.session.id)}` : `/sessions?proposal=${encodeURIComponent(proposal.id)}`}>{proposal.session ? "View sessions" : "Schedule session"}</Link>}{proposal.status === "ACCEPTED" && proposal.session?.status !== "COMPLETED" && <button type="button" className="profile-button secondary" disabled={busy} onClick={() => act(proposal, "CANCEL")}>Cancel exchange</button>}</div>
        {counterId === proposal.id && <section><h4>Counteroffer</h4><TermsForm value={counter} onChange={setCounter} skills={skills} busy={busy} label="Send counteroffer" submit={() => act(proposal, "COUNTER", counter)} /><button type="button" className="profile-button secondary" onClick={() => setCounterId("")}>Discard counteroffer</button></section>}
      </div></li>;
    })}</ul>}{meta && meta.total > meta.limit && <div className="profile-options market-pagination"><button className="profile-button secondary" disabled={loading || page <= 1} onClick={() => { setLoading(true); setPage(page - 1); }}>Previous</button><span>Page {page} of {Math.ceil(meta.total / meta.limit)}</span><button className="profile-button secondary" disabled={loading || page * meta.limit >= meta.total} onClick={() => { setLoading(true); setPage(page + 1); }}>Next</button></div>}</section>
  </MarketShell>;
}
