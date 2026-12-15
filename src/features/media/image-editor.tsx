"use client";

import { useId, useRef, useState } from "react";

export function ImageEditor({ path, initialUrl, label, canUpload = true }: { path: string; initialUrl?: string | null; label: string; canUpload?: boolean }) {
  const inputId = useId(), input = useRef<HTMLInputElement>(null);
  const [url, setUrl] = useState(initialUrl ?? null), [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false), [feedback, setFeedback] = useState(""), [error, setError] = useState("");

  async function change(method: "PUT" | "DELETE") {
    if (busy || (method === "PUT" && !file)) return;
    setBusy(true); setError(""); setFeedback("");
    try {
      const init: RequestInit = { method, ...(method === "PUT" && file ? { body: file, headers: { "Content-Type": file.type || "application/octet-stream" } } : {}) };
      let result = await fetch(`/api/v1${path}`, init);
      if (result.status === 401 && (await fetch("/api/v1/auth/refresh", { method: "POST" })).ok) result = await fetch(`/api/v1${path}`, init);
      if (!result.ok) {
        const body = await result.json().catch(() => null);
        throw new Error(body?.error?.message ?? "The image could not be saved. Please try again.");
      }
      const body: { data: { imageUrl: string | null } } = await result.json();
      setUrl(body.data.imageUrl); setFile(null);
      if (input.current) input.current.value = "";
      setFeedback(method === "PUT" ? url ? "Image saved. The previous image is queued for deletion." : "Image saved." : "Image removed and queued for deletion.");
    } catch (cause) { setError(cause instanceof Error ? cause.message : "The image could not be saved. Please try again."); }
    finally { setBusy(false); }
  }

  return <div className="image-editor">
    {url && <ImagePreview src={url} alt={label} />}
    {canUpload && <><label htmlFor={inputId}>{label}<span>JPEG, PNG or WebP, up to 2 MB.</span></label>
    <input id={inputId} ref={input} type="file" accept="image/jpeg,image/png,image/webp" disabled={busy} onChange={(event) => { setFile(event.target.files?.[0] ?? null); setError(""); setFeedback(""); }} /></>}
    <div className="profile-options">{canUpload && <button type="button" className="profile-button secondary" disabled={busy || !file} onClick={() => void change("PUT")}>{busy ? "Saving…" : url ? "Replace image" : "Upload image"}</button>}{url && <button type="button" className="profile-button secondary" disabled={busy} onClick={() => { if (window.confirm("Remove this image?")) void change("DELETE"); }}>Remove image</button>}</div>
    {feedback && <p role="status">{feedback}</p>}{error && <p role="alert" className="auth-error">{error}</p>}
  </div>;
}

export function ImagePreview({ src, alt }: { src?: string | null; alt: string }) {
  // Cloudinary provides the served image; URLs are constructed and validated by the server.
  // eslint-disable-next-line @next/next/no-img-element
  return src ? <img className="media-preview" src={src} alt={alt} loading="lazy" /> : null;
}
