import { describe, expect, it, vi } from "vitest";
import type Stripe from "stripe";
import { handleStripeEvent, saleTenantMismatch, SALE_TENANT_ALERT_SOURCE, TENANT_SALE_REFUSED_ALERT_SOURCE, type PurchaseRef, type PurchaseRepo } from "@/lib/stripe-webhook";
import { tenantSiteRoute } from "@/lib/tenant-resolve";

/**
 * Tenant checkout (fix plan 2, batch 6): the routes a tenant host serves for
 * it, the webhook's sale-tenant check, and the two server actions.
 */
const A = "a8300000-0000-0000-0000-0000000000b1";
const B = "a8300000-0000-0000-0000-0000000000b2";

describe("tenant host routes for checkout", () => {
  it("serves /buy/<slug>, /join and /paid with a session when sign-in is on", () => {
    expect(tenantSiteRoute("/buy/wb-a", { signIn: true })).toEqual({ action: "rewrite", to: "/site/buy/wb-a", session: true });
    expect(tenantSiteRoute("/join", { signIn: true })).toEqual({ action: "rewrite", to: "/site/join", session: true });
    expect(tenantSiteRoute("/paid", { signIn: true })).toEqual({ action: "rewrite", to: "/site/paid", session: true });
  });

  it("serves none of them with sign-in off, and no bad slug or API checkout ever", () => {
    for (const p of ["/buy/wb-a", "/join", "/paid"]) expect(tenantSiteRoute(p, {})).toEqual({ action: "not_found" });
    for (const p of ["/buy", "/buy/Bad_Slug", "/buy/a/b", "/api/checkout", "/api/checkout/membership", "/site/buy/x"]) {
      expect(tenantSiteRoute(p, { signIn: true })).toEqual({ action: "not_found" });
    }
  });
});

function session(meta: Record<string, string>): Stripe.Checkout.Session {
  return { id: "cs_test_w", mode: "payment", payment_status: "paid", metadata: meta, payment_intent: "pi_1", amount_total: 899, currency: "gbp", total_details: { amount_tax: 0 } } as unknown as Stripe.Checkout.Session;
}
function event(s: Stripe.Checkout.Session): Stripe.Event {
  return { id: "evt_1", type: "checkout.session.completed", livemode: false, created: 1, data: { object: s } } as unknown as Stripe.Event;
}
function repo(ref: PurchaseRef, open = true) {
  const granted: string[] = [];
  const refused: unknown[] = [];
  const r: PurchaseRepo = {
    tenantSaleOpen: async () => open,
    refuseTenantSale: async (id, s) => {
      refused.push({ id, ...s });
    },
    findBySessionId: async () => ref,
    findByPaymentIntentId: async () => ref,
    grant: async (id) => {
      granted.push(id);
    },
    revoke: async () => {},
    markFailed: async () => {},
  };
  return { r, granted, refused };
}

describe("webhook: the sale tenant is checked, not trusted", () => {
  it("matches: both absent, or the same site", () => {
    expect(saleTenantMismatch({ metadata: {} }, { saleTenantId: null })).toBe(false);
    expect(saleTenantMismatch({ metadata: {} }, {})).toBe(false);
    expect(saleTenantMismatch({ metadata: { sale_tenant_id: A } }, { saleTenantId: A.toUpperCase() })).toBe(false);
  });

  it("differs: another site, one side only, or a repo that did not read the column", () => {
    expect(saleTenantMismatch({ metadata: { sale_tenant_id: A } }, { saleTenantId: B })).toBe(true);
    expect(saleTenantMismatch({ metadata: { sale_tenant_id: A } }, { saleTenantId: null })).toBe(true);
    expect(saleTenantMismatch({ metadata: {} }, { saleTenantId: A })).toBe(true);
    expect(saleTenantMismatch({ metadata: { sale_tenant_id: A } }, {})).toBe(true);
  });

  it("grants a tenant sale whose row names the same site", async () => {
    const { r, granted } = repo({ id: "p1", status: "pending", saleTenantId: A });
    const out = await handleStripeEvent(event(session({ sale_tenant_id: A })), r);
    expect(out.action).toBe("granted");
    expect(granted).toEqual(["p1"]);
  });

  it("does not grant, and alerts staff, when the site differs", async () => {
    const { r, granted } = repo({ id: "p1", status: "pending", saleTenantId: B });
    const out = await handleStripeEvent(event(session({ sale_tenant_id: A })), r);
    expect(out.action).toBe("sale_tenant_mismatch");
    expect(granted).toEqual([]);
    expect(out.alerts?.[0]).toMatchObject({ source: SALE_TENANT_ALERT_SOURCE, code: "sale_tenant_mismatch" });
  });

  it("refunds and never grants a tenant sale whose site closed before it was paid (RX2-5)", async () => {
    const { r, granted, refused } = repo({ id: "p1", status: "pending", saleTenantId: A }, false);
    const out = await handleStripeEvent(event(session({ sale_tenant_id: A })), r);
    expect(out.action).toBe("tenant_sale_refused");
    expect(granted).toEqual([]);
    expect(refused).toEqual([{ id: "p1", mode: "payment", paymentIntentId: "pi_1", subscriptionId: null }]);
    expect(out.alerts?.[0]).toMatchObject({ source: TENANT_SALE_REFUSED_ALERT_SOURCE, code: "tenant_sale_refunded" });
  });

  it("does not grant a tenant sale when the site cannot be checked (RX2-5)", async () => {
    const { r, granted } = repo({ id: "p1", status: "pending", saleTenantId: A });
    delete r.tenantSaleOpen;
    delete r.refuseTenantSale;
    const out = await handleStripeEvent(event(session({ sale_tenant_id: A })), r);
    expect(out.action).toBe("tenant_sale_refused");
    expect(granted).toEqual([]);
    expect(out.alerts?.[0]).toMatchObject({ code: "tenant_sale_not_granted" });
  });

  it("an Akana site sale never asks about a tenant", async () => {
    const { r, granted, refused } = repo({ id: "p3", status: "pending", saleTenantId: null }, false);
    expect((await handleStripeEvent(event(session({})), r)).action).toBe("granted");
    expect(granted).toEqual(["p3"]);
    expect(refused).toEqual([]);
  });

  it("leaves an Akana site sale as it was", async () => {
    const { r, granted } = repo({ id: "p2", status: "pending", saleTenantId: null });
    expect((await handleStripeEvent(event(session({})), r)).action).toBe("granted");
    expect(granted).toEqual(["p2"]);
  });
});

const flow = vi.hoisted(() => ({ workbook: vi.fn(), membership: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw Object.assign(new Error("NEXT_REDIRECT"), { to });
  },
}));
vi.mock("@/lib/tenant-checkout-server", () => ({ tenantCheckoutDeps: () => ({}) }));
vi.mock("@/lib/tenant-checkout-flow", () => ({ startTenantWorkbookCheckout: flow.workbook, startTenantMembershipCheckout: flow.membership }));

async function redirectOf(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (e) {
    return (e as { to: string }).to;
  }
  throw new Error("no redirect");
}
function fd(o: Record<string, string>) {
  const f = new FormData();
  for (const [k, v] of Object.entries(o)) f.set(k, v);
  return f;
}

describe("the server actions", () => {
  it("buy: goes to Stripe on success, back to the page with the reason on refusal, to sign-in when signed out", async () => {
    const { buyOnTenantSite } = await import("@/app/site/buy/[slug]/action");
    flow.workbook.mockResolvedValueOnce({ ok: true, url: "https://checkout.stripe.com/x" });
    expect(await redirectOf(buyOnTenantSite(fd({ workbook: "wb-a", sale_tenant_id: B })))).toBe("https://checkout.stripe.com/x");
    expect(flow.workbook.mock.calls[0]?.[0]).toEqual({ slug: "wb-a", terms: null, consent: null });
    for (const reason of ["closed", "two_step", "demo", "faith", "read_only", "consent"]) {
      flow.workbook.mockResolvedValueOnce({ ok: false, reason });
      expect(await redirectOf(buyOnTenantSite(fd({ workbook: "wb-a" })))).toBe(`/buy/wb-a?error=${reason}`);
    }
    flow.workbook.mockResolvedValueOnce({ ok: false, reason: "signed_out" });
    expect(await redirectOf(buyOnTenantSite(fd({ workbook: "wb-a" })))).toBe("/sign-in?next=%2Fbuy%2Fwb-a");
    expect(await redirectOf(buyOnTenantSite(fd({ workbook: "../x" })))).toBe("/");
  });

  it("join: refuses a shared plan before anything runs", async () => {
    const { joinOnTenantSite } = await import("@/app/site/join/action");
    flow.membership.mockClear();
    expect(await redirectOf(joinOnTenantSite(fd({ plan: "two_yearly" })))).toBe("/join?error=failed");
    expect(flow.membership).not.toHaveBeenCalled();
    flow.membership.mockResolvedValueOnce({ ok: false, reason: "member" });
    expect(await redirectOf(joinOnTenantSite(fd({ plan: "yearly", from: "wb-a" })))).toBe("/join?plan=yearly&w=wb-a&error=member");
  });
});
