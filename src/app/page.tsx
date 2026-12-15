import Link from "next/link";
import { SiteFooter } from "@/components/site-footer";

export default function Home() {
  return (
    <div className="shell">
      <header className="site-header">
        <Link className="wordmark" href="/">
          <span className="wordmark-symbol" aria-hidden="true">S</span>
          SkillSwap<span className="wordmark-period" aria-hidden="true">.</span><span className="sr-only"> home</span>
        </Link>
        <nav className="home-auth-nav" aria-label="Account"><Link href="/marketplace">Marketplace</Link><Link href="/profile">Profile</Link><Link href="/login">Sign in</Link><Link className="home-auth-primary" href="/register">Create account</Link></nav>
      </header>
      <main id="main-content" className="main-content">
        <div className="hero">
          <h1>Exchange skills.<br /><span>Unlock opportunities.</span></h1>
          <p className="intro">Share what you know, learn what you love, and grow alongside others.</p>
        </div>
        <section className="principles" aria-labelledby="how-heading">
          <div className="principles-heading">
            <h2 id="how-heading">Everyone has something to share.</h2>
          </div>
          <div className="principle-list">
            <div><span>01</span><p>Offer a skill you know.</p></div>
            <div><span>02</span><p>Find something you want to learn.</p></div>
            <div><span>03</span><p>Grow together through exchange.</p></div>
          </div>
        </section>
      </main>
      <SiteFooter />
    </div>
  );
}
