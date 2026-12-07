import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const read = (p: string) => readFileSync(join(__dirname, "..", p), "utf8");

/** Second Syracuse review: visible placeholders are hidden until they are filled. */
describe("no visible placeholders", () => {
  it("the workbook page has no disabled 'Buy the book (coming soon)' button", () => {
    expect(read("app/w/[slug]/page.tsx")).not.toContain("Buy the book (coming soon)");
  });
  it("Start here shows the Q&A only when dates are set, and videos only when there are some", () => {
    const s = read("app/studio/start-here/page.tsx");
    expect(s).toMatch(/\{cfg\.qaDates\.length \? \(\s*<section className="card" aria-labelledby="qa-h">/);
    expect(s).not.toContain("Dates will be announced here");
    expect(s).toMatch(/\{cfg\.videos\.length \? \(/);
  });
});
