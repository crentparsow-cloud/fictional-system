import type Stripe from "stripe";
import { describe, expect, it } from "vitest";
import { runDeletionJob, type DeletionJobDeps } from "@/lib/account-complete";
import {
  checkoutSessionCustomer,
  holdBilling,
  isDeletionHold,
  refundInvoiceRemainder,
  subscriptionsToHold,
  type StripeInvoiceRefundApi,
} from "@/lib/deletion-billing";
import { cancelAtPeriodEndRequested, cancelRequestedInCoolingOff } from "@/lib/stripe-webhook";

/** PO-04 and PO-05 (second review): billing stops at the request; one-off checkout customers are redacted. */

describe("subscriptionsToHold", () => {
  it("holds live memberships not already set to end", () => {
    expect(
      subscriptionsToHold([
        { stripe_subscription_id: "sub_a", status: "active", cancel_at_period_end: false },
        { stripe_subscription_id: "sub_b", status: "trialing", cancel_at_period_end: null },
        { stripe_subscription_id: "sub_c", status: "past_due", cancel_at_period_end: false },
        { stripe_subscription_id: "sub_d", status: "canceled", cancel_at_period_end: false },
        { stripe_subscription_id: "sub_e", status: "active", cancel_at_period_end: true },
      ]),
    ).toEqual(["sub_a", "sub_b", "sub_c"]);
  });
});

describe("holdBilling", () => {
  it("counts a Stripe refusal and goes on", async () => {
    const recorded: string[] = [];
    const out = await holdBilling(
      [
        { stripe_subscription_id: "sub_bad", status: "active", cancel_at_period_end: false },
        { stripe_subscription_id: "sub_ok", status: "active", cancel_at_period_end: false },
      ],
      { id: "req", requestedAt: "2026-12-07T10:00:00Z" },
      {
        stripe: {
          update: (async (id: string) => {
            if (id === "sub_bad") throw Object.assign(new Error("x"), { code: "resource_missing" });
            return { id } as Stripe.Response<Stripe.Subscription>;
          }) as unknown as Stripe["subscriptions"]["update"],
        },
        record: async (id) => {
          recorded.push(id);
        },
      },
    );
    expect(out).toEqual({ held: 1, failed: 1 });
    expect(recorded).toEqual(["sub_ok"]);
  });
});

describe("the webhook leaves a deletion hold alone", () => {
  const sub = {
    status: "active",
    cancel_at_period_end: true,
    cancel_at: null,
    start_date: Math.floor(Date.now() / 1000) - 86_400,
    trial_end: null,
    canceled_at: Math.floor(Date.now() / 1000),
    metadata: { akana_deletion_hold: "req" },
  } as unknown as Stripe.Subscription;
  it("is not a cooling-off cancel and sends no end-of-period email", () => {
    expect(isDeletionHold(sub)).toBe(true);
    expect(cancelRequestedInCoolingOff(sub, { created: Math.floor(Date.now() / 1000) })).toBe(false);
    expect(cancelAtPeriodEndRequested(sub)).toBe(false);
  });
  it("still treats the reader's own cancel as before", () => {
    const own = { ...sub, metadata: {} } as Stripe.Subscription;
    expect(cancelAtPeriodEndRequested(own)).toBe(true);
    expect(cancelRequestedInCoolingOff(own, { created: Math.floor(Date.now() / 1000) })).toBe(true);
  });
});

function refundApi(opts: { amountPaid: number; earlier: { amount: number; status: string }[] }) {
  const created: { params: Record<string, unknown>; key?: string }[] = [];
  const api: StripeInvoiceRefundApi = {
    invoices: { retrieve: (async () => ({ id: "in_1", status: "paid", amount_paid: opts.amountPaid })) as unknown as Stripe["invoices"]["retrieve"] },
    invoicePayments: {
      list: (async () => ({ data: [{ payment: { payment_intent: "pi_1" } }] })) as unknown as Stripe["invoicePayments"]["list"],
    },
    refunds: {
      list: (async () => ({ data: opts.earlier })) as unknown as Stripe["refunds"]["list"],
      create: (async (params: Record<string, unknown>, o?: { idempotencyKey?: string }) => {
        created.push({ params, key: o?.idempotencyKey });
        return { id: "re_1", status: "succeeded" };
      }) as unknown as Stripe["refunds"]["create"],
    },
  };
  return { api, created };
}

describe("refundInvoiceRemainder", () => {
  it("refunds what the earlier cooling-off refund left", async () => {
    const { api, created } = refundApi({ amountPaid: 999, earlier: [{ amount: 300, status: "succeeded" }, { amount: 50, status: "failed" }] });
    expect(await refundInvoiceRemainder(api, "in_1")).toEqual({ status: "refunded", amountMinor: 699 });
    expect(created[0]!.params).toMatchObject({ payment_intent: "pi_1", amount: 699 });
    expect(created[0]!.key).toBe("akana-deletion-refund-in_1");
  });
  it("refunds nothing twice", async () => {
    const { api, created } = refundApi({ amountPaid: 999, earlier: [{ amount: 999, status: "succeeded" }] });
    expect(await refundInvoiceRemainder(api, "in_1")).toEqual({ status: "already_refunded" });
    expect(created).toHaveLength(0);
  });
});

describe("checkoutSessionCustomer", () => {
  it("reads the customer a session made, and none for a guest", async () => {
    const api = (customer: unknown) => ({
      checkout: { sessions: { retrieve: (async () => ({ customer })) as unknown as Stripe["checkout"]["sessions"]["retrieve"] } },
    });
    expect(await checkoutSessionCustomer(api("cus_1"), "cs_1")).toBe("cus_1");
    expect(await checkoutSessionCustomer(api({ id: "cus_2" }), "cs_1")).toBe("cus_2");
    expect(await checkoutSessionCustomer(api(null), "cs_1")).toBeNull();
  });
});

describe("runDeletionJob with PO-04 and PO-05", () => {
  it("refunds invoices paid after the request and redacts one-off checkout customers", async () => {
    const redacted: string[] = [];
    const refunded: string[] = [];
    const deps: DeletionJobDeps = {
      dueSubscriptions: async () => [],
      cancelSubscription: async () => "cancelled",
      markSubscriptionCancelled: async () => undefined,
      completeDueDeletions: async () => [],
      deleteAuthUser: async () => "removed",
      markAuthRemoved: async () => true,
      dueCustomers: async () => ["cus_member"],
      redactCustomer: async (id) => {
        redacted.push(id);
      },
      dueRefundInvoices: async () => ["in_after"],
      refundInvoice: async (id) => {
        refunded.push(id);
        return { status: "refunded" };
      },
      dueCheckoutSessions: async () => ["cs_guest", "cs_made", "cs_member"],
      sessionCustomer: async (id) => (id === "cs_made" ? "cus_oneoff" : id === "cs_member" ? "cus_member" : null),
    };
    const r = await runDeletionJob(deps);
    expect(refunded).toEqual(["in_after"]);
    expect(r.refunds_issued).toBe(1);
    expect(redacted.sort()).toEqual(["cus_member", "cus_oneoff"]);
    expect(r.customers_redacted).toBe(2);
  });
});
