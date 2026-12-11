import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * PO-04 (second review, proof syr2/proof/P-PO04.test.ts). Asking to delete
 * the account stops billing at once: every live membership is set to end at
 * the period end in Stripe, with an idempotency key, and recorded so a
 * cancelled deletion undoes it. Supabase and Stripe are fakes; no network.
 */

const USER = "11111111-1111-4111-8111-111111111111";
const REQUEST = { id: "2a2a2a2a-0000-4000-8000-000000000001", requested_at: "2026-12-07T10:00:00.000Z" };

const seen = {
  rpc: [] as { fn: string; args: unknown }[],
  updates: [] as { id: string; params: Record<string, unknown>; opts: { idempotencyKey?: string } | undefined }[],
  redirects: [] as string[],
};
let mirror: { stripe_subscription_id: string; status: string; cancel_at_period_end: boolean }[] = [];
let stripeStatus = "active";
let stripeFails = false;
let holds: { stripe_subscription_id: string; requested_at: string }[] = [];

vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    seen.redirects.push(to);
    throw new Error(`NEXT_REDIRECT ${to}`);
  },
}));
vi.mock("@/lib/mfa/reader-gate-server", () => ({ requireReaderFactor: async () => undefined }));
vi.mock("@/lib/stripe", () => ({
  getStripe: () => ({
    subscriptions: {
      update: async (id: string, params: Record<string, unknown>, opts?: { idempotencyKey?: string }) => {
        if (stripeFails) throw Object.assign(new Error("Stripe is down"), { type: "StripeConnectionError" });
        seen.updates.push({ id, params, opts });
        return { id, status: stripeStatus };
      },
      retrieve: async (id: string) => ({ id, status: stripeStatus, metadata: { akana_deletion_hold: REQUEST.id } }),
    },
  }),
}));
const client = {
  auth: { getUser: async () => ({ data: { user: { id: USER, email: "r@example.test" } }, error: null }) },
  rpc: async (fn: string, args?: unknown) => {
    seen.rpc.push({ fn, args });
    if (fn === "request_account_deletion") return { data: REQUEST, error: null };
    if (fn === "deletion_billing_holds_to_release") return { data: holds, error: null };
    return { data: true, error: null };
  },
  from: (table: string) => {
    const q = {
      select: () => q,
      eq: () => q,
      then: (resolve: (v: unknown) => void) => resolve({ data: table === "subscriptions" ? mirror : [], error: null }),
    };
    return q;
  },
};
vi.mock("@/lib/supabase/server", () => ({ createUserClient: async () => client }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => client }));

import { cancelDeletion, requestDeletion } from "./actions";

const run = async (fn: () => Promise<void>) => {
  await fn().catch((e: unknown) => {
    if (!String(e).includes("NEXT_REDIRECT")) throw e;
  });
};

beforeEach(() => {
  seen.rpc = [];
  seen.updates = [];
  seen.redirects = [];
  stripeStatus = "active";
  stripeFails = false;
  holds = [];
  mirror = [
    { stripe_subscription_id: "sub_live1", status: "active", cancel_at_period_end: false },
    { stripe_subscription_id: "sub_ended", status: "canceled", cancel_at_period_end: false },
    { stripe_subscription_id: "sub_already", status: "active", cancel_at_period_end: true },
  ];
});

describe("PO-04 requestDeletion", () => {
  it("sets each live membership to end at the period end in Stripe and records it", async () => {
    const fd = new FormData();
    fd.set("confirm", "DELETE");
    await run(() => requestDeletion(fd));
    expect(seen.rpc.map((c) => c.fn)).toContain("request_account_deletion");
    expect(seen.updates).toHaveLength(1);
    const u = seen.updates[0]!;
    expect(u.id).toBe("sub_live1");
    expect(u.params).toMatchObject({ cancel_at_period_end: true, metadata: { akana_deletion_hold: REQUEST.id } });
    expect(u.opts?.idempotencyKey).toBe(`akana-deletion-hold-${REQUEST.id}-${Date.parse(REQUEST.requested_at)}-sub_live1`);
    expect(seen.rpc).toContainEqual({ fn: "deletion_billing_hold_record", args: { p_user: USER, p_subscription: "sub_live1" } });
    expect(seen.redirects.at(-1)).toBe("/you?notice=deletion-requested#your-data");
  });

  it("still schedules the deletion when Stripe refuses", async () => {
    const fd = new FormData();
    fd.set("confirm", "DELETE");
    stripeFails = true;
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    await run(() => requestDeletion(fd));
    spy.mockRestore();
    expect(seen.rpc.map((c) => c.fn)).not.toContain("deletion_billing_hold_record");
    expect(seen.redirects.at(-1)).toBe("/you?notice=deletion-requested#your-data");
  });
});

describe("PO-04 cancelDeletion", () => {
  it("puts back only the memberships the request held", async () => {
    holds = [{ stripe_subscription_id: "sub_live1", requested_at: REQUEST.requested_at }];
    await run(() => cancelDeletion());
    expect(seen.updates).toHaveLength(1);
    expect(seen.updates[0]!.params).toMatchObject({ cancel_at_period_end: false, metadata: { akana_deletion_hold: "" } });
    expect(seen.updates[0]!.opts?.idempotencyKey).toMatch(/^akana-deletion-release-/);
    expect(seen.rpc).toContainEqual({ fn: "deletion_billing_hold_release", args: { p_user: USER, p_subscription: "sub_live1" } });
    expect(seen.redirects.at(-1)).toBe("/you?notice=deletion-cancelled#your-data");
  });

  it("does not touch a membership that has ended since", async () => {
    holds = [{ stripe_subscription_id: "sub_live1", requested_at: REQUEST.requested_at }];
    stripeStatus = "canceled";
    await run(() => cancelDeletion());
    expect(seen.updates).toHaveLength(0);
    expect(seen.rpc.map((c) => c.fn)).toContain("deletion_billing_hold_release");
  });
});
