import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { PLAN_ANCHORS, planCards, type PricingInput } from "./pricing-page";
import { pricingSignInHref } from "@/components/pricing/PricingJoin";

const row = (id: string, gbp: number) => ({ id, kind: "membership", amounts: { GBP: gbp }, stripe_price_id: "price_x", active: true });
const ROWS = [row("member_month", 799), row("member_year", 6999), row("member_two_month", 1199), row("member_two_year", 10499)];
const input = (over: Partial<PricingInput> = {}): PricingInput => ({
  rows: ROWS,
  trial: { monthly: 0, yearly: 0 },
  sharedOpen: true,
  sharedYearlyOpen: true,
  open: { monthly: true, yearly: true },
  ...over,
});

/** Second Syracuse review, PR-03: nobody could join a membership from the pricing page. */
describe("pricing page Join buttons (PR-03)", () => {
  it("every membership card that can be bought has a Join button for its own plan", () => {
    const cards = planCards(input());
    const joins = Object.fromEntries(cards.filter((c) => c.joinLabel).map((c) => [c.id, [c.checkout, c.joinLabel]]));
    expect(joins).toEqual({
      annual: ["yearly", "Join, annual"],
      monthly: ["monthly", "Join, monthly"],
      two: ["two_monthly", "Join for two, monthly"],
      two_annual: ["two_yearly", "Join for two, annual"],
    });
    expect(cards.find((c) => c.id === "workbook")!.joinLabel).toBeNull();
  });

  it("a single plan with a trial says so on its button; the two-person plans have none", () => {
    const cards = planCards(input({ trial: { monthly: 14, yearly: 21 } }));
    expect(cards.find((c) => c.id === "annual")!.joinLabel).toBe("Start the annual trial");
    expect(cards.find((c) => c.id === "monthly")!.joinLabel).toBe("Start the monthly trial");
    expect(cards.find((c) => c.id === "two")!.joinLabel).toBe("Join for two, monthly");
  });

  it("a plan whose Stripe price is not set has no button", () => {
    const cards = planCards(input({ open: { monthly: false, yearly: true } }));
    expect(cards.find((c) => c.id === "monthly")!.joinLabel).toBeNull();
  });

  it("each card has its own anchor and sign-in brings the visitor back to it", () => {
    expect(new Set(Object.values(PLAN_ANCHORS)).size).toBe(5);
    expect(pricingSignInHref("two-people")).toBe("/sign-in?next=%2Fpricing%23two-people");
  });

  it("the page renders the Join button and the checkout route it calls is the membership one", () => {
    const page = readFileSync(join(__dirname, "..", "app", "pricing", "page.tsx"), "utf8");
    expect(page).toContain("<PricingJoin");
    expect(page).not.toContain("Start from the library");
    const btn = readFileSync(join(__dirname, "..", "components", "pricing", "PricingJoin.tsx"), "utf8");
    expect(btn).toContain("<JoinLastStep");
    expect(btn).toContain("CHECKOUT_CONSENTS.membership.version");
    // The last step (DMCC regime) posts to the membership checkout with the payment box's words.
    const last = readFileSync(join(__dirname, "..", "components", "membership", "JoinLastStep.tsx"), "utf8");
    expect(last).toContain('"/api/checkout/membership"');
    expect(last).toContain("payment: quote.payment");
  });
});
