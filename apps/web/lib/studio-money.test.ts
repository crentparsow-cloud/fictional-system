import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { moneyRedirect } from "@/lib/studio-money";

const web = join(__dirname, "..");
const read = (p: string) => readFileSync(join(web, p), "utf8");

/** Second Syracuse review, PR-13: money in one Studio page, payouts inside the Studio. */
describe("Studio money (PR-13)", () => {
  it("old earnings and payments links land on the money page with their organisation and range", () => {
    expect(moneyRedirect({ org: "o1", from: "2026-01", to: "2026-03", x: "y" }, null)).toBe("/studio/money?org=o1&from=2026-01&to=2026-03");
    expect(moneyRedirect({}, "payments")).toBe("/studio/money#payments");
  });

  it("the Studio menu has one Money link and no separate earnings or payments", () => {
    const shell = read("components/studio/StudioShell.tsx");
    expect(shell).toContain('href="/studio/money"');
    expect(shell).not.toContain('href="/studio/earnings"');
    expect(shell).not.toContain('href="/studio/payments"');
  });

  it("the money page holds both halves", () => {
    const page = read("app/studio/money/page.tsx");
    expect(page).toContain("<EarningsSections");
    expect(page).toContain("<PaymentsSections");
  });

  it("payouts draw the Studio shell", () => {
    expect(existsSync(join(web, "app/payouts/layout.tsx"))).toBe(true);
    expect(read("app/payouts/layout.tsx")).toContain("<StudioShell>");
    expect(read("app/payouts/page.tsx")).not.toContain("<main");
  });

  it("a failed balance or statements read says so, and is never shown as no earnings", () => {
    const e = read("components/studio/money/EarningsSections.tsx");
    expect(e).toMatch(/balances\.error \?[\s\S]{0,200}could not be read/);
    expect(e).toMatch(/statements\.error \?[\s\S]{0,200}could not be read/);
  });
});
