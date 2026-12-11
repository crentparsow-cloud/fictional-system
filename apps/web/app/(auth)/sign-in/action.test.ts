import { beforeEach, describe, expect, it, vi } from "vitest";
/**
 * Review AS-02 (ported from syr2/proof/P-AS02, then the retest gap). verifyEmailCode
 * counts every try in the database before it asks Supabase, and only for the
 * browser that asked for the code. The fake database below plays
 * public.signin_code_window_for and signin_code_try_for (0084): five tries per
 * code request, none for a try without that request's token.
 */
const state = {
  verifyCalls: 0,
  redirects: [] as string[],
  windows: new Map<string, { request: string; tries: number }>(),
  rpcMode: "db" as "db" | "silent",
  set: [] as [string, string][],
};
const jar = new Map<string, string>();
vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (k: string) => (jar.has(k) ? { name: k, value: jar.get(k) } : undefined),
    set: (k: string, v: string) => {
      state.set.push([k, v]);
    },
    delete: () => {},
  }),
  headers: async () => new Headers({ "x-forwarded-for": "203.0.113.7", host: "localhost" }),
}));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    state.redirects.push(to);
    throw new Error("NEXT_REDIRECT " + to);
  },
}));
vi.mock("@/lib/limits", () => ({
  signinSalt: () => "test-salt-0084",
  signinDecision: async () => "allowed",
}));
vi.mock("@/lib/supabase/server", () => ({
  createUserClient: async () => ({
    auth: {
      signInWithOtp: async () => ({ error: null }),
      verifyOtp: async () => {
        state.verifyCalls += 1;
        return { data: null, error: { status: 403, name: "AuthApiError", message: "Token has expired or is invalid" } };
      },
    },
  }),
}));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    rpc: async (fn: string, args: Record<string, unknown>) => {
      if (state.rpcMode === "silent") return { data: null, error: null };
      const key = String(args.p_email_hash);
      if (fn === "signin_code_window_for") {
        state.windows.set(key, { request: String(args.p_request_hash), tries: 0 });
        return { data: true, error: null };
      }
      if (fn !== "signin_code_try_for") return { data: true, error: null };
      const w = state.windows.get(key);
      if (!w || w.request !== String(args.p_request_hash) || w.tries >= 5) return { data: false, error: null };
      w.tries += 1;
      return { data: true, error: null };
    },
  }),
}));

import { requestMagicLink, verifyEmailCode } from "@/app/(auth)/sign-in/action";

const swallow = (e: unknown) => {
  if (!String(e).includes("NEXT_REDIRECT")) throw e;
};

async function guess(n: number) {
  for (let i = 0; i < n; i++) {
    const fd = new FormData();
    fd.set("code", String(10000000 + i));
    fd.set("next", "/library");
    await verifyEmailCode(fd).catch(swallow);
  }
}

/** The victim asks for a code: the cookies their browser would now hold. */
async function victimAsks(): Promise<Map<string, string>> {
  state.set = [];
  const fd = new FormData();
  fd.set("email", "victim@example.test");
  fd.set("next", "/library");
  await requestMagicLink(fd).catch(swallow);
  return new Map(state.set);
}

describe("wrong sign-in codes on the Akana site (AS-02)", () => {
  beforeEach(() => {
    state.verifyCalls = 0;
    state.redirects = [];
    state.windows.clear();
    state.rpcMode = "db";
    jar.clear();
  });

  it("only five of 50 guesses from the browser that asked reach Supabase, and every refusal reads as a wrong code", async () => {
    const victim = await victimAsks();
    expect(victim.get("akana_signin_request")).toMatch(/^[A-Za-z0-9_-]{43}$/);
    for (const [k, v] of victim) jar.set(k, v);
    state.redirects = [];
    await guess(50);
    expect(state.verifyCalls).toBe(5);
    expect(new Set(state.redirects)).toEqual(new Set(["/sign-in?sent=1&next=%2Flibrary&error=code"]));
  });

  it("someone who sets the address cookie but did not ask for the code spends none of its tries", async () => {
    const victim = await victimAsks();
    state.redirects = [];
    // The attacker names the victim's address, with no token or a made-up one.
    jar.set("akana_signin_email", "victim@example.test");
    await guess(20);
    jar.set("akana_signin_request", "A".repeat(43));
    await guess(20);
    expect(state.verifyCalls).toBe(0);
    expect(new Set(state.redirects)).toEqual(new Set(["/sign-in?sent=1&next=%2Flibrary&error=code"]));
    // The victim still has all five.
    for (const [k, v] of victim) jar.set(k, v);
    await guess(10);
    expect(state.verifyCalls).toBe(5);
  });

  it("fails closed when the database gives no plain yes", async () => {
    const victim = await victimAsks();
    for (const [k, v] of victim) jar.set(k, v);
    state.rpcMode = "silent";
    await guess(10);
    expect(state.verifyCalls).toBe(0);
  });
});
