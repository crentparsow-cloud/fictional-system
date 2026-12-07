import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { publishPayCopy, ratesFromRow } from "@/lib/royalty-rates";

/**
 * MO-01 (fix plan 2): the Publish page promised 50% and 60% while the ledger
 * pays the royalty setting (65% and 80% in force). The page now states the
 * rates from public.royalty_rates and no figure is written in its copy.
 */

const live = { sale_rate_author: "0.6500", sale_rate_author_link: "0.8000", pool_share_author: "0.5000", is_placeholder: false };

describe("Publish page rates", () => {
  it("states the rates the ledger pays", () => {
    const copy = publishPayCopy(ratesFromRow(live));
    const text = copy.lines.map((l) => l.strong + l.rest).join(" ");
    expect(text).toContain("65% of net receipts");
    expect(text).toContain("80% of net receipts");
    expect(text).toContain("50% of the membership pool");
    expect(copy.note).toBeNull();
  });

  it("follows a change of rate with no change of code", () => {
    const text = publishPayCopy(ratesFromRow({ ...live, sale_rate_author: 0.7 })).lines[0]?.strong;
    expect(text).toBe("70% of net receipts");
  });

  it("says when the figures are provisional", () => {
    expect(publishPayCopy(ratesFromRow({ ...live, is_placeholder: true })).note).toMatch(/provisional/);
  });

  it("gives no figure when the rates cannot be read", () => {
    for (const row of [null, { ...live, sale_rate_author: null }, { ...live, pool_share_author: "abc" }, { ...live, sale_rate_author_link: 2 }]) {
      const copy = publishPayCopy(ratesFromRow(row as never));
      expect(JSON.stringify(copy)).not.toMatch(/\d\s*%/);
    }
  });

  it("no percentage is written in the Publish page or the author copy", () => {
    const page = readFileSync(join(__dirname, "../app/publish/page.tsx"), "utf8");
    // The pay section and FAQ: no "50%", "half of every sale" or similar written in.
    expect(page).not.toMatch(/\d+\s*%\s*of/);
    expect(page).not.toMatch(/half of every sale/i);
    const doc = readFileSync(join(__dirname, "../../../docs/legal/publish-with-akana-copy.md"), "utf8");
    expect(doc).not.toMatch(/\b(50|60)%/);
    expect(doc).not.toMatch(/keep half of every sale/i);
  });
});
