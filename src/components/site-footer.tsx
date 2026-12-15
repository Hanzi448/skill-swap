"use client";

import { useEffect, useRef } from "react";

const storageKey = "skillswap-theme";

function applyTheme(theme: string) {
  if (theme === "system") delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = theme;
  document.documentElement.classList.toggle("dark", theme === "dark" || (theme === "system" && window.matchMedia("(prefers-color-scheme: dark)").matches));
}

export function SiteFooter() {
  const select = useRef<HTMLSelectElement>(null);

  useEffect(() => {
    const sync = () => {
      let theme = "system";
      try { theme = localStorage.getItem(storageKey) ?? "system"; } catch { /* System theme remains available. */ }
      if (theme !== "light" && theme !== "dark") theme = "system";
      if (select.current) select.current.value = theme;
      applyTheme(theme);
    };
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    sync();
    window.addEventListener("storage", sync);
    media.addEventListener("change", sync);
    return () => { window.removeEventListener("storage", sync); media.removeEventListener("change", sync); };
  }, []);

  return <footer className="site-footer"><span>SkillSwap</span><span>Better together.</span><label className="theme-control">Theme<select ref={select} defaultValue="system" onChange={(event) => {
    const theme = event.currentTarget.value;
    applyTheme(theme);
    try { if (theme === "system") localStorage.removeItem(storageKey); else localStorage.setItem(storageKey, theme); } catch { /* The selection still applies for this page. */ }
  }}><option value="system">System</option><option value="light">Light</option><option value="dark">Dark</option></select></label></footer>;
}
