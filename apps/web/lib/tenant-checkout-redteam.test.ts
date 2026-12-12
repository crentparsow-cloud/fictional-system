import { describe, expect, it } from "vitest";
import type Stripe from "stripe";
import { CHECKOUT_CONSENTS } from "@/lib/checkout-consent";
import { scopeDecision, type JwtClaims } from "@/lib/session-scope";
import { READER_TERMS_VERSION } from "@/lib/terms";
import { parseTenantBuyForm } from "./tenant-checkout";
import { startTenantWorkbookCheckout, type CheckoutReader, type TenantCheckoutDeps } from "./tenant-checkout-flow";


/** The Stripe parameters as sent, with the nested parts the tests read. */
type Params = Stripe.Checkout.SessionCreateParams & {
  line_items: { price_data: { unit_amount: number; currency: string; product_data: unknown } }[];
  metadata: Record<string, string>;
  subscription_data: { metadata: Record<string, string>; description?: string; trial_period_days?: number };
  custom_text: { submit: { message: string } };
  success_url: string;
  cancel_url: string;
};
/**
 * Red team, tenant checkout (fix plan 2, batch 6). A reader signed in on
 * tenant A tries to buy on tenant B's host, and tries to name another
 * tenant in the request. The scope check here is the real one
 * (lib/session-scope.ts scopeDecision, which getScopedUser applies to the
 * verified token); only Supabase and Stripe are faked. The database side of
 * the same attack is in supabase/tests/0083_tenant_checkout.sql.
 */
const A = "a8300000-0000-0000-0000-0000000000b1";
const B = "a8300000-0000-0000-0000-0000000000b2";
const MARKET = "00000000-0000-0000-0000-00000000000a";
const USER = "a8300000-0000-0000-0000-000000000001";

/** getScopedUser's rule: the host's tenant against the verified claims. */
function scoped(hostTenant: string, claims: JwtClaims): CheckoutReader | null {
  const d = scopeDecision({ kind: "white_label", tenantId: hostTenant }, claims);
  return d.ok ? { userId: USER, email: null, claims, scope: d.scope, tenantId: hostTenant, twoStep: false } : null;
}

function world(hostTenant: string, host: string, claims: JwtClaims) {
  const created: Params[] = [];
  const purchases: Record<string, unknown>[] = [];
  const consents: Record<string, unknown>[] = [];
  const deps: TenantCheckoutDeps = {
    request: async () => ({ tenantId: hostTenant, host, signIn: true }),
    checkoutOpen: async () => true,
    scopedUser: async () => scoped(hostTenant, claims),
    siteName: async (t) => (t === A ? "Site A" : "Site B"),
    gates: async () => ({ adultConfirmed: true, termsAccepted: true, readOnly: false }),
    listing: async (t, slug) => ({ workbookId: `wb-of-${t}`, code: "AK-1", slug, isDemo: false, pricePointId: "p2" }),
    workbookFacts: async () => ({ tenantId: MARKET, status: "live", isDemo: false, genreId: null, shelfId: null }),
    holdings: async () => ({ listed: true, opens: false, owns: false }),
    workbookPrice: async () => ({ pointId: "p2", currency: "GBP", amountMinor: 899, formatted: "£8.99" }),
    recordConsent: async (i) => {
      consents.push(i);
      return 7;
    },
    linkConsent: async () => true,
    createSession: async (p) => {
      created.push(p as Params);
      return { id: "cs_test_rt", url: "https://checkout.stripe.com/x" };
    },
    expireSession: async () => {},
    settleOpenSessions: async () => "clear",
    insertPurchase: async (row) => {
      purchases.push(row as unknown as Record<string, unknown>);
      return true;
    },
    membershipPriceId: () => null,
    subscriptions: async () => [],
    holdsSharedSeat: async () => false,
    trialConfig: async () => ({ monthly: 0, yearly: 0 }),
    membershipPrice: async () => null,
    recordPaymentAck: async () => false,
    now: () => new Date(),
    marketplaceTenantId: MARKET,
  };
  return { deps, created, purchases, consents };
}

const claimsA: JwtClaims = { sub: USER, role: "tenant_reader", akana_tenant: A, session_id: "a8300000-0000-0000-0000-00000000005e" };
const input = { slug: "wb-a", terms: READER_TERMS_VERSION, consent: CHECKOUT_CONSENTS.workbook.version };

describe("red team: a tenant A session on tenant B's host", () => {
  it("is refused as signed out, and nothing is recorded or sent to Stripe", async () => {
    const w = world(B, "books-b.example.com", claimsA);
    expect(await startTenantWorkbookCheckout(input, w.deps)).toEqual({ ok: false, reason: "signed_out" });
    expect(w.created).toHaveLength(0);
    expect(w.consents).toHaveLength(0);
    expect(w.purchases).toHaveLength(0);
  });

  it("is refused even if a scope check upstream let it through: the verified claims must name this tenant", async () => {
    const w = world(B, "books-b.example.com", claimsA);
    w.deps.scopedUser = async () => ({ userId: USER, email: null, claims: claimsA, scope: "tenant", tenantId: B, twoStep: false });
    expect(await startTenantWorkbookCheckout(input, w.deps)).toEqual({ ok: false, reason: "signed_out" });
    expect(w.created).toHaveLength(0);
  });

  it("an Akana site session (no tenant claim) is refused on a tenant host", async () => {
    const w = world(A, "books-a.example.com", { sub: USER, role: "authenticated" });
    expect(await startTenantWorkbookCheckout(input, w.deps)).toEqual({ ok: false, reason: "signed_out" });
  });
});

describe("red team: naming another tenant in the request", () => {
  it("cannot set the sale tenant, the entitlement tenant or the return host from the form", async () => {
    const fd = new FormData();
    for (const [k, v] of Object.entries({ workbook: "wb-a", terms: input.terms, consent: input.consent, tenant_id: B, sale_tenant_id: B, tenant: B, host: "evil.example", success_url: "https://evil.example" })) fd.set(k, v);
    const parsed = parseTenantBuyForm(fd);
    expect(parsed).not.toBeNull();
    const w = world(A, "books-a.example.com", claimsA);
    const r = await startTenantWorkbookCheckout(parsed!, w.deps);
    expect(r.ok).toBe(true);
    const p = w.created[0]!;
    expect(p.metadata.sale_tenant_id).toBe(A);
    expect(p.metadata.tenant_id).toBe(MARKET);
    expect(p.success_url.startsWith("https://books-a.example.com/")).toBe(true);
    expect(p.cancel_url.startsWith("https://books-a.example.com/")).toBe(true);
    expect(JSON.stringify(p)).not.toContain("evil.example");
    expect(JSON.stringify(p)).not.toContain(B);
    expect(w.consents[0]).toMatchObject({ tenantId: A, workbookId: `wb-of-${A}` });
    expect(w.purchases[0]).toMatchObject({ saleTenantId: A, entitlementTenantId: MARKET });
  });
});
