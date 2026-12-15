"use client";
import { useEffect, useState } from "react";
import { MarketShell } from "@/features/marketplace/marketplace";
import { ReportForm } from "./report-form";
type Report = { id: string; reason: string; details: string; status: string; createdAt: string; appealActionId: string | null };
type Result = { data: Report[]; meta: { page: number; limit: number; total: number } };
export function MyReports({ appealId }: { appealId?: string }) {
  const [page, setPage] = useState(1), [revision, setRevision] = useState(0), [result, setResult] = useState<Result>(), [error, setError] = useState("");
  useEffect(() => { let active = true; async function load() {
    try { let response = await fetch(`/api/v1/reports/mine?page=${page}`, { cache: "no-store" });
      if (response.status === 401 && (await fetch("/api/v1/auth/refresh", { method: "POST" })).ok) response = await fetch(`/api/v1/reports/mine?page=${page}`, { cache: "no-store" });
      if (!response.ok) throw new Error(response.status === 401 ? "Please sign in to see your reports." : "Reports could not be loaded.");
      const data = await response.json(); if (active) { setResult(data); setError(""); }
    } catch (cause) { if (active) setError(cause instanceof Error ? cause.message : "Please try again."); }
  } void load(); return () => { active = false; }; }, [page, revision]);
  return <MarketShell><div className="profile-heading"><h1>Your reports</h1><p>Follow the status of your reports and appeals.</p></div>{appealId && <section className="profile-section"><h2>Appeal a content decision</h2><ReportForm targetType="APPEAL" targetId={appealId} onSubmitted={() => { setPage(1); setRevision((value) => value + 1); }} /></section>}
    <section className="profile-section"><h2>Submitted</h2>{error ? <p role="alert" className="auth-error">{error}</p> : !result || result.meta.page !== page ? <p role="status">Loading reports…</p> : result.data.length ? <ul className="profile-list">{result.data.map((item) => <li key={item.id}><div><strong>{item.appealActionId ? "Appeal" : item.reason.toLowerCase()} · {item.status.toLowerCase()}</strong><p>{item.details}</p><span>{new Date(item.createdAt).toLocaleDateString()}</span></div></li>)}</ul> : <p className="profile-empty">You haven’t submitted any reports yet.</p>}
      {result && result.meta.total > result.meta.limit && <div className="profile-options market-pagination"><button className="profile-button secondary" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</button><span>Page {page}</span><button className="profile-button secondary" disabled={page * result.meta.limit >= result.meta.total} onClick={() => setPage(page + 1)}>Next</button></div>}
    </section></MarketShell>;
}
