"use client";
import { useEffect, useState } from "react";
import { ReportForm } from "@/features/moderation/report-form";

type Review = { id: string; rating: number; comment: string | null; createdAt: string };
type Own = { status: string; completedAt: string | null; review: Review | null; canSubmit: boolean; canEdit: boolean };
type PublicReview = Review & { reviewer: { id: string; name: string } };
type Meta = { page: number; limit: number; total: number; averageRating: number | null };

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const options = { ...init, cache: "no-store" as const };
  let response = await fetch(`/api/v1${path}`, options);
  if (response.status === 401 && (await fetch("/api/v1/auth/refresh", { method: "POST" })).ok) response = await fetch(`/api/v1${path}`, options);
  const body = await response.json();
  if (!response.ok) throw new Error(body.error?.message ?? "The request could not be completed.");
  return body as T;
}

export function SessionReview({ sessionId }: { sessionId: string }) {
  const [open, setOpen] = useState(false), [own, setOwn] = useState<Own>(), [rating, setRating] = useState(""), [comment, setComment] = useState(""), [busy, setBusy] = useState(false), [error, setError] = useState(""), [message, setMessage] = useState("");
  async function load() {
    setBusy(true); setError("");
    try { const { data } = await request<{ data: Own }>(`/sessions/${sessionId}/reviews`); setOwn(data); setRating(data.review ? String(data.review.rating) : ""); setComment(data.review?.comment ?? ""); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "Could not load your review."); }
    finally { setBusy(false); }
  }
  async function save(event: React.FormEvent) {
    event.preventDefault(); if (!own || busy) return;
    setBusy(true); setError(""); setMessage("");
    try {
      const { data } = await request<{ data: Review }>(own.review ? `/reviews/${own.review.id}` : `/sessions/${sessionId}/reviews`, { method: own.review ? "PATCH" : "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ rating: Number(rating), comment: comment || null }) });
      setOwn({ ...own, review: data, canSubmit: false, canEdit: true }); setMessage("Review saved.");
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Could not save your review."); }
    finally { setBusy(false); }
  }
  return <section className="profile-subform"><button type="button" className="profile-button secondary" onClick={() => { if (!open && !own) void load(); setOpen(!open); }}>{open ? "Close review" : "Your review"}</button>
    {open && <div><h4>Your review</h4><p>Reviews become public when you both submit or 14 days after completion. You can edit yours for 24 hours after submitting.</p>
      {busy && !own && <p role="status">Loading review…</p>}{error && <p role="alert" className="auth-error">{error}</p>}{message && <p role="status">{message}</p>}
      {!own && !busy && <button type="button" onClick={() => void load()}>Try again</button>}
      {own && (own.review ? own.canEdit : own.canSubmit) ? <form className="profile-form" onSubmit={(event) => void save(event)}>
        <label>Rating<select required value={rating} onChange={(event) => setRating(event.target.value)}><option value="">Choose a rating</option>{[1, 2, 3, 4, 5].map((value) => <option key={value} value={value}>{value} out of 5</option>)}</select></label>
        <label>Comment (optional)<textarea maxLength={2000} value={comment} onChange={(event) => setComment(event.target.value)} /></label>
        <button className="profile-button" disabled={busy}>{own.review ? "Save changes" : "Submit review"}</button>
      </form> : own?.review ? <p>Your rating: {own.review.rating} out of 5{own.review.comment ? ` — ${own.review.comment}` : ""}. The editing window has closed.</p> : own && <p>The review submission window has closed.</p>}
    </div>}
  </section>;
}

export function MemberReviews({ memberId }: { memberId: string }) {
  const [page, setPage] = useState(1), [items, setItems] = useState<PublicReview[]>(), [meta, setMeta] = useState<Meta>(), [error, setError] = useState("");
  useEffect(() => { let active = true; void request<{ data: PublicReview[]; meta: Meta }>(`/members/${encodeURIComponent(memberId)}/reviews?page=${page}`).then((result) => { if (active) { setItems(result.data); setMeta(result.meta); setError(""); } }).catch(() => { if (active) setError("Reviews could not be loaded."); }); return () => { active = false; }; }, [memberId, page]);
  return <section className="profile-section"><h2>Reviews</h2>{error ? <p role="alert">{error}</p> : !items || !meta ? <p role="status">Loading reviews…</p> : <>{meta.total > 0 ? <><p>{meta.averageRating?.toFixed(1)} out of 5 · {meta.total} {meta.total === 1 ? "review" : "reviews"}</p><ul className="profile-list">{items.map((review) => <li key={review.id}><div><strong>{review.rating} out of 5 · {review.reviewer.name}</strong><span>{new Intl.DateTimeFormat("en", { dateStyle: "medium" }).format(new Date(review.createdAt))}</span>{review.comment && <p className="market-description">{review.comment}</p>}<ReportForm targetType="REVIEW" targetId={review.id} /></div></li>)}</ul></> : <p className="profile-empty">No published reviews yet.</p>}{meta.total > meta.limit && <div className="profile-options market-pagination"><button className="profile-button secondary" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous page</button><span>Page {page} of {Math.ceil(meta.total / meta.limit)}</span><button className="profile-button secondary" disabled={page * meta.limit >= meta.total} onClick={() => setPage(page + 1)}>Next page</button></div>}</>}</section>;
}
