import { describe, expect, it } from "vitest";
import type Stripe from "stripe";
import { coolingOffCancelApplies, coolingOffEndsAt, coolingOffForRow, inCoolingOff, proRataRefund, refundCoolingOff } from "@/lib/membership-refund";
import { cancelConsequence } from "@/lib/cancel-flow";
import { cancelRequestedInCoolingOff } from "@/lib/stripe-webhook";
import { FakeStripeBilling } from "@/lib/testing/fake-stripe-billing";

/**
 * Fix plan 2, MO-05 and MO-06 (ported from syr2/money/proofs/vitest/MO-pure.test.ts).
 * MO-05: the cooling-off period ends at the end of the 14th day after the
 * contract day, London time, across clock changes. MO-06: a yearly renewal
 * opens a new window, and the cancel page, the webhook and the refund agree.
 */

const d = (s: string) => new Date(s);
const sec = (s: string) => Math.floor(Date.parse(s) / 1000);

describe("MO-05 the end of the 14th day, London time", () => {
  it("joined 1 Dec 09:00, cancels 15 Dec 20:00: still inside", () => {
    expect(inCoolingOff(d("2026-12-01T09:00:00Z"), d("2026-12-15T20:00:00Z"))).toBe(true);
  });
  it("the same rule through the cancel decision the page and webhook share", () => {
    const sub = { status: "active" as const, start_date: sec("2026-12-01T09:00:00Z"), trial_end: null };
    expect(coolingOffCancelApplies(sub, d("2026-12-15T20:00:00Z"))).toBe(true);
  });
  it("ends at midnight in winter (GMT)", () => {
    expect(coolingOffEndsAt(d("2026-12-01T09:00:00Z")).toISOString()).toBe("2026-12-16T00:00:00.000Z");
    expect(inCoolingOff(d("2026-12-01T09:00:00Z"), d("2026-12-15T23:59:59Z"))).toBe(true);
    expect(inCoolingOff(d("2026-12-01T09:00:00Z"), d("2026-12-16T00:00:00Z"))).toBe(false);
  });
  it("ends at midnight London in summer (BST), which is 23:00 UTC", () => {
    expect(coolingOffEndsAt(d("2026-07-01T09:00:00Z")).toISOString()).toBe("2026-07-15T23:00:00.000Z");
  });
  it("counts London days: 23:30 UTC on 30 June is 1 July in London", () => {
    expect(coolingOffEndsAt(d("2026-06-30T23:30:00Z")).toISOString()).toBe("2026-07-15T23:00:00.000Z");
  });
  it("across the October clock change: joined in BST, ends at midnight GMT", () => {
    expect(coolingOffEndsAt(d("2026-10-20T10:00:00+01:00")).toISOString()).toBe("2026-11-04T00:00:00.000Z");
  });
  it("across the March clock change: joined in GMT, ends at midnight BST", () => {
    expect(coolingOffEndsAt(d("2027-03-20T10:00:00Z")).toISOString()).toBe("2027-04-03T23:00:00.000Z");
  });
  it("is not open before the contract", () => {
    expect(inCoolingOff(d("2026-12-01T09:00:00Z"), d("2026-12-01T08:59:59Z"))).toBe(false);
  });
  it("the refund decision uses the same end", () => {
    const r = proRataRefund({ amountPaid: 799, windowFrom: d("2026-12-01T09:00:00Z"), requestedAt: d("2026-12-15T20:00:00Z"), periodStart: d("2026-12-01T09:00:00Z"), periodEnd: d("2027-01-01T09:00:00Z"), now: d("2026-12-15T20:00:00Z") });
    expect(r.due).toBe(true);
  });
});

describe("MO-06 yearly renewal cooling-off, one rule on every path", () => {
  const started = "2025-11-01T09:00:00Z";
  const renewed = "2026-11-01T09:00:00Z";
  const yearlySub = (status: string, cancelledAt: number) =>
    ({
      id: "sub_y",
      status,
      start_date: sec(started),
      trial_end: null,
      cancel_at_period_end: true,
      cancel_at: null,
      canceled_at: cancelledAt,
      items: { data: [{ id: "si_y", current_period_start: sec(renewed), current_period_end: sec("2027-11-01T09:00:00Z"), price: { id: "price_y", recurring: { interval: "year" } } }] },
    }) as unknown as Stripe.Subscription;
  const row = { status: "active", startedAt: started, trialEnd: null, createdAt: started, plan: "member_year", currentPeriodEnd: "2027-11-01T09:00:00Z" };

  it("a yearly member who cancels 3 days after the renewal is inside the renewal window (hand)", () => {
    const at = d("2026-11-04T09:00:00Z");
    expect(coolingOffCancelApplies(yearlySub("active", sec("2026-11-04T09:00:00Z")), at)).toBe(true);
  });

  it("the cancel page, the webhook and the shared rule agree on every day from the renewal to a month after", () => {
    for (let day = -3; day <= 30; day += 1) {
      const t = sec(renewed) + day * 86_400 + 3600;
      const at = new Date(t * 1000);
      const page = coolingOffForRow(row, at);
      const webhook = cancelRequestedInCoolingOff(yearlySub("active", t), { created: t });
      expect(page.applies, `day ${day}`).toBe(webhook);
      expect(page.applies, `day ${day}`).toBe(day >= 0 && day <= 14);
    }
  });

  it("the page says the membership renewed, and ends it today", () => {
    const page = coolingOffForRow(row, d("2026-11-04T09:00:00Z"));
    expect(page).toEqual({ applies: true, afterTrial: false, renewal: true });
    const view = { kind: "cancellable" as const, plan: "yearly" as const, pausable: false, pauseRunning: false, trialing: false, periodEnd: row.currentPeriodEnd };
    const words = cancelConsequence(view as never, page.applies, (iso) => iso.slice(0, 10), page.afterTrial, page.renewal === true);
    expect(words).toMatch(/renewed less than 14 days ago/);
    expect(words).toMatch(/ends today/);
  });

  it("a monthly member gets no window at a renewal", () => {
    const monthly = { ...row, plan: "member_month", currentPeriodEnd: "2026-12-01T09:00:00Z" };
    expect(coolingOffForRow(monthly, d("2026-11-04T09:00:00Z")).applies).toBe(false);
  });

  it("the refund pays the unused days of the renewed year, counted from the same moment", async () => {
    const f = new FakeStripeBilling();
    f.subs.set("sub_y", { id: "sub_y", status: "active", customer: "cus_y", start_date: sec(started), interval: "year", cancel_at_period_end: true, cancel_at: null, canceled_at: sec("2026-11-04T09:00:00Z") });
    f.invoices.push({
      id: "in_y2",
      subscription: "sub_y",
      amount_paid: 6999,
      currency: "gbp",
      billing_reason: "subscription_cycle",
      // paid two hours after the year began: the window still opens at the start of the year
      paid_at: sec(renewed) + 7200,
      period: { start: sec(renewed), end: sec("2027-11-01T09:00:00Z") },
      payment: { payment_intent: "pi_y2" },
    });
    const out = await refundCoolingOff(f.api(), "sub_y", { now: d("2026-11-15T20:00:00Z"), reason: "cooling_off_cancel" });
    expect(out.status).toBe("refunded");
  });
});
