import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * ST-01: the You page words count and the Today badge filter answers and
 * progress events by the reader's own enrolment ids, not by row level
 * security alone (which scanned the whole table, 0.5 s and 0.15 s a view).
 */
type Call = { table: string; ops: [string, unknown[]][] };
const calls: Call[] = [];
const rows: Record<string, unknown[]> = {};

function builder(table: string) {
  const call: Call = { table, ops: [] };
  calls.push(call);
  const b: Record<string, unknown> = {};
  for (const op of ["select", "eq", "in", "like", "gte", "limit", "order", "maybeSingle", "upsert"]) {
    b[op] = (...args: unknown[]) => {
      call.ops.push([op, args]);
      return b;
    };
  }
  b.then = (resolve: (v: unknown) => unknown) => resolve({ data: rows[table] ?? [], error: null });
  return b;
}
const client = { from: (t: string) => builder(t), rpc: async () => ({ data: null, error: null }) };

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/server", () => ({ createUserClient: async () => client }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => client }));
vi.mock("@/lib/funnel-server", () => ({ countEvent: async () => undefined }));

import { finishedStepToday } from "@/lib/push/badge-server";
import { loadWordsThisMonth } from "@/lib/habit/server";

const own = ["e-1", "e-2"];
const inFilter = (table: string) => calls.filter((c) => c.table === table).map((c) => c.ops.find(([op]) => op === "in"));

beforeEach(() => {
  calls.length = 0;
  for (const k of Object.keys(rows)) delete rows[k];
  rows.enrolments = own.map((id) => ({ id, tenant_id: "t" }));
});

describe("ST-01 own enrolment filter", () => {
  it("the Today badge reads progress events only for the reader's own enrolments", async () => {
    const now = new Date("2026-12-07T12:00:00Z");
    rows.progress_events = [{ at: "2026-12-07T09:00:00Z" }];
    expect(await finishedStepToday("user-1", "Europe/London", now)).toBe(true);
    const enrolCall = calls.find((c) => c.table === "enrolments")!;
    expect(enrolCall.ops).toContainEqual(["eq", ["user_id", "user-1"]]);
    expect(inFilter("progress_events")).toEqual([["in", ["enrolment_id", own]]]);
  });

  it("a reader with no enrolment reads no events (empty id list)", async () => {
    rows.enrolments = [];
    expect(await finishedStepToday("user-1", "Europe/London")).toBe(false);
    expect(inFilter("progress_events")).toEqual([["in", ["enrolment_id", []]]]);
  });

  it("the words count reads answers only for the reader's own enrolments", async () => {
    rows.answers = [];
    const out = await loadWordsThisMonth("user-1", new Date("2026-12-07T12:00:00Z"));
    expect(out).toEqual({ words: 0, line: null });
    const answerCalls = calls.filter((c) => c.table === "answers");
    expect(answerCalls.length).toBe(1);
    expect(answerCalls[0]?.ops).toContainEqual(["in", ["enrolment_id", own]]);
  });
});
