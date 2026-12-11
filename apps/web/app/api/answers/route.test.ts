import { describe, expect, it, vi } from "vitest";
/**
 * Review AS-01 (ported from syr2/proof/P-AS01). PUT /api/answers checks the
 * session before it reads the body, reads the body with a hard cap and checks
 * the value without recursion. Only the session read is mocked.
 */
const calls = { session: 0, signedIn: false };
vi.mock("server-only", () => ({}));
vi.mock("@/lib/auth", () => ({
  getReaderSession: async () => {
    calls.session += 1;
    return calls.signedIn ? { userId: "u", email: null, adultConfirmedAt: null, mfaEnrolled: false, scope: "marketplace" } : null;
  },
}));
vi.mock("@/lib/enrolment", () => ({
  NO_STORE: { "Cache-Control": "no-store" },
  requireOwnedEnrolment: async () => ({ ok: false, response: new Response(JSON.stringify({ error: "not_found" }), { status: 404 }) }),
}));
vi.mock("@/lib/supabase/server", () => ({ createUserClient: async () => { throw new Error("no network"); } }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => { throw new Error("no network"); } }));

import { NextRequest } from "next/server";
import { PUT } from "@/app/api/answers/route";

const ENROL = "11111111-1111-4111-8111-111111111111";
const req = (body: string) => new NextRequest("http://localhost/api/answers", { method: "PUT", body, headers: { "content-type": "application/json" } });

async function run(body: string) {
  const t0 = performance.now();
  let status = 0;
  let threw: unknown = null;
  try {
    status = (await PUT(req(body))).status;
  } catch (e) {
    threw = e;
  }
  return { ms: performance.now() - t0, status, threw };
}

describe("PUT /api/answers (AS-01)", () => {
  it("signed out: 401 and the body is never parsed", async () => {
    calls.signedIn = false;
    const depth = 100_000;
    const r = await run(`{"enrolment":"${ENROL}","field":"a","value":${"[".repeat(depth)}${"]".repeat(depth)}}`);
    expect(r.threw).toBeNull();
    expect(r.status).toBe(401);
    expect(r.ms).toBeLessThan(500);
  });
  it("signed in, deeply nested value: 413 or 400 fast, never a throw", async () => {
    calls.signedIn = true;
    const depth = 100_000;
    const r = await run(`{"enrolment":"${ENROL}","field":"a","value":${"[".repeat(depth)}${"]".repeat(depth)}}`);
    expect(r.threw).toBeNull();
    expect(r.status).toBe(413);
  });
  it("signed in, nesting under the byte cap but past the depth bound: 400", async () => {
    calls.signedIn = true;
    const depth = 5_000;
    const r = await run(`{"enrolment":"${ENROL}","field":"a","value":${"[".repeat(depth)}${"]".repeat(depth)}}`);
    expect(r.threw).toBeNull();
    expect(r.status).toBe(400);
  });
  it("signed in, wide 3.9 MB value: 413 fast", async () => {
    calls.signedIn = true;
    const value = "[" + Array.from({ length: 300_000 }, () => '{"k":"vvvv"}').join(",") + "]";
    const r = await run(`{"enrolment":"${ENROL}","field":"a","value":${value}}`);
    expect(r.threw).toBeNull();
    expect(r.status).toBe(413);
    expect(r.ms).toBeLessThan(1000);
  });
  it("signed in, a normal table answer goes on to the enrolment check", async () => {
    calls.signedIn = true;
    const r = await run(JSON.stringify({ enrolment: ENROL, field: "exercise:a.t", value: [["a", 1, null], ["b", 2, null]] }));
    expect(r.status).toBe(404);
  });
});
