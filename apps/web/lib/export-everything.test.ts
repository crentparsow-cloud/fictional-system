import { describe, expect, it, vi } from "vitest";

/**
 * PO-05 (second review): /trust says the download has everything you wrote.
 * The export read the newest 1,000 highlights and 500 then-and-now entries
 * only. It now reads every one, a page at a time, and counts any that would
 * not open. The sealing is faked here; the paging is real.
 */

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/server", () => ({ createUserClient: async () => null }));
vi.mock("@/lib/answers", () => ({
  seal: async (_ctx: unknown, v: unknown) => JSON.stringify(v),
  unseal: async (_ctx: unknown, sealed: string) => {
    if (sealed === "BROKEN") throw new Error("will not open");
    return JSON.parse(sealed);
  },
}));

import { loadAllMarks } from "@/lib/marks-server";
import { loadAllEntries, loadEntries } from "@/lib/then-now-server";

const USER = "11111111-1111-4111-8111-111111111111";

function fakeClient(table: string, rows: Record<string, unknown>[]) {
  return {
    from(t: string) {
      expect(t).toBe(table);
      let from = 0;
      let to = rows.length - 1;
      const q = {
        select: () => q,
        eq: () => q,
        order: () => q,
        limit: (n: number) => {
          to = n - 1;
          return q;
        },
        range: (a: number, b: number) => {
          from = a;
          to = b;
          return q;
        },
        then: (resolve: (v: unknown) => void) => resolve({ data: rows.slice(from, to + 1), error: null }),
      };
      return q;
    },
  } as never;
}

const enrolments = { tenant_id: "t1", workbooks: { title: "A book" } };

describe("PO-05 the export carries every highlight and every check-in", () => {
  it("reads all 2,345 marks, not the newest 1,000", async () => {
    const rows = Array.from({ length: 2345 }, (_, i) => ({
      id: `m${i}`,
      ref: `p${i}`,
      colour: "yellow",
      sealed: i === 7 ? "BROKEN" : JSON.stringify({ note: `note ${i}`, excerpt: "x" }),
      updated_at: "2026-12-01T00:00:00Z",
      enrolment_id: "e1",
      enrolments,
    }));
    const r = await loadAllMarks(fakeClient("reader_marks", rows), USER, { all: true });
    expect(r?.items).toHaveLength(2344);
    expect(r?.unreadable).toBe(1);
    // The highlights page still shows the newest page only.
    const page = await loadAllMarks(fakeClient("reader_marks", rows), USER);
    expect(page?.items.length).toBeLessThanOrEqual(1000);
  });

  it("reads all 1,200 then-and-now entries and counts the one that will not open", async () => {
    const rows = Array.from({ length: 1200 }, (_, i) => ({
      id: `n${i}`,
      enrolment_id: "e1",
      step_ref: `s${i}`,
      sealed: i === 3 ? "BROKEN" : JSON.stringify({ feeling: 3, step: "A step" }),
      taken_at: "2026-12-01T00:00:00Z",
      enrolments,
    }));
    const all = await loadAllEntries(fakeClient("then_now_entries", rows), USER);
    expect(all?.items).toHaveLength(1199);
    expect(all?.unreadable).toBe(1);
    const page = await loadEntries(fakeClient("then_now_entries", rows), USER);
    expect(page?.length).toBe(499);
  });
});
