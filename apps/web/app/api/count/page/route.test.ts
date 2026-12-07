import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

/**
 * RX2-3 (migration 0084): the page view is counted through the service role,
 * with a utm tag outside the list counted as "other", and the body is read
 * with a hard cap whatever Content-Length says.
 */
const calls: { fn: string; args: Record<string, unknown> }[] = [];
vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    rpc: async (fn: string, args: Record<string, unknown>) => {
      calls.push({ fn, args });
      return { data: null, error: null };
    },
  }),
}));
vi.mock("@/lib/supabase/server", () => ({
  createUserClient: async () => {
    throw new Error("the page view must not use the visitor's client");
  },
}));

import { POST } from "./route";
import { eventIpMemory } from "@/lib/limits";

const post = (body: string, ip = "203.0.113.10") =>
  POST(new NextRequest("http://localhost:3000/api/count/page", { method: "POST", headers: { "content-type": "application/json", "x-forwarded-for": ip }, body }));

beforeEach(() => {
  calls.length = 0;
  eventIpMemory.reset();
});

describe("POST /api/count/page", () => {
  it("counts through the service role", async () => {
    expect((await post(JSON.stringify({ page: "home", source: "direct", utm: "newsletter" }))).status).toBe(204);
    expect(calls).toEqual([{ fn: "record_page_view", args: { p_page: "home", p_source: "direct", p_utm: "newsletter" } }]);
  });

  it("counts a tag outside the list as other", async () => {
    expect((await post(JSON.stringify({ page: "home", source: "direct", utm: "spam123" }))).status).toBe(204);
    expect(calls[0]!.args.p_utm).toBe("other");
  });

  it("refuses a body over the cap without reading it all, with no Content-Length", async () => {
    const big = JSON.stringify({ page: "home", source: "direct", utm: "", pad: "x".repeat(10_000) });
    const res = await post(big, "203.0.113.11");
    expect(res.status).toBe(413);
    expect(calls).toEqual([]);
  });
});
