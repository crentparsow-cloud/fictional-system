import { describe, expect, it } from "vitest";
import type Stripe from "stripe";
import { CHECKOUT_CONSENTS, PAYMENT_ACK } from "@/lib/checkout-consent";
import { FAITH_SHELF_ID } from "@/lib/consent";
import { READER_TERMS_VERSION } from "@/lib/terms";
import { startTenantMembershipCheckout, startTenantWorkbookCheckout, tenantMembershipQuote, type TenantCheckoutDeps } from "./tenant-checkout-flow";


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
 * The tenant checkout order (fix plan 2, batch 6) with every effect faked.
 * Each refusal the action must make has its own case, and none of them
 * reaches Stripe or writes anything.
 */
const A = "a8300000-0000-0000-0000-0000000000b1";
const MARKET = "00000000-0000-0000-0000-00000000000a";
const USER = "a8300000-0000-0000-0000-000000000001";
const WB = "a8300000-0000-0000-0000-0000000000d1";

type Calls = { created: unknown[]; keys: string[]; expired: string[]; purchases: unknown[]; consents: unknown[]; links: unknown[]; settled: unknown[]; acks: unknown[] };

function fake(over: Partial<TenantCheckoutDeps> = {}): { deps: TenantCheckoutDeps; calls: Calls } {
  const calls: Calls = { created: [], keys: [], expired: [], purchases: [], consents: [], links: [], settled: [], acks: [] };
  const deps: TenantCheckoutDeps = {
    request: async () => ({ tenantId: A, host: "books.example.com", signIn: true }),
    checkoutOpen: async () => true,
    scopedUser: async () => ({ userId: USER, email: "reader@example.com", claims: { sub: USER, role: "tenant_reader", akana_tenant: A }, scope: "tenant", tenantId: A, twoStep: false }),
    siteName: async () => "Example Books",
    gates: async () => ({ adultConfirmed: true, termsAccepted: true, readOnly: false }),
    listing: async (_t, slug) => (slug === "wb-a" ? { workbookId: WB, code: "AK-TC831", slug: "wb-a", isDemo: false, pricePointId: "p2" } : null),
    workbookFacts: async () => ({ tenantId: MARKET, status: "live", isDemo: false, genreId: "productivity", shelfId: "mind-and-mood" }),
    holdings: async () => ({ listed: true, opens: false, owns: false }),
    workbookPrice: async () => ({ pointId: "p2", currency: "GBP", amountMinor: 899, formatted: "£8.99" }),
    recordConsent: async (i) => {
      calls.consents.push(i);
      return 41;
    },
    linkConsent: async (i) => {
      calls.links.push(i);
      return true;
    },
    createSession: async (params, key) => {
      calls.created.push(params);
      calls.keys.push(key);
      return { id: "cs_test_1", url: "https://checkout.stripe.com/c/pay/cs_test_1" };
    },
    expireSession: async (id) => {
      calls.expired.push(id);
    },
    settleOpenSessions: async (i) => {
      calls.settled.push(i);
      return "clear";
    },
    insertPurchase: async (row) => {
      calls.purchases.push(row);
      return true;
    },
    membershipPriceId: () => "price_month",
    subscriptions: async () => [],
    holdsSharedSeat: async () => false,
    trialConfig: async () => ({ monthly: 14, yearly: 21 }),
    membershipPrice: async () => ({ currency: "GBP", renewal: "£7.99", renewalMinor: 799 }),
    recordPaymentAck: async (i) => {
      calls.acks.push(i);
      return true;
    },
    now: () => new Date("2026-12-07T10:00:00Z"),
    marketplaceTenantId: MARKET,
    ...over,
  };
  return { deps, calls };
}

const buy = { slug: "wb-a", terms: READER_TERMS_VERSION, consent: CHECKOUT_CONSENTS.workbook.version };
const ACK = { version: PAYMENT_ACK.version, text: "I understand I will pay £7.99 every month until I cancel." };
const join = { plan: "monthly" as const, terms: READER_TERMS_VERSION, consent: CHECKOUT_CONSENTS.membership.version, payment: ACK as { version: string; text: string } | null };

function nothingHappened(calls: Calls) {
  expect(calls.acks).toEqual([]);
  expect(calls.created).toHaveLength(0);
  expect(calls.purchases).toHaveLength(0);
  expect(calls.consents).toHaveLength(0);
}

describe("tenant workbook checkout: the good path", () => {
  it("creates Akana's session with the database price, the site named, the URLs on the tenant host and an idempotency key", async () => {
    const { deps, calls } = fake();
    const r = await startTenantWorkbookCheckout(buy, deps);
    expect(r).toEqual({ ok: true, url: "https://checkout.stripe.com/c/pay/cs_test_1" });
    const p = calls.created[0] as Params;
    expect(p.mode).toBe("payment");
    expect(p.line_items[0]!.price_data.unit_amount).toBe(899);
    expect(p.line_items[0]!.price_data.currency).toBe("gbp");
    expect(p.line_items[0]!.price_data.product_data).toEqual({ name: "Akana workbook", description: "AK-TC831 on Example Books, powered by Akana" });
    expect(p.success_url).toBe("https://books.example.com/paid?session_id={CHECKOUT_SESSION_ID}&w=wb-a");
    expect(p.cancel_url).toBe("https://books.example.com/buy/wb-a?cancelled=1");
    expect(p.metadata).toMatchObject({ user_id: USER, tenant_id: MARKET, sale_tenant_id: A, workbook_id: WB, consent_id: "41", consent_version: CHECKOUT_CONSENTS.workbook.version });
    expect(p.custom_text.submit.message).toMatch(/14-day right to cancel/);
    expect(calls.keys[0]).toMatch(/^akana-checkout-workbook-[0-9a-f]{48}$/);
    expect(calls.consents[0]).toEqual({ userId: USER, tenantId: A, kind: "workbook", version: CHECKOUT_CONSENTS.workbook.version, workbookId: WB, plan: null });
    expect(calls.links[0]).toEqual({ userId: USER, tenantId: A, id: 41, sessionId: "cs_test_1" });
    expect(calls.purchases[0]).toEqual({
      userId: USER,
      entitlementTenantId: MARKET,
      saleTenantId: A,
      workbookId: WB,
      kind: "workbook",
      pricePointId: "p2",
      sessionId: "cs_test_1",
      currency: "GBP",
      amountMinor: 899,
    });
  });

  it("gives Stripe the AK code and the site's name, never the title or slug", async () => {
    // The flow is never given a title: CheckoutListing has none. The slug is only in the return addresses.
    const { deps, calls } = fake();
    await startTenantWorkbookCheckout(buy, deps);
    const p = calls.created[0] as Params;
    const shown = JSON.stringify([p.line_items, p.payment_intent_data, p.custom_text, p.metadata]);
    expect(shown).toContain("AK-TC831");
    expect(shown).toContain("Example Books");
    expect(shown).not.toContain("wb-a");
  });

  it("expires the session when the consent cannot be linked or the purchase cannot be written", async () => {
    for (const over of [{ linkConsent: async () => false }, { insertPurchase: async () => false }] as Partial<TenantCheckoutDeps>[]) {
      const { deps, calls } = fake(over);
      expect(await startTenantWorkbookCheckout(buy, deps)).toEqual({ ok: false, reason: "failed" });
      expect(calls.expired).toEqual(["cs_test_1"]);
    }
  });

  it("refuses when Stripe refuses, and writes no purchase", async () => {
    const { deps, calls } = fake({
      createSession: async () => {
        throw new Error("stripe");
      },
    });
    expect(await startTenantWorkbookCheckout(buy, deps)).toEqual({ ok: false, reason: "failed" });
    expect(calls.purchases).toHaveLength(0);
  });
});

describe("tenant workbook checkout: every refusal", () => {
  const cases: [string, Partial<TenantCheckoutDeps>, { slug?: string; terms?: string | null; consent?: string | null } | null, string][] = [
    ["not a white-label host", { request: async () => null }, null, "closed"],
    ["sign-in switched off", { request: async () => ({ tenantId: A, host: "books.example.com", signIn: false }) }, null, "closed"],
    ["checkout switched off", { checkoutOpen: async () => false }, null, "closed"],
    ["a host that cannot make an address", { request: async () => ({ tenantId: A, host: "bad host/", signIn: true }) }, null, "closed"],
    ["signed out", { scopedUser: async () => null }, null, "signed_out"],
    ["an Akana site session (account scope)", { scopedUser: async () => ({ userId: USER, email: null, claims: { sub: USER, role: "authenticated" }, scope: "account", tenantId: A, twoStep: false }) }, null, "signed_out"],
    ["a two-step account", { scopedUser: async () => ({ userId: USER, email: null, claims: { sub: USER, role: "tenant_reader", akana_tenant: A }, scope: "tenant", tenantId: A, twoStep: true }) }, null, "two_step"],
    ["gates unreadable", { gates: async () => null }, null, "unavailable"],
    ["a deletion pending", { gates: async () => ({ adultConfirmed: true, termsAccepted: true, readOnly: true }) }, null, "read_only"],
    ["18 or over not confirmed", { gates: async () => ({ adultConfirmed: false, termsAccepted: true, readOnly: false }) }, null, "gates"],
    ["terms not accepted", { gates: async () => ({ adultConfirmed: true, termsAccepted: false, readOnly: false }) }, null, "gates"],
    ["no terms version sent", {}, { terms: null }, "terms"],
    ["an old terms version", {}, { terms: "reader-2020-01" }, "terms"],
    ["the consent box not ticked", {}, { consent: null }, "consent"],
    ["an old consent wording", {}, { consent: "immediate-access-2020-01" }, "consent"],
    ["a title this site does not list", {}, { slug: "not-here" }, "not_listed"],
    ["a demo title (listing)", { listing: async () => ({ workbookId: WB, code: "AK-X", slug: "wb-a", isDemo: true, pricePointId: "p2" }) }, null, "demo"],
    ["a demo title (workbook)", { workbookFacts: async () => ({ tenantId: MARKET, status: "live", isDemo: true, genreId: null, shelfId: null }) }, null, "demo"],
    ["a faith shelf title", { workbookFacts: async () => ({ tenantId: MARKET, status: "live", isDemo: false, genreId: null, shelfId: FAITH_SHELF_ID }) }, null, "faith"],
    ["a faith genre title", { workbookFacts: async () => ({ tenantId: MARKET, status: "live", isDemo: false, genreId: "faith", shelfId: null }) }, null, "faith"],
    ["a title not live", { workbookFacts: async () => ({ tenantId: MARKET, status: "review", isDemo: false, genreId: null, shelfId: null }) }, null, "not_listed"],
    ["no price point", { listing: async () => ({ workbookId: WB, code: "AK-X", slug: "wb-a", isDemo: false, pricePointId: null }) }, null, "no_price"],
    ["no price in the database", { workbookPrice: async () => null }, null, "no_price"],
    ["already owned", { holdings: async () => ({ listed: true, opens: true, owns: true }) }, null, "owned"],
    ["holdings unreadable", { holdings: async () => null }, null, "unavailable"],
    ["the hour's checkouts used up", { recordConsent: async () => "busy" }, null, "busy"],
    ["the consent not recorded", { recordConsent: async () => null }, null, "failed"],
  ];
  for (const [name, over, input, reason] of cases) {
    it(`refuses: ${name}`, async () => {
      const { deps, calls } = fake(over);
      expect(await startTenantWorkbookCheckout({ ...buy, ...(input ?? {}) } as typeof buy, deps)).toEqual({ ok: false, reason });
      expect(calls.created).toHaveLength(0);
      expect(calls.purchases).toHaveLength(0);
      if (!["busy", "failed"].includes(reason)) nothingHappened(calls);
    });
  }

  it("lets a team seat holder buy a title to keep (opens, but does not own)", async () => {
    const { deps } = fake({ holdings: async () => ({ listed: true, opens: true, owns: false }) });
    expect((await startTenantWorkbookCheckout(buy, deps)).ok).toBe(true);
  });
});

describe("tenant membership checkout", () => {
  it("sells an Akana membership: marketplace entitlement, the site recorded, the trial for a first-time member", async () => {
    const { deps, calls } = fake();
    const r = await startTenantMembershipCheckout({ ...join, from: "wb-a" }, deps);
    expect(r.ok).toBe(true);
    const p = calls.created[0] as Params;
    expect(p.mode).toBe("subscription");
    expect(p.metadata).toMatchObject({ user_id: USER, tenant_id: MARKET, sale_tenant_id: A, plan: "member_month" });
    expect(p.subscription_data.metadata).toMatchObject({ tenant_id: MARKET, sale_tenant_id: A });
    expect(p.subscription_data.description).toBe("Akana membership on Example Books, powered by Akana");
    expect(p.subscription_data.trial_period_days).toBe(14);
    expect(p.success_url).toBe("https://books.example.com/paid?session_id={CHECKOUT_SESSION_ID}&m=1&w=wb-a");
    expect(p.cancel_url).toBe("https://books.example.com/join?cancelled=1&w=wb-a");
    expect(calls.keys[0]).toMatch(/^akana-checkout-membership-/);
    expect(calls.purchases[0]).toMatchObject({ entitlementTenantId: MARKET, saleTenantId: A, kind: "membership", workbookId: null, pricePointId: "member_month" });
  });

  it("gives no trial to a returning member", async () => {
    const { deps, calls } = fake({ subscriptions: async () => [{ status: "canceled", plan: "member_month", current_period_end: null, cancel_at_period_end: false, ended_at: "2026-01-01", stripe_customer_id: "cus_1" } as never] });
    await startTenantMembershipCheckout(join, deps);
    expect((calls.created[0] as Params).subscription_data.trial_period_days).toBeUndefined();
  });

  it("drops a return workbook this site does not list", async () => {
    const { deps, calls } = fake();
    await startTenantMembershipCheckout({ ...join, from: "elsewhere" }, deps);
    expect((calls.created[0] as Params).success_url).toBe("https://books.example.com/paid?session_id={CHECKOUT_SESSION_ID}&m=1");
  });

  it("records the payment acknowledgement against the consent before Stripe (DMCC Act 2024 subscription regime)", async () => {
    const { deps, calls } = fake();
    await startTenantMembershipCheckout(join, deps);
    expect(calls.acks).toEqual([{ userId: USER, consentId: 41, plan: "member_month", amountMinor: 799, currency: "GBP", interval: "month", text: ACK.text }]);
    expect(calls.created).toHaveLength(1);
  });

  it("refuses when the acknowledgement does not save, before Stripe", async () => {
    const { deps, calls } = fake({ recordPaymentAck: async () => false });
    expect(await startTenantMembershipCheckout(join, deps)).toEqual({ ok: false, reason: "failed" });
    expect(calls.created).toHaveLength(0);
  });

  it("shows the key information and the box words for this reader's price and trial", async () => {
    const { deps } = fake();
    const q = await tenantMembershipQuote("yearly", USER, [], deps);
    expect(q?.payment).toEqual({ version: PAYMENT_ACK.version, text: "I understand I will pay £7.99 every year until I cancel." });
    expect(q?.trialDays).toBe(21);
    const labels = q?.keyInformation.map((r) => r.label);
    expect(labels).toEqual(["Plan", "Price", "First payment", "How long", "Price changes", "To cancel", "Reminders", "Cooling-off"]);
    expect(q?.keyInformation.find((r) => r.label === "First payment")?.value).toContain("28 December 2026");
    expect(await tenantMembershipQuote("monthly", USER, [], fake({ membershipPrice: async () => ({ currency: "GBP", renewal: null, renewalMinor: null }) }).deps)).toBeNull();
  });

  const cases: [string, Partial<TenantCheckoutDeps>, { terms?: string | null; consent?: string | null; payment?: { version: string; text: string } | null } | null, string][] = [
    ["the payment box not ticked", {}, { payment: null }, "payment_ack"],
    ["the payment box ticked for another price", {}, { payment: { version: PAYMENT_ACK.version, text: "I understand I will pay £1.00 every month until I cancel." } }, "payment_ack_changed"],
    ["the payment box for an old wording", {}, { payment: { version: "pay-old", text: ACK.text } }, "payment_ack_changed"],
    ["no price to state in the box", { membershipPrice: async () => ({ currency: "GBP", renewal: null, renewalMinor: null }) }, null, "no_price"],
    ["checkout switched off", { checkoutOpen: async () => false }, null, "closed"],
    ["signed out", { scopedUser: async () => null }, null, "signed_out"],
    ["a two-step account", { scopedUser: async () => ({ userId: USER, email: null, claims: { sub: USER, role: "tenant_reader", akana_tenant: A }, scope: "tenant", tenantId: A, twoStep: true }) }, null, "two_step"],
    ["a deletion pending", { gates: async () => ({ adultConfirmed: true, termsAccepted: true, readOnly: true }) }, null, "read_only"],
    ["the workbook consent sent for a membership", {}, { consent: CHECKOUT_CONSENTS.workbook.version }, "consent"],
    ["the plan not open", { membershipPriceId: () => null }, null, "closed"],
    ["already a member", { subscriptions: async () => [{ status: "active", plan: "member_month", current_period_end: null, cancel_at_period_end: false, ended_at: null, stripe_customer_id: "cus_1" } as never] }, null, "member"],
    ["a shared place held", { holdsSharedSeat: async () => true }, null, "member"],
    ["subscriptions unreadable", { subscriptions: async () => null }, null, "unavailable"],
  ];
  for (const [name, over, input, reason] of cases) {
    it(`refuses: ${name}`, async () => {
      const { deps, calls } = fake(over);
      expect(await startTenantMembershipCheckout({ ...join, ...(input ?? {}) } as typeof join, deps)).toEqual({ ok: false, reason });
      nothingHappened(calls);
    });
  }
});

describe("tenant checkout sessions (RX2-5)", () => {
  it("expires the reader's earlier open sessions for the title before a new one, as the Akana site does", async () => {
    const { deps, calls } = fake();
    await startTenantWorkbookCheckout(buy, deps);
    expect(calls.settled).toEqual([{ userId: USER, entitlementTenantId: MARKET, saleTenantId: A, workbookId: WB }]);
    expect(calls.created).toHaveLength(1);
  });

  it("refuses when an earlier session was already paid, before anything is recorded", async () => {
    const { deps, calls } = fake({ settleOpenSessions: async () => "paid" });
    expect(await startTenantWorkbookCheckout(buy, deps)).toEqual({ ok: false, reason: "owned" });
    nothingHappened(calls);
  });

  it("gives every tenant session a short life: 30 minutes, rounded up to the minute", async () => {
    const { deps, calls } = fake();
    await startTenantWorkbookCheckout(buy, deps);
    await startTenantMembershipCheckout(join, deps);
    const at = Date.parse("2026-12-07T10:00:00Z") / 1000;
    for (const p of calls.created as { expires_at?: number }[]) {
      expect(p.expires_at).toBeGreaterThanOrEqual(at + 30 * 60);
      expect(p.expires_at).toBeLessThanOrEqual(at + 31 * 60);
    }
    expect(calls.created).toHaveLength(2);
  });
});
