import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

/**
 * RX2-4: a tenant home in a fault state is never given the public cache
 * header. The proxy asks tenant_catalogue (what the page draws) first and
 * adds the header only for a list with a title in it.
 */
const TENANT = "e8400000-0000-0000-0000-0000000000b1";
vi.mock("server-only", () => ({}));
vi.mock("@/lib/tenant-resolve", () => ({
  resolveRequestTenant: async () => ({ id: TENANT, slug: "org-84a", kind: "white_label", source: "config" }),
  routeDecision: () => "serve",
  proxyRequestHeaders: (h: Headers) => new Headers(h),
  tenantSignInEnabled: async () => false,
  tenantSiteRoute: (path: string) => (path === "/" ? { action: "rewrite", to: "/site" } : { action: "not_found" }),
  isTenantSiteInternalPath: () => false,
}));
vi.mock("@/lib/supabase/proxy", () => ({
  refreshSession: async () => {
    throw new Error("the tenant home never refreshes a session");
  },
  stripSessionCookies: () => undefined,
}));

import { proxy } from "@/proxy";
import { PUBLIC_PAGE_CACHE, tenantHomeCacheable, tenantHomeState } from "@/lib/public-cache";

const home = () =>
  proxy(new NextRequest("https://books.org84a.example/", { method: "GET", headers: { host: "books.org84a.example", "accept-language": "en-GB,en;q=0.9" } }));

function answer(body: unknown, status = 200) {
  return vi.fn(async () => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } }));
}

beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://db.example");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "pk_test");
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("tenant home edge cache (RX2-4)", () => {
  it("is stored when the catalogue has a title", async () => {
    const f = answer([{ workbook_id: "w1" }]);
    vi.stubGlobal("fetch", f);
    const res = await home();
    expect(res.headers.get("cache-control")).toBe(PUBLIC_PAGE_CACHE);
    expect(String((f.mock.calls[0] as unknown[])[0])).toContain("/rest/v1/rpc/tenant_catalogue?select=workbook_id&limit=1");
  });

  it("is not stored when the catalogue cannot be read", async () => {
    vi.stubGlobal("fetch", answer({ code: "57014" }, 500));
    expect((await home()).headers.get("cache-control")).not.toBe(PUBLIC_PAGE_CACHE);
  });

  it("is not stored when the catalogue is empty or the site is not active", async () => {
    vi.stubGlobal("fetch", answer([]));
    expect((await home()).headers.get("cache-control")).not.toBe(PUBLIC_PAGE_CACHE);
  });

  it("is not stored when the check throws or times out", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Promise.reject(new Error("network"))));
    expect((await home()).headers.get("cache-control")).not.toBe(PUBLIC_PAGE_CACHE);
    const slow = vi.fn((_u: unknown, init?: RequestInit) => new Promise<Response>((_r, reject) => init?.signal?.addEventListener("abort", () => reject(new Error("aborted")))));
    expect(await tenantHomeState(TENANT, { supabaseUrl: "https://db.example", publishableKey: "pk", fetchImpl: slow as unknown as typeof fetch, timeoutMs: 5 })).toBe("unavailable");
  });

  it("only ok may be cached", () => {
    expect(tenantHomeCacheable("ok")).toBe(true);
    expect(tenantHomeCacheable("empty")).toBe(false);
    expect(tenantHomeCacheable("unavailable")).toBe(false);
  });
});
