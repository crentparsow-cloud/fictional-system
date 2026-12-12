import { describe, expect, it } from "vitest";
import { PAYMENT_ACK, PAYMENT_ACK_CHANGED_MESSAGE, PAYMENT_ACK_REQUIRED_MESSAGE } from "@/lib/checkout-consent";
import { groupPlanQuote, isConsumerOrgPlan, orgPaymentAckDecision } from "@/lib/org-payment-ack";
import { parseSignupForm } from "@/lib/org-billing";

/** 0090: who the subscription regime covers among organisation plans, and the Group plan's last step. */
describe("consumer organisation plans", () => {
  it("covers the Group plan only; team and small organisation plans are bought for a business or charity", () => {
    expect(isConsumerOrgPlan("group_member_month")).toBe(true);
    for (const p of ["teams_seat_month", "teams_seat_year", "small_org_year", "group_licence_six", "", null]) expect(isConsumerOrgPlan(p)).toBe(false);
  });

  it("the order form only takes a team plan for a business or a charity, so its buyer acts for that organisation", () => {
    const form = (v: Record<string, string>) => (k: string) => v[k] ?? null;
    const base = { name: "Acme", quantity: "5", adult: "yes", renews: "yes" };
    expect(parseSignupForm(form({ ...base, plan: "teams_seat_month", org_kind: "community_group" }))).toBeNull();
    expect(parseSignupForm(form({ ...base, plan: "teams_seat_month", org_kind: "business" }))).not.toBeNull();
    expect(parseSignupForm(form({ ...base, plan: "group_member_month", org_kind: "business" }))).toBeNull();
  });
});

describe("groupPlanQuote", () => {
  const price = { unitMinor: 600, currency: "GBP" };

  it("states the total for the number of people, monthly, and the box words for that total", () => {
    const q = groupPlanQuote(price, 5)!;
    expect(q.amountMinor).toBe(3000);
    expect(q.price).toBe("£30.00");
    expect(q.payment).toEqual({ version: PAYMENT_ACK.version, text: "I understand I will pay £30.00 every month until I cancel." });
    const rows = Object.fromEntries(q.keyInformation.map((r) => [r.label, r.value]));
    expect(rows.Price).toBe("£30.00 every month (£6.00 a person), taken automatically.");
    expect(rows["How long"]).toContain("no minimum term");
    expect(rows.Reminders).toBe("We email you a reminder every six months, 3 to 14 days before a payment.");
    expect(rows["Cooling-off"]).toContain("within 14 days of your first payment");
    expect(rows["To cancel"]).toContain("Billing");
  });

  it("offers nothing without a usable price or number", () => {
    expect(groupPlanQuote(null, 5)).toBeNull();
    expect(groupPlanQuote({ unitMinor: 0, currency: "GBP" }, 5)).toBeNull();
    expect(groupPlanQuote(price, 0)).toBeNull();
    expect(groupPlanQuote(price, Number.NaN)).toBeNull();
    expect(groupPlanQuote({ unitMinor: 600, currency: "??" }, 5)).toBeNull();
  });
});

describe("orgPaymentAckDecision", () => {
  const q = groupPlanQuote({ unitMinor: 600, currency: "GBP" }, 4)!;
  const sent = (v: Record<string, string>) => (k: string) => v[k] ?? null;
  const ok = { payment_ack: "yes", payment_version: q.payment.version, payment_text: q.payment.text };

  it("goes ahead on a tick with the words for this total", () => {
    expect(orgPaymentAckDecision(sent(ok), q)).toEqual({ ok: true, version: q.payment.version, text: q.payment.text });
  });

  it("refuses without the tick", () => {
    expect(orgPaymentAckDecision(sent({ ...ok, payment_ack: "" }), q)).toEqual({ ok: false, error: PAYMENT_ACK_REQUIRED_MESSAGE });
  });

  it("refuses words for another total or an old version", () => {
    const five = groupPlanQuote({ unitMinor: 600, currency: "GBP" }, 5)!;
    expect(orgPaymentAckDecision(sent({ ...ok, payment_text: five.payment.text }), q)).toEqual({ ok: false, error: PAYMENT_ACK_CHANGED_MESSAGE });
    expect(orgPaymentAckDecision(sent({ ...ok, payment_version: "pay-old" }), q)).toEqual({ ok: false, error: PAYMENT_ACK_CHANGED_MESSAGE });
  });
});
