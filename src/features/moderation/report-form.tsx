"use client";
import { useState, type FormEvent } from "react";

export function ReportForm({ targetType, targetId, onSubmitted }: { targetType: "MEMBER" | "POST" | "REVIEW" | "APPEAL"; targetId: string; onSubmitted?: () => void }) {
  const [open, setOpen] = useState(targetType === "APPEAL"), [reason, setReason] = useState(""), [details, setDetails] = useState(""), [busy, setBusy] = useState(false), [error, setError] = useState(""), [notice, setNotice] = useState("");
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBusy(true); setError(""); setNotice("");
    try {
      const options = { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ targetType, targetId, reason: targetType === "APPEAL" ? "OTHER" : reason, details }) };
      let response = await fetch("/api/v1/reports", options);
      if (response.status === 401 && (await fetch("/api/v1/auth/refresh", { method: "POST" })).ok) response = await fetch("/api/v1/reports", options);
      if (!response.ok) throw new Error(response.status === 401 ? "Please sign in to submit this." : response.status === 403 ? "Verify your email to submit this." : "Could not submit. Check your details and try again.");
      setDetails(""); setReason(""); setNotice(targetType === "APPEAL" ? "Appeal submitted for review." : "Report submitted for review."); onSubmitted?.();
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Please try again."); } finally { setBusy(false); }
  }
  return <div className="profile-subform"><button type="button" className="profile-button secondary" onClick={() => setOpen(!open)}>{open ? "Close" : `Report ${targetType.toLowerCase()}`}</button>
    {open && <form className="profile-form" onSubmit={submit}><h3>{targetType === "APPEAL" ? "Appeal moderation action" : `Report this ${targetType.toLowerCase()}`}</h3>{targetType !== "APPEAL" && <label>Reason<select required value={reason} onChange={(event) => setReason(event.target.value)}><option value="">Select a reason</option><option value="SPAM">Spam</option><option value="HARASSMENT">Harassment</option><option value="FRAUD">Fraud</option><option value="INAPPROPRIATE">Inappropriate content</option><option value="OTHER">Other</option></select></label>}<label>Details<textarea required maxLength={2000} value={details} onChange={(event) => setDetails(event.target.value)} /></label><button className="profile-button" disabled={busy}>{busy ? "Submitting…" : targetType === "APPEAL" ? "Submit appeal" : "Submit report"}</button></form>}
    {error && <p className="auth-error" role="alert">{error}</p>}{notice && <p role="status">{notice}</p>}
  </div>;
}
