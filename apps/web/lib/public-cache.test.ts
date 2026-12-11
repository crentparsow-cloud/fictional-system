import { describe, expect, it } from "vitest";
import { PUBLIC_PAGE_CACHE, PUBLIC_PAGE_EDGE_CACHE, publicCacheHeaders } from "@/lib/public-cache";

/** PR-02: public marketing pages are cached at the edge; nothing signed in or personal ever is. */
const hdrs = (o: Record<string, string> = {}) => ({ get: (n: string) => o[n.toLowerCase()] ?? null });
const base = { method: "GET", kind: "marketplace" as const, cookieNames: [] as string[], setsCookie: false, headers: hdrs({ "accept-language": "en-GB,en;q=0.9" }), search: "" };

describe("publicCacheHeaders", () => {
  it("caches the signed-out home, pricing and help pages at the edge, never in the browser", () => {
    for (const path of ["/", "/pricing", "/help", "/help/getting-started"]) {
      const h = publicCacheHeaders({ ...base, path });
      expect(h?.["Cache-Control"]).toBe(PUBLIC_PAGE_CACHE);
      expect(h?.["Vercel-CDN-Cache-Control"]).toBe(PUBLIC_PAGE_EDGE_CACHE);
    }
    // Next overrides Cache-Control on pages rendered per request, so the CDN header carries the rule (PR-02 fix).
    expect(PUBLIC_PAGE_EDGE_CACHE).toBe("max-age=300, stale-while-revalidate=86400");
    expect(PUBLIC_PAGE_CACHE).toBe("public, max-age=0, s-maxage=300, stale-while-revalidate=86400");
  });

  it("never caches an RSC or prefetch request, which would share the page's address", () => {
    expect(publicCacheHeaders({ ...base, path: "/pricing", headers: hdrs({ rsc: "1" }) })).toBeNull();
    expect(publicCacheHeaders({ ...base, path: "/pricing", headers: hdrs({ "next-router-prefetch": "1" }) })).toBeNull();
    expect(publicCacheHeaders({ ...base, path: "/pricing", search: "?_rsc=abc" })).toBeNull();
  });

  it("stores only default-language renders", () => {
    expect(publicCacheHeaders({ ...base, path: "/", headers: hdrs({}) })).not.toBeNull();
    expect(publicCacheHeaders({ ...base, path: "/", headers: hdrs({ "accept-language": "en-US,en;q=0.8" }) })).toBeNull();
  });

  it("never caches a request that carries a session cookie", () => {
    for (const name of ["__Host-akana-auth", "__Host-akana-auth.0", "__Host-akana-tenant-session", "sb-abc-auth-token"]) {
      expect(publicCacheHeaders({ ...base, path: "/pricing", cookieNames: ["consent", name] })).toBeNull();
    }
    expect(publicCacheHeaders({ ...base, path: "/pricing", cookieNames: ["akana_counting_off"] })).not.toBeNull();
  });

  it("never caches a response that sets a cookie, a write, or a reader page", () => {
    expect(publicCacheHeaders({ ...base, path: "/", setsCookie: true })).toBeNull();
    expect(publicCacheHeaders({ ...base, path: "/", method: "POST" })).toBeNull();
    for (const path of ["/you", "/today", "/read/x", "/w/some-title", "/explore", "/console", "/admin", "/api/session", "/help/a/b"]) {
      expect(publicCacheHeaders({ ...base, path })).toBeNull();
    }
  });

  it("on a white-label host caches the tenant home only", () => {
    expect(publicCacheHeaders({ ...base, kind: "white_label", path: "/" })).not.toBeNull();
    expect(publicCacheHeaders({ ...base, kind: "white_label", path: "/pricing" })).toBeNull();
    expect(publicCacheHeaders({ ...base, kind: "white_label", path: "/w/x" })).toBeNull();
  });
});
