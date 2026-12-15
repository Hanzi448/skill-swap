"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { MarketShell } from "@/features/marketplace/marketplace";
import type { MatchScorer } from "./scoring";

type Breakdown = ReturnType<MatchScorer["score"]>;
type Match = { member: { id: string; name: string; location: string | null; remoteOk: boolean; onsiteOk: boolean }; score: number };
type Result = { data: Match[]; meta: { page: number; limit: number; total: number } };
type Detail = Breakdown & { member: { id: string; name: string } };

async function get<T>(path: string): Promise<T> {
  let response = await fetch(`/api/v1${path}`, { cache: "no-store" });
  if (response.status === 401) {
    const refresh = await fetch("/api/v1/auth/refresh", { method: "POST" });
    if (refresh.ok) response = await fetch(`/api/v1${path}`, { cache: "no-store" });
  }
  if (!response.ok) {
    if (response.status === 401) throw new Error("Please sign in to see your matches.");
    if (response.status === 403) throw new Error("Verify your email to see your matches.");
    throw new Error("Matches could not be loaded. Please try again.");
  }
  return response.json();
}

const percent = (value: number) => `${Number(value.toFixed(1))}%`;
const proficiency = (value: string) => value.toLowerCase();
const date = (value: string) => new Intl.DateTimeFormat("en", { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" }).format(new Date(value));

function Explanation({ data }: { data: Detail }) {
  const direction = (title: string, part: Breakdown["skill"]["viewerWants"]) => <div>
    <h4>{title}</h4>
    <p>{part.shared.length} of {part.wantedCount} wanted skills covered ({percent(part.coverage * 100)}).</p>
    {part.shared.length > 0 && <ul>{part.shared.map((skill) => <li key={skill.id}>{skill.name}: wanted at {proficiency(skill.wantedProficiency)}, offered at {proficiency(skill.offeredProficiency)}</li>)}</ul>}
  </div>;
  return <div className="match-explanation">
    <p>Skill score {percent(data.skill.score)} × 70% + availability score {percent(data.availability.score)} × 30% = <strong>{data.score}%</strong> (rounded).</p>
    {direction("Skills you want", data.skill.viewerWants)}
    {direction(`Skills ${data.member.name} wants`, data.skill.candidateWants)}
    <h4>Shared availability</h4>
    <p>{data.availability.sharedMinutes} shared minutes of {data.availability.unionMinutes} total available minutes in the seven days from {date(data.availability.horizonStart)} UTC.</p>
    {data.availability.sharedSlots.length ? <ul>{data.availability.sharedSlots.map((slot) => <li key={slot.start}>{date(slot.start)} – {date(slot.end)} UTC</li>)}</ul> : <p>No shared time in this period.</p>}
    <p>Proficiency is shown for context and does not change the score.</p>
  </div>;
}

function MatchRow({ match }: { match: Match }) {
  const [open, setOpen] = useState(false), [detail, setDetail] = useState<Detail>(), [error, setError] = useState(""), [loading, setLoading] = useState(false);
  async function toggle() {
    if (open) { setOpen(false); return; }
    setOpen(true);
    if (detail) return;
    setLoading(true); setError("");
    try { const result = await get<{ data: Detail }>(`/matches/${match.member.id}`); setDetail(result.data); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "Please try again."); }
    finally { setLoading(false); }
  }
  return <li className="match-row"><div className="match-row-heading"><div><Link href={`/members/${match.member.id}`}><strong>{match.member.name}</strong></Link><span>{[match.member.remoteOk && "Remote", match.member.onsiteOk && "In person", match.member.location].filter(Boolean).join(" · ") || "Delivery preferences not set"}</span></div><div className="match-score"><strong>{match.score}%</strong><span>{match.score >= 40 ? "Recommended" : "Below recommended score"}</span></div></div><button className="profile-button secondary" type="button" aria-expanded={open} onClick={() => void toggle()}>{open ? "Hide explanation" : "Explain score"}</button>{open && <div aria-live="polite">{loading && <p>Loading explanation…</p>}{error && <p role="alert">{error} Close and reopen to retry.</p>}{detail && <Explanation data={detail} />}</div>}</li>;
}

export function Matches() {
  const [mode, setMode] = useState(""), [location, setLocation] = useState(""), [query, setQuery] = useState(""), [page, setPage] = useState(1), [revision, setRevision] = useState(0);
  const [result, setResult] = useState<Result>(), [loading, setLoading] = useState(true), [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    const params = new URLSearchParams(query); params.set("page", String(page)); params.set("limit", "10");
    void get<Result>(`/matches?${params}`).then((value) => { if (active) { setResult(value); setError(""); } }).catch((cause) => { if (active) { setResult(undefined); setError(cause instanceof Error ? cause.message : "Please try again."); } }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [query, page, revision]);
  return <MarketShell><div className="profile-heading"><h1>Matches</h1><p>Compare skills and availability with other members.</p></div>
    <section className="profile-section"><h2>Filter matches</h2><p>Everyone is included by default. Filters do not change scores.</p>
      <form className="profile-form" onSubmit={(event) => { event.preventDefault(); const params = new URLSearchParams(); if (mode) params.set("mode", mode); if (location.trim()) params.set("location", location.trim()); setLoading(true); setPage(1); setQuery(params.toString()); setRevision((value) => value + 1); }}><div className="profile-fields"><label>Delivery<select value={mode} onChange={(event) => setMode(event.target.value)}><option value="">All modes</option><option value="REMOTE">Remote</option><option value="ONSITE">In person</option></select></label><label>Location<input value={location} onChange={(event) => setLocation(event.target.value)} maxLength={255} /></label></div><button className="profile-button" type="submit">Apply filters</button></form>
    </section>
    <section className="profile-section"><h2>People</h2><p>Scores of 40% or higher are recommended. Lower scores remain visible.</p>
      {loading ? <p role="status">Loading matches…</p> : error ? <div role="alert"><p>{error}</p><button className="profile-button secondary" type="button" onClick={() => { setLoading(true); setRevision((value) => value + 1); }}>Try again</button></div> : !result?.data.length ? <p className="profile-empty">No members match these filters.</p> : <ul className="profile-list match-list">{result.data.map((match) => <MatchRow key={match.member.id} match={match} />)}</ul>}
      {result && result.meta.total > result.meta.limit && <div className="profile-options market-pagination"><button className="profile-button secondary" type="button" disabled={loading || page <= 1} onClick={() => { setLoading(true); setPage(page - 1); }}>Previous</button><span>Page {page} of {Math.ceil(result.meta.total / result.meta.limit)}</span><button className="profile-button secondary" type="button" disabled={loading || page * result.meta.limit >= result.meta.total} onClick={() => { setLoading(true); setPage(page + 1); }}>Next</button></div>}
    </section>
  </MarketShell>;
}
