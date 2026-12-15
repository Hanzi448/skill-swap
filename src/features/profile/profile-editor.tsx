"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Check } from "lucide-react";
import { ImageEditor } from "@/features/media/image-editor";
import { SiteFooter } from "@/components/site-footer";

type Account = { name: string; email: string; bio: string | null; timezone: string; location: string | null; remoteOk: boolean; onsiteOk: boolean; verifiedAt: string | null; avatarUrl?: string | null; role?: "MEMBER" | "ADMIN" };
type Category = { id: string; name: string };
type CatalogSkill = { id: string; name: string; categoryId: string };
type MemberSkill = { id: string; kind: "OFFERED" | "WANTED"; proficiency: string; skill: { id: string; name: string; status: string; category: Category & { active: boolean } } };
type Portfolio = { id: string; title: string; description: string; link: string; imageUrl?: string | null };
type Slot = { weekday: number; startMinute: number; endMinute: number };
const days = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
let refreshing: Promise<boolean> | null = null;

async function apiEnvelope<T>(path: string, options: RequestInit = {}): Promise<{ data: T; meta?: { total: number } }> {
  const init = { ...options, headers: { "Content-Type": "application/json", ...options.headers } };
  let response = await fetch(`/api/v1${path}`, init);
  if (response.status === 401) {
    refreshing ??= fetch("/api/v1/auth/refresh", { method: "POST" }).then((result) => result.ok).catch(() => false).finally(() => { refreshing = null; });
    if (await refreshing) response = await fetch(`/api/v1${path}`, init);
  }
  if (!response.ok) {
    const error = await response.json().catch(() => null);
    throw new Error(response.status === 401 ? "Please sign in to edit your profile." : error?.error?.message ?? "The request could not be completed.");
  }
  if (response.status === 204) return { data: undefined as T };
  return response.json();
}
async function api<T>(path: string, options: RequestInit = {}): Promise<T> { return (await apiEnvelope<T>(path, options)).data; }
async function allPrivate<T>(path: string): Promise<T[]> {
  const items: T[] = [];
  for (let page = 1; page <= 10_000; page++) {
    const result = await apiEnvelope<T[]>(`${path}?page=${page}&limit=100`);
    if (!result.meta) throw new Error("Your profile could not be loaded.");
    items.push(...result.data);
    if (items.length >= result.meta.total || result.data.length === 0) return items;
  }
  throw new Error("Your profile could not be loaded.");
}
async function allCatalog<T>(path: string): Promise<T[]> {
  const items: T[] = [];
  for (let page = 1; page <= 10_000; page++) {
    const response = await fetch(`/api/v1${path}?page=${page}&limit=100`);
    if (!response.ok) throw new Error("The skill catalog could not be loaded.");
    const body: { data: T[]; meta: { total: number } } = await response.json();
    items.push(...body.data);
    if (items.length >= body.meta.total || body.data.length === 0) return items;
  }
  throw new Error("The skill catalog could not be loaded.");
}
const time = (minute: number) => `${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}`;
const minutes = (value: string) => { const [hour, minute] = value.split(":").map(Number); return hour * 60 + minute; };
const send = (method: string, data?: unknown): RequestInit => ({ method, ...(data === undefined ? {} : { body: JSON.stringify(data) }) });

export function ProfileEditor() {
  const [account, setAccount] = useState<Account | null>(null);
  const [savedAccount, setSavedAccount] = useState<Account | null>(null);
  const [skills, setSkills] = useState<MemberSkill[]>([]);
  const [catalog, setCatalog] = useState<CatalogSkill[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [portfolio, setPortfolio] = useState<Portfolio[]>([]);
  const [slots, setSlots] = useState<Slot[]>([]);
  const [loading, setLoading] = useState(true), [busy, setBusy] = useState(false), [message, setMessage] = useState(""), [error, setError] = useState("");
  const [skillId, setSkillId] = useState(""), [kind, setKind] = useState<"OFFERED" | "WANTED">("OFFERED"), [proficiency, setProficiency] = useState("BEGINNER");
  const [categoryId, setCategoryId] = useState(""), [requestedSkill, setRequestedSkill] = useState("");
  const [title, setTitle] = useState(""), [description, setDescription] = useState(""), [link, setLink] = useState(""), [editing, setEditing] = useState<string | null>(null);
  const [weekday, setWeekday] = useState(0), [start, setStart] = useState("09:00"), [end, setEnd] = useState("10:00"), [midnight, setMidnight] = useState(false);

  useEffect(() => {
    let active = true;
    async function load() {
      try {
        const current = await api<Account>("/me");
        const [ownSkills, ownPortfolio, ownSlots, allSkills, allCategories] = await Promise.all([
          allPrivate<MemberSkill>("/me/skills"), allPrivate<Portfolio>("/me/portfolio"), api<Slot[]>("/me/availability"), allCatalog<CatalogSkill>("/skills"), allCatalog<Category>("/categories"),
        ]);
        if (active) { setAccount(current); setSavedAccount(current); setSkills(ownSkills); setPortfolio(ownPortfolio); setSlots(ownSlots); setCatalog(allSkills); setCategories(allCategories); }
      } catch (cause) { if (active) setError(cause instanceof Error ? cause.message : "Your profile could not be loaded."); }
      finally { if (active) setLoading(false); }
    }
    void load();
    return () => { active = false; };
  }, []);

  async function perform(work: () => Promise<void>, success: string) {
    if (busy) return;
    setBusy(true); setMessage(""); setError("");
    try { await work(); setMessage(success); } catch (cause) { setError(cause instanceof Error ? cause.message : "The request could not be completed."); }
    finally { setBusy(false); }
  }
  const updateSkills = () => allPrivate<MemberSkill>("/me/skills").then(setSkills);
  const updatePortfolio = () => allPrivate<Portfolio>("/me/portfolio").then(setPortfolio);
  const readySkill = (type: MemberSkill["kind"]) => skills.some((item) => item.kind === type && item.skill.status === "APPROVED" && item.skill.category.active);
  const checklist = savedAccount ? [
    { label: "Verify your email", complete: Boolean(savedAccount.verifiedAt) },
    { label: "Add a skill you can offer", complete: readySkill("OFFERED") },
    { label: "Add a skill you want to learn", complete: readySkill("WANTED") },
    { label: "Add your availability", complete: slots.length > 0 },
    { label: "Choose how you can meet", complete: savedAccount.remoteOk || savedAccount.onsiteOk },
  ] : [];

  if (loading) return <main className="profile-main"><p role="status">Loading your profile…</p></main>;
  if (!account) return <main className="profile-main"><h1>Profile unavailable</h1><p role="alert">{error}</p><Link href="/login">Go to sign in</Link></main>;
  const current = account;

  return <div className="shell">
    <header className="site-header"><Link className="wordmark" href="/"><span className="wordmark-symbol" aria-hidden="true">S</span>SkillSwap<span className="wordmark-period" aria-hidden="true">.</span><span className="sr-only"> home</span></Link><Link className="auth-header-link" href="/">Back to home</Link></header>
    <main id="main-content" className="profile-main">
      <div className="profile-heading"><div><h1>Your profile</h1><p>Tell others what you can share and when you are available.</p>{account.role === "ADMIN" && <Link href="/admin">Open administration</Link>}</div></div>
      <div className="profile-layout">
        <aside className="profile-sidebar" aria-label="Profile setup"><h2>Getting ready</h2><p>Complete these before making a proposal.</p><ul>{checklist.map((item) => <li key={item.label}><span aria-hidden="true" className={item.complete ? "profile-check done" : "profile-check"}>{item.complete && <Check size={13} />}</span><span>{item.label}<span className="sr-only">: {item.complete ? "complete" : "not complete"}</span></span></li>)}</ul>{!current.verifiedAt && <Link href="/resend-verification">Get a verification link</Link>}</aside>
        <div className="profile-sections">
          <div className="profile-feedback" aria-live="polite">{message && <p role="status">{message}</p>}{error && <p className="auth-error" role="alert">{error}</p>}</div>
          <section className="profile-section" aria-labelledby="photo-title"><h2 id="photo-title">Profile photo</h2><p>Add an optional photo to your public profile.</p><ImageEditor path="/me/avatar" initialUrl={current.avatarUrl} label="Profile photo" /></section>
          <section className="profile-section" aria-labelledby="details-title"><h2 id="details-title">About you</h2><p>Your name and preferences help others understand how to connect.</p>
            <form className="profile-form" onSubmit={(event) => { event.preventDefault(); void perform(async () => { const updated = await api<Account>("/me", send("PATCH", { name: current.name, bio: current.bio || null, timezone: current.timezone, location: current.location || null, remoteOk: current.remoteOk, onsiteOk: current.onsiteOk })); setAccount(updated); setSavedAccount(updated); }, "Profile saved."); }}>
              <label>Name<input required maxLength={120} value={current.name} onChange={(event) => setAccount({ ...current, name: event.target.value })} /></label>
              <label>About<textarea maxLength={2000} rows={4} value={current.bio ?? ""} onChange={(event) => setAccount({ ...current, bio: event.target.value })} /></label>
              <div className="profile-fields"><label>Time zone<input required maxLength={64} value={current.timezone} onChange={(event) => setAccount({ ...current, timezone: event.target.value })} /><span>Use an IANA time zone, for example Asia/Karachi.</span></label><label>Location <span>(optional)</span><input maxLength={255} value={current.location ?? ""} onChange={(event) => setAccount({ ...current, location: event.target.value })} /></label></div>
              <fieldset><legend>How can you meet?</legend><div className="profile-options"><label><input type="checkbox" checked={current.remoteOk} onChange={(event) => setAccount({ ...current, remoteOk: event.target.checked })} /> Remotely</label><label><input type="checkbox" checked={current.onsiteOk} onChange={(event) => setAccount({ ...current, onsiteOk: event.target.checked })} /> In person</label></div></fieldset>
              <button className="profile-button" disabled={busy}>Save details</button>
            </form>
          </section>
          <section className="profile-section" aria-labelledby="skills-title"><h2 id="skills-title">Skills</h2><p>Add what you can teach and what you want to learn.</p>
            {skills.length ? <ul className="profile-list">{skills.map((item) => <li key={item.id}><div><strong>{item.skill.name}</strong><span>{item.kind === "OFFERED" ? "Offering" : "Want to learn"} · {item.proficiency.toLowerCase()}{item.skill.status !== "APPROVED" || !item.skill.category.active ? " · unavailable" : ""}</span></div><button type="button" disabled={busy} onClick={() => { if (window.confirm(`Remove ${item.skill.name} from your skills?`)) void perform(async () => { await api(`/me/skills/${item.id}`, send("DELETE")); await updateSkills(); }, "Skill removed."); }}>Remove<span className="sr-only"> {item.skill.name}</span></button></li>)}</ul> : <p className="profile-empty">You haven’t added any skills yet.</p>}
            {catalog.length ? <form className="profile-form" onSubmit={(event) => { event.preventDefault(); void perform(async () => { await api("/me/skills", send("POST", { skillId, kind, proficiency })); await updateSkills(); }, "Skill saved."); }}>
              <div className="profile-fields"><label>Skill<select required value={skillId} onChange={(event) => setSkillId(event.target.value)}><option value="">Select a skill</option>{catalog.map((item) => <option value={item.id} key={item.id}>{item.name} — {categories.find((category) => category.id === item.categoryId)?.name}</option>)}</select></label><label>Type<select value={kind} onChange={(event) => setKind(event.target.value as typeof kind)}><option value="OFFERED">I can offer</option><option value="WANTED">I want to learn</option></select></label><label>Proficiency<select value={proficiency} onChange={(event) => setProficiency(event.target.value)}><option value="BEGINNER">Beginner</option><option value="INTERMEDIATE">Intermediate</option><option value="ADVANCED">Advanced</option></select></label></div><button className="profile-button" disabled={busy || !skillId}>Add skill</button></form> : <p className="profile-empty">There are no approved skills available yet.</p>}
            {categories.length > 0 && <form className="profile-form profile-subform" onSubmit={(event) => { event.preventDefault(); void perform(async () => { await api("/skills/requests", send("POST", { categoryId, name: requestedSkill })); setRequestedSkill(""); }, "Skill request submitted for review."); }}><h3>Can’t find a skill?</h3><p>Request one for administrator review.</p><div className="profile-fields"><label>Category<select required value={categoryId} onChange={(event) => setCategoryId(event.target.value)}><option value="">Select a category</option>{categories.map((category) => <option key={category.id} value={category.id}>{category.name}</option>)}</select></label><label>Skill name<input required maxLength={120} value={requestedSkill} onChange={(event) => setRequestedSkill(event.target.value)} /></label></div><button className="profile-button secondary" disabled={busy || !current.verifiedAt}>Request skill</button>{!current.verifiedAt && <span className="profile-hint">Verify your email to request a skill.</span>}</form>}
          </section>
          <section className="profile-section" aria-labelledby="availability-title"><h2 id="availability-title">Weekly availability</h2><p>Times are in {savedAccount?.timezone || "your time zone"}. Add the hours you can usually meet.</p>
            {slots.length ? <ul className="profile-list">{slots.map((slot) => <li key={`${slot.weekday}-${slot.startMinute}-${slot.endMinute}`}><div><strong>{days[slot.weekday]}</strong><span>{time(slot.startMinute)}–{slot.endMinute === 1440 ? "24:00" : time(slot.endMinute)}</span></div><button type="button" disabled={busy} onClick={() => { if (window.confirm("Remove these weekly hours?")) void perform(async () => { const next = slots.filter((item) => item !== slot); setSlots(await api<Slot[]>("/me/availability", send("PUT", { slots: next }))); }, "Availability updated."); }}>Remove<span className="sr-only"> {days[slot.weekday]} {time(slot.startMinute)}</span></button></li>)}</ul> : <p className="profile-empty">No weekly hours added yet.</p>}
            <form className="profile-form" onSubmit={(event) => { event.preventDefault(); void perform(async () => { const next = { weekday, startMinute: minutes(start), endMinute: midnight ? 1440 : minutes(end) }; if (!Number.isFinite(next.startMinute) || !Number.isFinite(next.endMinute) || next.startMinute >= next.endMinute) throw new Error("The end time must be after the start time."); setSlots(await api<Slot[]>("/me/availability", send("PUT", { slots: [...slots, next] }))); }, "Availability updated."); }}><div className="profile-fields"><label>Day<select value={weekday} onChange={(event) => setWeekday(Number(event.target.value))}>{days.map((day, index) => <option key={day} value={index}>{day}</option>)}</select></label><label>Start<input required type="time" value={start} onChange={(event) => setStart(event.target.value)} /></label><label>End<input required={!midnight} disabled={midnight} type="time" value={end} onChange={(event) => setEnd(event.target.value)} /></label></div><label className="profile-check-label"><input type="checkbox" checked={midnight} onChange={(event) => setMidnight(event.target.checked)} /> Ends at midnight</label><button className="profile-button" disabled={busy}>Add hours</button></form>
          </section>
          <section className="profile-section" aria-labelledby="portfolio-title"><h2 id="portfolio-title">Portfolio links</h2><p>Share examples of your work. Links are optional.</p>
            {portfolio.length ? <ul className="profile-list">{portfolio.map((item) => <li key={item.id}><div><strong>{item.title}</strong><span>{item.description}</span><a href={item.link} target="_blank" rel="noopener noreferrer">Open link<span className="sr-only"> for {item.title}</span></a><ImageEditor path={`/me/portfolio/${item.id}/image`} initialUrl={item.imageUrl} label={`Image for ${item.title}`} /></div><div className="profile-list-actions"><button type="button" disabled={busy} onClick={() => { setEditing(item.id); setTitle(item.title); setDescription(item.description); setLink(item.link); }}>Edit<span className="sr-only"> {item.title}</span></button><button type="button" disabled={busy} onClick={() => { if (window.confirm(`Remove the ${item.title} portfolio link?`)) void perform(async () => { await api(`/me/portfolio/${item.id}`, send("DELETE")); if (editing === item.id) { setEditing(null); setTitle(""); setDescription(""); setLink(""); } await updatePortfolio(); }, "Portfolio link removed."); }}>Remove<span className="sr-only"> {item.title}</span></button></div></li>)}</ul> : <p className="profile-empty">No portfolio links added yet.</p>}
            <form className="profile-form" onSubmit={(event) => { event.preventDefault(); void perform(async () => { await api(editing ? `/me/portfolio/${editing}` : "/me/portfolio", send(editing ? "PATCH" : "POST", { title, description, link })); setEditing(null); setTitle(""); setDescription(""); setLink(""); await updatePortfolio(); }, "Portfolio link saved."); }}><label>Title<input required maxLength={120} value={title} onChange={(event) => setTitle(event.target.value)} /></label><label>Description<textarea maxLength={2000} rows={3} value={description} onChange={(event) => setDescription(event.target.value)} /></label><label>Link<input required type="url" maxLength={2048} value={link} onChange={(event) => setLink(event.target.value)} /></label><div className="profile-options"><button className="profile-button" disabled={busy}>{editing ? "Save changes" : "Add link"}</button>{editing && <button type="button" className="profile-button secondary" onClick={() => { setEditing(null); setTitle(""); setDescription(""); setLink(""); }}>Cancel editing</button>}</div></form>
          </section>
        </div>
      </div>
    </main><SiteFooter />
  </div>;
}
