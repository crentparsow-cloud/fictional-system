import type Stripe from "stripe";
import { describe, expect, it } from "vitest";
import { handleStripeEvent, type GrantDetails, type PurchaseRef, type PurchaseRepo, type RefundSummary } from "@/lib/stripe-webhook";
import type { LedgerRepo } from "@/lib/money/ledger";

/**
 * Fix plan 2. MO-11: a refund that arrives before checkout.session.completed
 * (Stripe does not promise order) found no purchase and was dropped, so the
 * sale was recorded and access granted for money already given back. MO-03:
 * a second paid purchase of a title the reader already holds is refunded at
 * once, like a second membership (M9).
 */

class Repo implements PurchaseRepo {
  purchases = new Map<string, PurchaseRef & { sessionId: string; pi: string | null; workbook: string; duplicateOf?: string | null }>();
  refunds = new Map<string, RefundSummary[]>();
  revokes: string[] = [];
  duplicateRefunds: string[] = [];
  seed(id: string, sessionId: string, workbook = "w1") {
    this.purchases.set(id, { id, status: "pending", sessionId, pi: null, workbook, userId: "u1" });
  }
  async findBySessionId(s: string) {
    return [...this.purchases.values()].find((p) => p.sessionId === s) ?? null;
  }
  async findByPaymentIntentId(pi: string) {
    return [...this.purchases.values()].find((p) => p.pi === pi) ?? null;
  }
  async grant(id: string, d: GrantDetails) {
    const p = this.purchases.get(id)!;
    p.status = "paid";
    p.pi = d.paymentIntentId;
  }
  async revoke(id: string) {
    this.revokes.push(id);
    this.purchases.get(id)!.status = "refunded";
  }
  async markFailed() {}
  async readerContact() {
    return { email: "reader@example.test", name: null };
  }
  async listRefunds(pi: string) {
    return this.refunds.get(pi) ?? [];
  }
  // The SQL rule (0079): the second paid purchase of a title is the duplicate of the first.
  async markDuplicate(id: string) {
    const p = this.purchases.get(id)!;
    if (p.duplicateOf) return p.duplicateOf;
    const keep = [...this.purchases.values()].find((q) => q.id !== id && q.workbook === p.workbook && q.status === "paid" && !q.duplicateOf);
    if (!keep || p.status !== "paid") return null;
    p.duplicateOf = keep.id;
    return keep.id;
  }
  async refundDuplicate(id: string) {
    this.duplicateRefunds.push(id);
    return "refunded" as const;
  }
}

function ledger() {
  const calls: string[] = [];
  const l: LedgerRepo = {
    recordSale: async (id) => {
      calls.push(`sale:${id}`);
      return "recorded";
    },
    recordMembership: async () => "recorded",
    syncRefunds: async (pi) => {
      calls.push(`refunds:${pi}`);
    },
    recordDispute: async () => "recorded",
  };
  return { l, calls };
}

const ev = (type: string, object: Record<string, unknown>, id = "evt") => ({ id, type, created: 1_790_000_000, livemode: false, data: { object } }) as unknown as Stripe.Event;
const session = (id: string, pi: string) => ({
  id,
  mode: "payment",
  payment_status: "paid",
  payment_intent: pi,
  subscription: null,
  amount_total: 799,
  currency: "gbp",
  total_details: { amount_tax: 133 },
  metadata: { user_id: "u1", tenant_id: "t1", workbook_id: "w1" },
});
const charge = (pi: string, refunded: number) => ({ id: "ch_1", payment_intent: pi, amount: 799, amount_refunded: refunded, refunded: refunded >= 799 });

describe("MO-11 a refund that arrives before the sale", () => {
  it("is found when the sale is recorded: access is not left open and the refund reaches the ledger", async () => {
    const repo = new Repo();
    repo.seed("p1", "cs_1");
    const { l, calls } = ledger();
    // charge.refunded first: no purchase carries the payment intent yet
    repo.refunds.set("pi_1", [{ id: "re_1", amountMinor: 799, currency: "gbp", status: "succeeded" }]);
    const early = await handleStripeEvent(ev("charge.refunded", charge("pi_1", 799)), repo, undefined, l);
    expect(early.action).toBe("purchase_not_found");
    // then the session completes
    const out = await handleStripeEvent(ev("checkout.session.completed", session("cs_1", "pi_1")), repo, undefined, l);
    expect(repo.revokes).toEqual(["p1"]);
    expect(out.action).toBe("revoked");
    // the sale is recorded, then the refunds are recorded against it
    expect(calls.slice(-2)).toEqual(["sale:p1", "refunds:pi_1"]);
    // the reader is told about the refund, not sent a purchase receipt
    expect(out.mail?.map((m) => m.template)).toEqual(["refund_confirmed"]);
  });

  it("a partial refund before the sale keeps access", async () => {
    const repo = new Repo();
    repo.seed("p1", "cs_1");
    repo.refunds.set("pi_1", [{ id: "re_1", amountMinor: 300, currency: "gbp", status: "succeeded" }]);
    const out = await handleStripeEvent(ev("checkout.session.completed", session("cs_1", "pi_1")), repo, undefined, ledger().l);
    expect(repo.revokes).toEqual([]);
    expect(out.action).toBe("granted");
  });

  it("no refund: the sale is granted as before", async () => {
    const repo = new Repo();
    repo.seed("p1", "cs_1");
    const out = await handleStripeEvent(ev("checkout.session.completed", session("cs_1", "pi_1")), repo, undefined, ledger().l);
    expect(out.action).toBe("granted");
    expect(out.mail?.map((m) => m.template)).toEqual(["purchase_lifetime"]);
  });
});

describe("MO-03 a second paid purchase of one title", () => {
  it("is refunded in full, staff are alerted, and no purchase email goes out", async () => {
    const repo = new Repo();
    repo.seed("p1", "cs_1");
    repo.seed("p2", "cs_2");
    await handleStripeEvent(ev("checkout.session.completed", session("cs_1", "pi_1")), repo, undefined, ledger().l);
    const out = await handleStripeEvent(ev("checkout.session.completed", session("cs_2", "pi_2")), repo, undefined, ledger().l);
    expect(out.action).toBe("purchase_duplicate_refunded");
    expect(repo.duplicateRefunds).toEqual(["p2"]);
    expect(out.alerts?.[0]).toMatchObject({ code: "duplicate_purchase_refunded" });
    expect(out.mail).toBeUndefined();
    // a replay of the same event asks again; the refund is keyed, so it is safe
    const again = await handleStripeEvent(ev("checkout.session.completed", session("cs_2", "pi_2"), "evt2"), repo, undefined, ledger().l);
    expect(again.action).toBe("purchase_duplicate_refunded");
  });

  it("the first purchase is not touched", async () => {
    const repo = new Repo();
    repo.seed("p1", "cs_1");
    const out = await handleStripeEvent(ev("checkout.session.completed", session("cs_1", "pi_1")), repo, undefined, ledger().l);
    expect(out.action).toBe("granted");
    expect(repo.duplicateRefunds).toEqual([]);
  });
});
