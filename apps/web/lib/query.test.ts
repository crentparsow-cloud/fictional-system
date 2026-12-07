import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { QueryFailed, rowsOf } from "./query";

const web = join(__dirname, "..");
const read = (p: string) => readFileSync(join(web, p), "utf8");

/** Second Syracuse review, PR-07: no loading or error states; failed queries shown as empty. */
describe("failed queries are errors, not empty states (PR-07)", () => {
  it("rowsOf returns rows, and throws on a failed query", () => {
    expect(rowsOf({ data: [1, 2], error: null }, "t")).toEqual([1, 2]);
    expect(rowsOf({ data: null, error: null }, "t")).toEqual([]);
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    expect(() => rowsOf({ data: null, error: { code: "42501" } }, "t")).toThrow(QueryFailed);
    spy.mockRestore();
  });

  it("org reports no longer turn a failed read into 'no licence was running'", () => {
    const s = read("app/org/reports/page.tsx");
    expect(s).toContain('rowsOf(report, "org_report")');
    expect(s).not.toMatch(/\(report\.data \?\? \[\]\)/);
  });

  it("each data section has an error state inside its shell", () => {
    for (const d of ["app/(reader)", "app/studio", "app/org", "app/admin/(gated)", "app/console", "app/payouts", "app/explore", "app/library", "app/site"]) {
      expect(read(`${d}/error.tsx`), `${d}/error.tsx`).toContain("<SectionError");
    }
  });

  // A loading.tsx wraps the page in a Suspense boundary, so a redirect() thrown by the
  // page is streamed as a soft redirect with status 200 instead of a 307. Sections whose
  // pages redirect (sign-in, consent, tenant gates, old addresses) therefore have none.
  it("sections whose pages redirect have no loading state", () => {
    for (const d of ["app/(reader)", "app/studio", "app/org", "app/payouts", "app/library", "app/site"]) {
      expect(existsSync(join(web, d, "loading.tsx")), `${d}/loading.tsx`).toBe(false);
    }
    for (const d of ["app/admin/(gated)", "app/console", "app/explore"]) {
      expect(existsSync(join(web, d, "loading.tsx")), `${d}/loading.tsx`).toBe(true);
    }
  });

  it("the home library band says when it could not load", () => {
    expect(read("app/page.tsx")).toContain("libraryFailed: read === null");
  });
});
