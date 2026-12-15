"use client";

import { useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";

export type AuthMode = "login" | "register" | "verify" | "reset" | "forgot" | "resend";
const actions: Record<AuthMode, { path: string; label: string; pending: string }> = {
  login: { path: "login", label: "Sign in", pending: "Signing in…" },
  register: { path: "register", label: "Create account", pending: "Creating account…" },
  verify: { path: "verify", label: "Verify email", pending: "Verifying…" },
  reset: { path: "reset-password", label: "Update password", pending: "Updating…" },
  forgot: { path: "forgot-password", label: "Send reset link", pending: "Sending…" },
  resend: { path: "resend-verification", label: "Send verification link", pending: "Sending…" },
};

const successMessages: Record<AuthMode, string> = {
  login: "You’re signed in.",
  register: "If your account is eligible, a verification email has been queued.",
  verify: "Your email has been verified. You can now sign in.",
  reset: "Your password has been updated. You can now sign in.",
  forgot: "If your account is eligible, a password reset email has been queued.",
  resend: "If your account is eligible, a verification email has been queued.",
};

export function AuthForm({ mode }: { mode: AuthMode }) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [invalidField, setInvalidField] = useState<"name" | "password" | "confirmPassword" | null>(null);
  const [success, setSuccess] = useState(false);
  const tokenRef = useRef<string | null>(null);
  const needsEmail = ["login", "register", "forgot", "resend"].includes(mode);
  const needsPassword = ["login", "register", "reset"].includes(mode);
  const action = actions[mode];

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    setError("");
    setInvalidField(null);
    const fields = new FormData(event.currentTarget);
    const name = String(fields.get("name") ?? "").trim();
    if (mode === "register" && (!name || /[<>]/.test(name))) {
      setInvalidField("name");
      setError("Enter your name without < or > characters.");
      return;
    }
    const password = String(fields.get("password") ?? "");
    if (needsPassword && Array.from(password).length < 8) {
      setInvalidField("password");
      setError("Use at least 8 characters for your password.");
      return;
    }
    if (needsPassword && new TextEncoder().encode(password).length > 72) {
      setInvalidField("password");
      setError("This password is too long. Try a shorter one.");
      return;
    }
    if ((mode === "register" || mode === "reset") && password !== fields.get("confirmPassword")) {
      setInvalidField("confirmPassword");
      setError("Your passwords do not match. Please try again.");
      return;
    }
    let token: string | null = null;
    if (mode === "verify" || mode === "reset") {
      token = tokenRef.current ?? new URLSearchParams(window.location.hash.slice(1)).get("token");
      if (!token || !/^[A-Za-z0-9_-]{43}$/.test(token)) {
        setError("This link is missing a valid token. Request a new link below.");
        return;
      }
      tokenRef.current = token;
      window.history.replaceState(window.history.state, "", window.location.pathname + window.location.search);
    }
    const email = String(fields.get("email") ?? "");
    const body = mode === "login" ? { email, password }
      : mode === "register" ? { email, password, name }
      : mode === "verify" ? { token }
      : mode === "reset" ? { token, newPassword: password }
      : { email };
    setPending(true);
    try {
      const response = await fetch(`/api/v1/auth/${action.path}`, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
      });
      if (!response.ok) {
        setError(response.status === 429 ? "Too many attempts. Please wait and try again."
          : response.status === 401 && mode === "login" ? "The email or password is incorrect."
          : response.status === 400 && (mode === "verify" || mode === "reset") ? "This link is invalid or has expired. Request a new link below."
          : "We couldn’t complete your request. Please try again.");
        return;
      }
      tokenRef.current = null;
      setSuccess(true);
    } catch {
      setError("We couldn’t connect. Check your connection and try again.");
    } finally {
      setPending(false);
    }
  }

  if (success) {
    return (
      <div className="auth-result" role="status">
        <p>{successMessages[mode]}</p>
        <Link className="auth-text-link" href={mode === "login" ? "/profile" : "/login"}>{mode === "login" ? "Go to your profile" : "Go to sign in"}</Link>
      </div>
    );
  }

  return (
    <>
      <form className="auth-form" onSubmit={submit}>
        {mode === "register" && <label className="auth-field">Name<input name="name" autoComplete="name" required maxLength={120} aria-invalid={invalidField === "name" || undefined} aria-describedby={invalidField === "name" ? "auth-error" : undefined} /></label>}
        {needsEmail && <label className="auth-field">Email address<input type="email" name="email" autoComplete="email" required maxLength={320} /></label>}
        {needsPassword && <div className="auth-field"><label htmlFor="auth-password">{mode === "reset" ? "New password" : "Password"}</label><input id="auth-password" type="password" name="password" autoComplete={mode === "login" ? "current-password" : "new-password"} required aria-invalid={invalidField === "password" || undefined} aria-describedby={[mode !== "login" ? "password-hint" : null, invalidField === "password" ? "auth-error" : null].filter(Boolean).join(" ") || undefined} />{mode !== "login" && <span id="password-hint" className="auth-hint">Use at least 8 characters.</span>}</div>}
        {(mode === "register" || mode === "reset") && <label className="auth-field">Confirm password<input type="password" name="confirmPassword" autoComplete="new-password" required aria-invalid={invalidField === "confirmPassword" || undefined} aria-describedby={invalidField === "confirmPassword" ? "auth-error" : undefined} /></label>}
        {mode === "login" && <div className="auth-inline-link"><Link href="/forgot-password">Forgot password?</Link></div>}
        {error && <p id="auth-error" className="auth-error" role="alert">{error}</p>}
        <Button className="auth-submit" type="submit" disabled={pending}>{pending ? action.pending : action.label}</Button>
      </form>
      <div className="auth-secondary">
        {mode === "login" && <><p>New to SkillSwap? <Link href="/register">Create an account</Link></p><p>Need to verify your email? <Link href="/resend-verification">Get a new link</Link></p><p>Suspended account? <Link href="/appeals">Appeal a suspension</Link></p></>}
        {mode === "register" && <p>Already have an account? <Link href="/login">Sign in</Link></p>}
        {mode === "verify" && <p>Link missing or expired? <Link href="/resend-verification">Get a new link</Link></p>}
        {mode === "reset" && <p>Link missing or expired? <Link href="/forgot-password">Get a new link</Link></p>}
        {(mode === "forgot" || mode === "resend") && <p>Remembered your details? <Link href="/login">Sign in</Link></p>}
      </div>
    </>
  );
}
