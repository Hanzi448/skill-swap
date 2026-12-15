"use client";
import { MemberReviews } from "@/features/reviews/reviews";
import { ReportForm } from "@/features/moderation/report-form";
import { ImageEditor, ImagePreview } from "@/features/media/image-editor";
import { SiteFooter } from "@/components/site-footer";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";

type Skill = { id: string; name: string; categoryId: string };
type Category = { id: string; name: string };
type Member = { id: string; name: string; bio: string | null; location: string | null; remoteOk: boolean; onsiteOk: boolean; avatarUrl?: string | null };
type Post = { id: string; kind: "OFFER" | "REQUEST"; title: string; scope: string; durationMinutes: number; mode: "REMOTE" | "ONSITE"; location: string | null; status: string; expiresAt: string | null; imageUrl?: string | null; member: { id: string; name: string }; skill: { id: string; name: string; category: { id: string; name: string } } };
type Meta = { page: number; limit: number; total: number };
type Envelope<T, M = Meta> = { data: T; meta?: M };
type Form = { skillId: string; kind: "OFFER" | "REQUEST"; title: string; scope: string; durationMinutes: number; mode: "REMOTE" | "ONSITE"; location: string; expiresAt: string };
const emptyForm: Form = { skillId: "", kind: "OFFER", title: "", scope: "", durationMinutes: 60, mode: "REMOTE", location: "", expiresAt: "" };
let refreshing: Promise<boolean> | null = null;
class ApiError extends Error { constructor(message: string, readonly status: number) { super(message); } }

async function api<T, M = Meta>(path: string, init: RequestInit = {}): Promise<Envelope<T, M>> {
  const options = { ...init, headers: { "Content-Type": "application/json", ...init.headers } };
  let result = await fetch(`/api/v1${path}`, options);
  if (result.status === 401) {
    refreshing ??= fetch("/api/v1/auth/refresh", { method: "POST" }).then((response) => response.ok).catch(() => false).finally(() => { refreshing = null; });
    if (await refreshing) result = await fetch(`/api/v1${path}`, options);
  }
  if (!result.ok) {
    const payload = await result.json().catch(() => null);
    throw new ApiError(result.status === 401 ? "Please sign in to use this feature." : payload?.error?.message ?? "The request could not be completed.", result.status);
  }
  return result.status === 204 ? { data: undefined as T } : result.json();
}
const send = (method: string, data?: unknown): RequestInit => ({ method, ...(data === undefined ? {} : { body: JSON.stringify(data) }) });
const message = (cause: unknown) => cause instanceof Error ? cause.message : "The request could not be completed.";
const localDate = (value: string | null) => {
  if (!value) return "";
  const date = new Date(value);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
};

export function MarketShell({ children }: { children: React.ReactNode }) {
  return <div className="shell"><header className="site-header"><Link className="wordmark" href="/"><span className="wordmark-symbol" aria-hidden="true">S</span>SkillSwap<span className="wordmark-period" aria-hidden="true">.</span><span className="sr-only"> home</span></Link><nav className="home-auth-nav" aria-label="Account"><Link href="/marketplace">Marketplace</Link><Link href="/matches">Matches</Link><Link href="/proposals">Proposals</Link><Link href="/sessions">Sessions</Link><Link href="/notifications">Notifications</Link><Link href="/reports">Reports</Link><Link href="/profile">Profile</Link><Link href="/login">Sign in</Link></nav></header><main id="main-content" className="profile-main">{children}</main><SiteFooter /></div>;
}

function PostList({ posts, action, editableImages = false }: { posts: Post[]; action?: (post: Post) => React.ReactNode; editableImages?: boolean }) {
  if (!posts.length) return <p className="profile-empty">No posts to show.</p>;
  return <ul className="profile-list market-list">{posts.map((post) => <li key={post.id}><div>{post.status === "OPEN" ? <Link href={`/posts/${post.id}`}><strong>{post.title}</strong></Link> : <strong>{post.title}</strong>}<span>{post.kind === "OFFER" ? "Offering" : "Looking for"} {post.skill.name} · {post.durationMinutes} minutes · {post.mode === "REMOTE" ? "Remote" : `In person${post.location ? `, ${post.location}` : ""}`}</span><span>By <Link href={`/members/${post.member.id}`}>{post.member.name}</Link>{post.status !== "OPEN" ? ` · ${post.status.toLowerCase()}` : ""}</span>{editableImages && (post.status === "OPEN" || post.status === "CLOSED") ? <ImageEditor path={`/posts/${post.id}/image`} initialUrl={post.imageUrl} label={`Image for ${post.title}`} canUpload={post.status === "OPEN"} /> : <ImagePreview src={post.imageUrl} alt={`Image for ${post.title}`} />}</div>{action?.(post)}</li>)}</ul>;
}

function Pages({ meta, setPage }: { meta: Meta | undefined; setPage: (page: number) => void }) {
  if (!meta || meta.total <= meta.limit) return null;
  return <div className="profile-options market-pagination"><button className="profile-button secondary" disabled={meta.page <= 1} onClick={() => setPage(meta.page - 1)}>Previous</button><span>Page {meta.page} of {Math.ceil(meta.total / meta.limit)}</span><button className="profile-button secondary" disabled={meta.page * meta.limit >= meta.total} onClick={() => setPage(meta.page + 1)}>Next</button></div>;
}

export function Marketplace() {
  const [skills, setSkills] = useState<Skill[]>([]), [categories, setCategories] = useState<Category[]>([]), [posts, setPosts] = useState<Post[]>([]), [members, setMembers] = useState<Member[]>([]), [own, setOwn] = useState<Post[]>([]), [saved, setSaved] = useState<Post[]>([]);
  const [postMeta, setPostMeta] = useState<Meta>(), [memberMeta, setMemberMeta] = useState<Meta>(), [ownMeta, setOwnMeta] = useState<Meta>(), [savedMeta, setSavedMeta] = useState<Meta>();
  const [postPage, setPostPage] = useState(1), [memberPage, setMemberPage] = useState(1), [ownPage, setOwnPage] = useState(1), [savedPage, setSavedPage] = useState(1);
  const [search, setSearch] = useState(""), [applied, setApplied] = useState(""), [kind, setKind] = useState(""), [mode, setMode] = useState("");
  const [searchSkill, setSearchSkill] = useState(""), [category, setCategory] = useState(""), [searchLocation, setSearchLocation] = useState("");
  const [weekday, setWeekday] = useState(""), [start, setStart] = useState("09:00"), [end, setEnd] = useState("10:00"), [timezone, setTimezone] = useState("UTC");
  const [form, setForm] = useState<Form>(emptyForm), [editing, setEditing] = useState<string | null>(null), [account, setAccount] = useState<"loading" | "ready" | "signin" | "verify" | "error">("loading");
  const [loading, setLoading] = useState(true), [busy, setBusy] = useState(false), [feedback, setFeedback] = useState(""), [error, setError] = useState("");
  const publicRequest = useRef(0);

  const loadPublic = useCallback(async () => {
    const sequence = ++publicRequest.current;
    const postParams = new URLSearchParams(applied), memberParams = new URLSearchParams(applied);
    postParams.set("page", String(postPage)); postParams.set("limit", "10"); memberParams.set("page", String(memberPage)); memberParams.set("limit", "10");
    const [postResult, memberResult] = await Promise.all([api<Post[]>(`/posts?${postParams}`), api<Member[]>(`/members?${memberParams}`)]);
    if (sequence === publicRequest.current) { setPosts(postResult.data); setPostMeta(postResult.meta); setMembers(memberResult.data); setMemberMeta(memberResult.meta); }
  }, [postPage, memberPage, applied]);
  const loadPrivate = useCallback(async () => {
    const [mine, bookmarks] = await Promise.all([api<Post[]>(`/me/posts?page=${ownPage}&limit=10`), api<Post[]>(`/bookmarks?page=${savedPage}&limit=10`)]);
    setOwn(mine.data); setOwnMeta(mine.meta); setSaved(bookmarks.data); setSavedMeta(bookmarks.meta); setAccount("ready");
  }, [ownPage, savedPage]);
  useEffect(() => { let active = true; void Promise.resolve().then(loadPublic).catch((cause) => { if (active) setError(message(cause)); }).finally(() => { if (active) setLoading(false); }); return () => { active = false; }; }, [loadPublic]);
  useEffect(() => { void Promise.resolve().then(loadPrivate).catch((cause) => { setAccount(cause instanceof ApiError && cause.status === 401 ? "signin" : cause instanceof ApiError && cause.status === 403 ? "verify" : "error"); }); }, [loadPrivate]);
  useEffect(() => {
    let active = true;
    async function loadSkills() {
      const entries: Skill[] = [];
      for (let page = 1; page <= 10_000; page++) {
        const result = await api<Skill[]>(`/skills?page=${page}&limit=100`);
        entries.push(...result.data);
        if (!result.meta || entries.length >= result.meta.total || !result.data.length) break;
      }
      const allCategories: Category[] = [];
      for (let page = 1; page <= 10_000; page++) {
        const result = await api<Category[]>(`/categories?page=${page}&limit=100`);
        allCategories.push(...result.data);
        if (!result.meta || allCategories.length >= result.meta.total || !result.data.length) break;
      }
      if (active) { setSkills(entries); setCategories(allCategories); }
    }
    void loadSkills().catch((cause) => { if (active) setError(message(cause)); });
    return () => { active = false; };
  }, []);
  async function perform(work: () => Promise<void>, success: string) {
    if (busy) return; setBusy(true); setError(""); setFeedback("");
    try { await work(); setFeedback(success); } catch (cause) { setError(message(cause)); } finally { setBusy(false); }
  }
  function edit(post: Post) {
    setEditing(post.id); setForm({ skillId: post.skill.id, kind: post.kind, title: post.title, scope: post.scope, durationMinutes: post.durationMinutes, mode: post.mode, location: post.location ?? "", expiresAt: localDate(post.expiresAt) });
    document.getElementById("post-form")?.scrollIntoView({ behavior: "smooth" });
  }
  return <MarketShell><div className="profile-heading"><h1>Marketplace</h1><p>Find people and skills to exchange.</p></div>
    <div className="profile-feedback" aria-live="polite">{feedback && <p role="status">{feedback}</p>}{error && <p className="auth-error" role="alert">{error}</p>}</div>
    <section className="profile-section"><h2>Explore</h2><form className="profile-form" onSubmit={(event) => { event.preventDefault(); const params = new URLSearchParams(); if (search.trim()) params.set("q", search.trim()); if (kind) params.set("kind", kind); if (mode) params.set("mode", mode); if (searchSkill) params.set("skillId", searchSkill); if (category) params.set("categoryId", category); if (searchLocation.trim()) params.set("location", searchLocation.trim()); if (weekday !== "") { const minutes = (value: string) => { const [hour, minute] = value.split(":").map(Number); return hour * 60 + minute; }; params.set("weekday", weekday); params.set("startMinute", String(minutes(start))); params.set("endMinute", String(minutes(end))); params.set("timezone", timezone); } setError(""); setLoading(true); setPostPage(1); setMemberPage(1); setApplied(params.toString()); if (params.toString() === applied && postPage === 1 && memberPage === 1) void loadPublic().catch((cause) => setError(message(cause))).finally(() => setLoading(false)); }}><div className="profile-fields"><label>Search<input value={search} maxLength={120} onChange={(event) => setSearch(event.target.value)} /></label><label>Type<select value={kind} onChange={(event) => setKind(event.target.value)}><option value="">All types</option><option value="OFFER">Offers</option><option value="REQUEST">Requests</option></select></label><label>Delivery<select value={mode} onChange={(event) => setMode(event.target.value)}><option value="">All modes</option><option value="REMOTE">Remote</option><option value="ONSITE">In person</option></select></label><label>Category<select value={category} onChange={(event) => setCategory(event.target.value)}><option value="">All categories</option>{categories.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label><label>Skill<select value={searchSkill} onChange={(event) => setSearchSkill(event.target.value)}><option value="">All skills</option>{skills.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label><label>Location<input value={searchLocation} maxLength={255} onChange={(event) => setSearchLocation(event.target.value)} /></label><label>Available on<select value={weekday} onChange={(event) => setWeekday(event.target.value)}><option value="">Any day</option>{["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"].map((day, index) => <option key={day} value={index}>{day}</option>)}</select></label>{weekday !== "" && <><label>From<input type="time" required value={start} onChange={(event) => setStart(event.target.value)} /></label><label>Until<input type="time" required value={end} onChange={(event) => setEnd(event.target.value)} /></label><label>Time zone<input required maxLength={64} value={timezone} onChange={(event) => setTimezone(event.target.value)} /><span>Use an IANA zone, such as Asia/Karachi</span></label></>}</div><button className="profile-button">Search</button></form>
      {loading ? <p role="status">Loading results…</p> : <><h3 className="market-subheading">Posts</h3><PostList posts={posts} action={(post) => <button className="profile-button secondary" disabled={busy} onClick={() => void perform(async () => { await api(`/bookmarks/${post.id}`, send("PUT")); await loadPrivate(); }, "Post saved.")}>Save</button>} /><Pages meta={postMeta} setPage={setPostPage} /><h3 className="market-subheading">People</h3>{members.length ? <ul className="profile-list">{members.map((member) => <li key={member.id}><div><Link href={`/members/${member.id}`}><strong>{member.name}</strong></Link><span>{member.location || "Location not specified"}</span></div></li>)}</ul> : <p className="profile-empty">No people found.</p>}<Pages meta={memberMeta} setPage={setMemberPage} /></>}
    </section>
    {account === "loading" ? <p role="status">Loading your posts…</p> : account === "signin" ? <p><Link href="/login">Sign in</Link> and verify your email to create posts and save bookmarks.</p> : account === "verify" ? <p>Verify your email to create posts and save bookmarks. <Link href="/resend-verification">Get a verification link</Link>.</p> : account === "error" ? <p role="alert" className="auth-error">Your posts and bookmarks could not be loaded. Please reload the page.</p> : <>
      <section className="profile-section" id="post-form"><h2>{editing ? "Edit post" : "Create a post"}</h2><p>Describe what you can offer or what you want to learn.</p><form className="profile-form" onSubmit={(event) => { event.preventDefault(); void perform(async () => {
        const payload = { ...form, location: form.location.trim() || null, expiresAt: form.expiresAt ? new Date(form.expiresAt).toISOString() : null };
        await api(editing ? `/posts/${editing}` : "/posts", send(editing ? "PATCH" : "POST", payload));
        setForm(emptyForm); setEditing(null); await Promise.all([loadPublic(), loadPrivate()]);
      }, editing ? "Post updated." : "Post created."); }}>
        <div className="profile-fields"><label>Type<select value={form.kind} onChange={(event) => setForm({ ...form, kind: event.target.value as Form["kind"] })}><option value="OFFER">Offer</option><option value="REQUEST">Request</option></select></label><label>Skill<select required value={form.skillId} onChange={(event) => setForm({ ...form, skillId: event.target.value })}><option value="">Choose a skill</option>{skills.map((skill) => <option key={skill.id} value={skill.id}>{skill.name}</option>)}</select></label></div>
        <label>Title<input required maxLength={120} value={form.title} onChange={(event) => setForm({ ...form, title: event.target.value })} /></label><label>Description<textarea required maxLength={2000} rows={4} value={form.scope} onChange={(event) => setForm({ ...form, scope: event.target.value })} /></label>
        <div className="profile-fields"><label>Duration in minutes<input type="number" min={15} max={480} required value={form.durationMinutes} onChange={(event) => setForm({ ...form, durationMinutes: Number(event.target.value) })} /></label><label>Delivery<select value={form.mode} onChange={(event) => setForm({ ...form, mode: event.target.value as Form["mode"] })}><option value="REMOTE">Remote</option><option value="ONSITE">In person</option></select></label><label>Location{form.mode === "REMOTE" && <span>Optional</span>}<input maxLength={255} required={form.mode === "ONSITE"} value={form.location} onChange={(event) => setForm({ ...form, location: event.target.value })} /></label><label>Expires<span>Optional, in your local time</span><input type="datetime-local" value={form.expiresAt} onChange={(event) => setForm({ ...form, expiresAt: event.target.value })} /></label></div>
        <div className="profile-options"><button className="profile-button" disabled={busy}>{editing ? "Save changes" : "Create post"}</button>{editing && <button type="button" className="profile-button secondary" onClick={() => { setEditing(null); setForm(emptyForm); }}>Cancel edit</button>}</div></form></section>
      <section className="profile-section"><h2>My posts</h2><PostList posts={own} editableImages action={(post) => <div className="profile-list-actions">{post.status === "OPEN" && <><button disabled={busy} onClick={() => edit(post)}>Edit</button><button disabled={busy} onClick={() => { if (window.confirm("Close this post?")) void perform(async () => { await api(`/posts/${post.id}/close`, send("POST")); await Promise.all([loadPrivate(), loadPublic()]); }, "Post closed."); }}>Close</button></>}{(post.status === "OPEN" || post.status === "CLOSED") && <button disabled={busy} onClick={() => { if (window.confirm("Delete this post?")) void perform(async () => { await api(`/posts/${post.id}`, send("DELETE")); await Promise.all([loadPrivate(), loadPublic()]); }, "Post deleted."); }}>Delete</button>}</div>} /><Pages meta={ownMeta} setPage={setOwnPage} /></section>
      <section className="profile-section"><h2>Saved posts</h2><PostList posts={saved} action={(post) => <button disabled={busy} onClick={() => void perform(async () => { await api(`/bookmarks/${post.id}`, send("DELETE")); await loadPrivate(); }, "Post removed from saved posts.")}>Remove</button>} /><Pages meta={savedMeta} setPage={setSavedPage} /></section>
    </>}
  </MarketShell>;
}

export function PublicPost({ id }: { id: string }) {
  const [post, setPost] = useState<Post | null>(null), [loading, setLoading] = useState(true), [error, setError] = useState(""), [feedback, setFeedback] = useState("");
  useEffect(() => { let active = true; api<Post>(`/posts/${encodeURIComponent(id)}`).then((result) => { if (active) setPost(result.data); }).catch((cause) => { if (active) setError(message(cause)); }).finally(() => { if (active) setLoading(false); }); return () => { active = false; }; }, [id]);
  return <MarketShell><Link href="/marketplace">Back to marketplace</Link>{loading ? <p role="status">Loading post…</p> : post ? <div className="profile-heading market-detail"><h1>{post.title}</h1><ImagePreview src={post.imageUrl} alt={`Image for ${post.title}`} /><p>{post.kind === "OFFER" ? "Offering" : "Looking for"} {post.skill.name} · {post.durationMinutes} minutes · {post.mode === "REMOTE" ? "Remote" : `In person, ${post.location}`}</p><p>By <Link href={`/members/${post.member.id}`}>{post.member.name}</Link></p><section className="profile-section"><h2>About this exchange</h2><p className="market-description">{post.scope}</p><button className="profile-button secondary" onClick={() => { setError(""); void api(`/bookmarks/${post.id}`, send("PUT")).then(() => setFeedback("Post saved.")).catch((cause) => setError(message(cause))); }}>Save post</button><ReportForm targetType="POST" targetId={post.id} /></section></div> : <h1>Post unavailable</h1>}{feedback && <p role="status">{feedback}</p>}{error && <p role="alert" className="auth-error">{error}</p>}</MarketShell>;
}

type PublicMemberData = Member & { skills: { kind: string; proficiency: string; skill: { id: string; name: string } }[]; portfolio: { id: string; title: string; description: string; link: string; imageUrl?: string | null }[] };
export function PublicMember({ id }: { id: string }) {
  const [member, setMember] = useState<PublicMemberData | null>(null), [loading, setLoading] = useState(true), [error, setError] = useState("");
  const [skillsPage, setSkillsPage] = useState(1), [portfolioPage, setPortfolioPage] = useState(1), [meta, setMeta] = useState<{ skills: Meta; portfolio: Meta }>();
  useEffect(() => { let active = true; api<PublicMemberData, { skills: Meta; portfolio: Meta }>(`/members/${encodeURIComponent(id)}?skillsPage=${skillsPage}&portfolioPage=${portfolioPage}`).then((result) => { if (active) { setMember(result.data); setMeta(result.meta); } }).catch((cause) => { if (active) setError(message(cause)); }).finally(() => { if (active) setLoading(false); }); return () => { active = false; }; }, [id, skillsPage, portfolioPage]);
  return <MarketShell><Link href="/marketplace">Back to marketplace</Link>{loading ? <p role="status">Loading profile…</p> : member ? <div className="market-detail"><div className="profile-heading"><h1>{member.name}</h1><ImagePreview src={member.avatarUrl} alt={`Photo of ${member.name}`} /><p>{member.location || "Location not specified"}</p><Link className="profile-button" href={`/proposals?recipient=${encodeURIComponent(member.id)}`}>Propose an exchange</Link></div><section className="profile-section"><h2>About</h2><p className="market-description">{member.bio || "No introduction yet."}</p><p>{[member.remoteOk && "Remote", member.onsiteOk && "In person"].filter(Boolean).join(" · ") || "Delivery preferences not specified"}</p></section><section className="profile-section"><h2>Skills</h2>{member.skills.length ? <ul className="profile-list">{member.skills.map((item) => <li key={`${item.skill.id}-${item.kind}`}><div><strong>{item.skill.name}</strong><span>{item.kind === "OFFERED" ? "Offering" : "Learning"} · {item.proficiency.toLowerCase()}</span></div></li>)}</ul> : <p className="profile-empty">No skills listed.</p>}<Pages meta={meta?.skills} setPage={setSkillsPage} /></section><section className="profile-section"><h2>Portfolio</h2>{member.portfolio.length ? <ul className="profile-list">{member.portfolio.map((item) => <li key={item.id}><div><a href={item.link} target="_blank" rel="noreferrer">{item.title}</a><span>{item.description}</span><ImagePreview src={item.imageUrl} alt={`Image for ${item.title}`} /></div></li>)}</ul> : <p className="profile-empty">No portfolio links added.</p>}<Pages meta={meta?.portfolio} setPage={setPortfolioPage} /></section><MemberReviews memberId={member.id} /><ReportForm targetType="MEMBER" targetId={member.id} /></div> : <h1>Profile unavailable</h1>}{error && <p role="alert" className="auth-error">{error}</p>}</MarketShell>;
}
