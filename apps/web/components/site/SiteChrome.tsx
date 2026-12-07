"use client";

import { usePathname } from "next/navigation";
import { useEffect, useRef, type ReactNode } from "react";

/**
 * Puts the public header and footer around marketplace pages. Reader, admin,
 * organisation, studio and console screens have their own shells, and the
 * sign-in pages stay bare. The header and footer are server components passed
 * in as props, so only this small gate runs in the browser.
 *
 * PR-08: a skip link comes first and jumps to the page content, which sits in
 * the one element with id "main". PR-01: the header is sticky, so the page is
 * told its real height (--site-header-h, read by scroll-padding-top in
 * site-chrome.css) and a focused link is never left underneath it.
 *
 * /payouts and /verify belong to the Studio (PR-13): they draw the Studio
 * shell themselves, so the marketplace header stays off them.
 */
const BARE_PREFIXES = [
  "/home", "/my-workbooks", "/read", "/today", "/you", "/groups", "/toolkit", "/student", "/consent",
  "/org", "/studio", "/console", "/admin", "/sign-in", "/sign-out", "/welcome", "/terms", "/auth", "/api", "/ex",
  "/payouts", "/verify",
] as const;

/** "/groups" is the reader's groups tab, so the public Akana for groups page lives at /for-groups. */
export function hasSiteChrome(pathname: string | null): boolean {
  if (!pathname) return true;
  return !BARE_PREFIXES.some((p) => pathname === p || pathname.startsWith(`${p}/`));
}

export const SKIP_LINK_TEXT = "Skip to content";

function useHeaderHeight(on: boolean) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!on) return;
    const root = document.documentElement;
    const header = ref.current?.querySelector<HTMLElement>(".site-header");
    if (!header) return;
    const set = () => root.style.setProperty("--site-header-h", `${Math.ceil(header.getBoundingClientRect().height)}px`);
    set();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(set);
    ro.observe(header);
    return () => {
      ro.disconnect();
      root.style.removeProperty("--site-header-h");
    };
  }, [on]);
  return ref;
}

export function SiteChrome({ header, footer, enabled, children }: { header: ReactNode; footer: ReactNode; enabled: boolean; children: ReactNode }) {
  const pathname = usePathname();
  const on = enabled && hasSiteChrome(pathname);
  const ref = useHeaderHeight(on);
  if (!on) return <>{children}</>;
  return (
    <div className="site-chrome" data-site-chrome="" ref={ref}>
      <a className="skip-link" href="#main">
        {SKIP_LINK_TEXT}
      </a>
      {header}
      <div id="main" className="site-main" tabIndex={-1}>
        {children}
      </div>
      {footer}
    </div>
  );
}
