import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { SiteChrome, hasSiteChrome } from "@/components/site/SiteChrome";

const web = join(__dirname, "..", "..");
const read = (p: string) => readFileSync(join(web, p), "utf8");

/** Second Syracuse review, PR-01 and PR-08. */
describe("public chrome: skip link and sticky header (PR-08, PR-01)", () => {
  const html = renderToStaticMarkup(
    createElement(
      SiteChrome,
      // children is required by the prop type, so it is also passed as the third argument, which wins.
      { header: createElement("header", { className: "site-header" }, "H"), footer: createElement("footer", null, "F"), enabled: true } as unknown as Parameters<typeof SiteChrome>[0],
      createElement("main", null, "body"),
    ),
  );

  it("the first thing on a public page is a skip link to #main", () => {
    expect(html.indexOf('<a class="skip-link" href="#main">')).toBeGreaterThan(-1);
    expect(html.indexOf("skip-link")).toBeLessThan(html.indexOf("site-header"));
  });

  it("exactly one element carries id main, and it holds the page", () => {
    expect(html.match(/id="main"/g)?.length).toBe(1);
    expect(html).toMatch(/id="main"[^>]*tabindex="-1"[^>]*>\s*<main>body<\/main>/);
  });

  it("no public page adds a second id main inside the chrome", () => {
    for (const p of ["app/gift/page.tsx", "app/gift/[token]/page.tsx", "app/search/page.tsx", "app/start/page.tsx", "components/home/HomeView.tsx"]) {
      expect(read(p), p).not.toContain('id="main"');
    }
  });

  it("scroll padding follows the sticky header on public and reader shells", () => {
    expect(read("app/site-chrome.css")).toMatch(/html:has\(\.site-chrome\)\s*\{\s*scroll-padding-block-start:\s*calc\(var\(--site-header-h/);
    expect(read("app/globals.css")).toMatch(/html:has\(\.reader-shell \.reader-nav\)\s*\{\s*scroll-padding-block-start/);
  });

  it("the admin layout has a skip link to its main", () => {
    const admin = read("app/admin/(gated)/layout.tsx");
    expect(admin).toContain('className="skip-link" href="#main"');
    expect(admin).toContain('<main id="main"');
  });

  it("payouts and verify are Studio pages, so the marketplace header stays off them (PR-13)", () => {
    expect(hasSiteChrome("/payouts")).toBe(false);
    expect(hasSiteChrome("/verify")).toBe(false);
    expect(hasSiteChrome("/pricing")).toBe(true);
  });
});
