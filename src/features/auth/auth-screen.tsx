import Link from "next/link";
import { SiteFooter } from "@/components/site-footer";
import { AuthForm, type AuthMode } from "./auth-form";

const headings: Record<AuthMode, { title: string; description: string }> = {
  login: { title: "Welcome back", description: "Sign in to continue exchanging skills." },
  register: { title: "Join SkillSwap", description: "Create your account and start learning with others." },
  verify: { title: "Verify your email", description: "Confirm your email address to finish setting up your account." },
  reset: { title: "Set a new password", description: "Choose a new password for your SkillSwap account." },
  forgot: { title: "Forgot your password?", description: "Enter your email and we’ll send a password reset link if your account is eligible." },
  resend: { title: "Need a new link?", description: "Enter your email and we’ll send a verification link if your account is eligible." },
};

export function AuthScreen({ mode }: { mode: AuthMode }) {
  return (
    <div className="shell">
      <header className="site-header">
        <Link className="wordmark" href="/">
          <span className="wordmark-symbol" aria-hidden="true">S</span>
          SkillSwap<span className="wordmark-period" aria-hidden="true">.</span><span className="sr-only"> home</span>
        </Link>
        <Link className="auth-header-link" href="/">Back to home</Link>
      </header>
      <main id="main-content" className="auth-main">
        <div className="auth-content">
          <div className="auth-heading">
            <h1>{headings[mode].title}</h1>
            <p>{headings[mode].description}</p>
          </div>
          <AuthForm mode={mode} />
        </div>
      </main>
      <SiteFooter />
    </div>
  );
}
