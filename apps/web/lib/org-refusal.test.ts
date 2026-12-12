import { describe, expect, it } from "vitest";
import type Stripe from "stripe";
import { handleOrgBillingEvent, type OrgBillingRepo } from "@/lib/org-billing-events";
import { closeDuplicateSubscription } from "@/lib/duplicate-subscription";
import { ORG_REFUSED_CLOSE, ORG_REFUSED_MARK, refundRefusedPack } from "@/lib/org-refusal";
import { FakeStripeBilling } from "@/lib/testing/fake-stripe-billing";

/**
 * MO-07 (fix plan 2). An organisation pays when self-serve is off or the
 * plan was withdrawn. Before: logged only, no refund, the subscription kept
 * running. Now: the subscription is cancelled, the payment refunded in full,
 * and the outcome carries what the staff alert says.
 */

const USER = "a0300000-0000-0000-0000-000000000010";
const WB = "a0300000-0000-0000-0000-0000000000d1";
const event = (type: string, object: unknown) => ({ id: "evt_r", type, created: 1790000000, livemode: false, data: { object } }) as unknown as Stripe.Event;

function repo(closed: { signup?: boolean; pack?: boolean }) {
  const refused: string[] = [];
  const r: OrgBillingRepo = {
    retrieveSubscription: async () => null,
    apply: async () => "applied",
    recordInvoice: async () => "recorded",
    recordReceipt: async () => "recorded",
    provision: async () => (closed.signup ? "closed" : { licenceId: "lic" }),
    seatOrganiser: async () => null,
    provisionPack: async () => (closed.pack ? "closed" : { licenceId: "lic" }),
    refuseSignup: async (id) => {
      refused.push(id);
      return "refunded";
    },
    refusePack: async (pi) => {
      refused.push(pi);
      return "refunded";
    },
    attachTerms: async () => true,
  };
  return { repo: r, refused };
}

describe("MO-07 a refused organisation payment", () => {
  it("a sign-up paid while self-serve is off is cancelled and refunded", async () => {
    const { repo: r, refused } = repo({ signup: true });
    const meta = { akana_kind: "org_signup", user_id: USER, plan: "group_member_month", org_kind: "community_group", org_name: "Club", quantity: "6" };
    const out = await handleOrgBillingEvent(event("checkout.session.completed", { id: "cs_1", mode: "subscription", payment_status: "paid", subscription: "sub_R", metadata: meta }), r);
    expect(out).toMatchObject({ action: "self_serve_closed", refused: "refunded" });
    expect(refused).toEqual(["sub_R"]);
  });

  it("a group licence paid when it can no longer be sold is refunded", async () => {
    const { repo: r, refused } = repo({ pack: true });
    const meta = { akana_kind: "org_pack", user_id: USER, workbook_id: WB, org_name: "Book club" };
    const out = await handleOrgBillingEvent(event("checkout.session.completed", { id: "cs_p", mode: "payment", payment_status: "paid", payment_intent: "pi_p", amount_total: 3900, metadata: meta }), r);
    expect(out).toMatchObject({ action: "self_serve_closed", refused: "refunded" });
    expect(refused).toEqual(["pi_p"]);
  });

  it("an accepted sign-up refunds nothing", async () => {
    const { repo: r, refused } = repo({});
    const meta = { akana_kind: "org_signup", user_id: USER, plan: "group_member_month", org_kind: "community_group", org_name: "Club", quantity: "6" };
    await handleOrgBillingEvent(event("checkout.session.completed", { id: "cs_1", mode: "subscription", payment_status: "paid", subscription: "sub_R", metadata: meta }), r);
    expect(refused).toEqual([]);
  });

  it("in Stripe: the subscription is cancelled with the refusal mark and the payment refunded once", async () => {
    const f = new FakeStripeBilling();
    f.subs.set("sub_R", { id: "sub_R", status: "active", customer: "cus_R", start_date: 1790000000, interval: "month", cancel_at_period_end: false, cancel_at: null, canceled_at: null });
    f.invoices.push({ id: "in_R", subscription: "sub_R", amount_paid: 3600, currency: "gbp", billing_reason: "subscription_create", paid_at: 1790000000, period: { start: 1790000000, end: 1792600000 }, payment: { payment_intent: "pi_R" } });
    const first = await closeDuplicateSubscription(f.api(), "sub_R", ORG_REFUSED_CLOSE);
    expect(first.refund).toBe("refunded");
    expect(f.cancelled).toEqual(["sub_R"]);
    expect(f.refunds).toHaveLength(1);
    expect(f.refunds[0]).toMatchObject({ amount: 3600, metadata: { akana_reason: "org_signup_refused" } });
    const again = await closeDuplicateSubscription(f.api(), "sub_R", ORG_REFUSED_CLOSE);
    expect(again.refund).toBe("already_refunded");
    expect(f.refunds).toHaveLength(1);
    expect(ORG_REFUSED_MARK).toMatch(/refused/);
  });

  it("in Stripe: a refused group licence payment is refunded once", async () => {
    const f = new FakeStripeBilling();
    expect(await refundRefusedPack(f.api(), "pi_P", "cs_P")).toBe("refunded");
    expect(await refundRefusedPack(f.api(), "pi_P", "cs_P")).toBe("already_refunded");
    expect(f.refunds).toHaveLength(1);
    expect(f.refunds[0]?.idempotencyKey).toBe("akana-org-pack-refused-cs_P");
  });
});
