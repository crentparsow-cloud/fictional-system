import { describe, expect, it } from "vitest";
import type Stripe from "stripe";
import { handleOrgBillingEvent, isSignupPlan, type OrgBillingRepo, type OrgPackSale, type OrgSignup } from "@/lib/org-billing-events";
import type { OrgInvoiceArgs, OrgSubscriptionArgs } from "@/lib/org-billing";

const LICENCE = "a0300000-0000-0000-0000-0000000000e1";
const USER = "a0300000-0000-0000-0000-000000000010";

function sub(over: Record<string, unknown> = {}): Stripe.Subscription {
  return {
    id: "sub_T1",
    status: "active",
    customer: "cus_T1",
    collection_method: "send_invoice",
    days_until_due: 30,
    cancel_at_period_end: false,
    livemode: false,
    metadata: { akana_kind: "org_licence", licence_id: LICENCE, plan: "teams_seat_year" },
    items: { data: [{ id: "si_1", quantity: 4, price: { id: "price_x" }, current_period_start: 1780000000, current_period_end: 1811536000 }] },
    ...over,
  } as unknown as Stripe.Subscription;
}

function fakeRepo(opts: { fresh?: Stripe.Subscription | null; provision?: "closed"; pack?: "closed" } = {}) {
  const calls = { apply: [] as OrgSubscriptionArgs[], invoices: [] as OrgInvoiceArgs[], receipts: [] as string[], provisions: [] as OrgSignup[], seats: [] as string[], packs: [] as OrgPackSale[], refused: [] as string[], terms: [] as string[] };
  const repo: OrgBillingRepo = {
    retrieveSubscription: async () => (opts.fresh === undefined ? sub() : opts.fresh),
    apply: async (a) => {
      calls.apply.push(a);
      return "applied";
    },
    recordInvoice: async (a) => {
      calls.invoices.push(a);
      return "recorded";
    },
    recordReceipt: async (id) => {
      calls.receipts.push(id);
      return "recorded";
    },
    provision: async (s) => {
      calls.provisions.push(s);
      return opts.provision ?? { licenceId: LICENCE };
    },
    seatOrganiser: async (licence, user) => {
      calls.seats.push(`${licence}:${user}`);
      return "seat_1";
    },
    provisionPack: async (s) => {
      calls.packs.push(s);
      return opts.pack ?? { licenceId: LICENCE };
    },
    refuseSignup: async (id) => {
      calls.refused.push(`sub:${id}`);
      return "refunded";
    },
    refusePack: async (pi, session) => {
      calls.refused.push(`pack:${pi}:${session}`);
      return "refunded";
    },
    attachTerms: async (a) => {
      calls.terms.push(`${a.acceptanceId}:${a.userId}:${a.sessionId}:${a.licenceId}`);
      return true;
    },
  };
  return { repo, calls };
}

const event = (type: string, object: unknown, created = 1790000000) =>
  ({ id: "evt_1", type, created, livemode: false, data: { object } }) as unknown as Stripe.Event;

describe("handleOrgBillingEvent", () => {
  it("applies a subscription read fresh from Stripe", async () => {
    const { repo, calls } = fakeRepo();
    const out = await handleOrgBillingEvent(event("customer.subscription.updated", sub({ status: "past_due" })), repo);
    expect(out.action).toBe("subscription_applied");
    expect(calls.apply[0]!.p_status).toBe("active");
    expect(calls.apply[0]!.p_licence).toBe(LICENCE);
    // No tick box, no seat.
    expect(calls.seats).toEqual([]);
  });

  it("seats the organiser only when they ticked the box, after the mirror", async () => {
    const session = {
      id: "cs_2",
      mode: "subscription",
      payment_status: "paid",
      subscription: "sub_SS",
      metadata: { akana_kind: "org_signup", user_id: USER, plan: "group_member_month", org_kind: "community_group", org_name: "Club", quantity: "6", auto_seat: "yes" },
    };
    const { repo, calls } = fakeRepo({ fresh: sub({ id: "sub_SS", metadata: { akana_kind: "org_signup" } }) });
    const out = await handleOrgBillingEvent(event("checkout.session.completed", session), repo);
    expect(out.organiserSeated).toBe(true);
    expect(calls.apply).toHaveLength(1);
    expect(calls.seats).toEqual([`${LICENCE}:${USER}`]);
  });

  it("falls back to the event's copy, dated by the event, when Stripe cannot be read", async () => {
    const { repo, calls } = fakeRepo({ fresh: null });
    await handleOrgBillingEvent(event("customer.subscription.deleted", sub({ status: "canceled" })), repo);
    expect(calls.apply[0]!.p_status).toBe("canceled");
    expect(calls.apply[0]!.p_observed_at).toBe(new Date(1790000000 * 1000).toISOString());
  });

  it("records a paid invoice and makes its pool receipt; a failed one makes none", async () => {
    const inv = {
      id: "in_T1",
      status: "paid",
      currency: "gbp",
      amount_due: 6000,
      amount_paid: 6000,
      total_taxes: [{ amount: 1000 }],
      livemode: false,
      parent: { subscription_details: { subscription: "sub_T1", metadata: { akana_kind: "org_licence" } } },
    };
    const { repo, calls } = fakeRepo();
    const out = await handleOrgBillingEvent(event("invoice.paid", inv), repo);
    expect(out.action).toBe("invoice_recorded");
    expect(out.receipt).toBe("recorded");
    expect(calls.apply).toHaveLength(1);
    expect(calls.receipts).toEqual(["in_T1"]);

    const second = fakeRepo();
    const failed = await handleOrgBillingEvent(event("invoice.payment_failed", { ...inv, status: "open", amount_paid: 0 }), second.repo);
    expect(failed.action).toBe("invoice_recorded");
    expect(second.calls.invoices[0]!.p_payment_failed).toBe(true);
    expect(second.calls.receipts).toEqual([]);
  });

  it("provisions a self-serve sign-up, then links its subscription", async () => {
    const session = {
      id: "cs_1",
      mode: "subscription",
      payment_status: "paid",
      subscription: "sub_SS",
      customer_details: { email: "o@home.example", address: { country: "gb" } },
      metadata: { akana_kind: "org_signup", user_id: USER, plan: "group_member_month", org_kind: "community_group", org_name: "Club", quantity: "6" },
    };
    const { repo, calls } = fakeRepo({ fresh: sub({ id: "sub_SS", metadata: { akana_kind: "org_signup" } }) });
    const out = await handleOrgBillingEvent(event("checkout.session.completed", session), repo);
    expect(out.action).toBe("signup_provisioned");
    expect(calls.provisions[0]).toMatchObject({ userId: USER, plan: "group_member_month", quantity: 6, country: "GB", subscriptionId: "sub_SS" });
    expect(calls.apply[0]!.p_licence).toBe(LICENCE);
  });

  it("does nothing while self-serve is closed, and waits for an unpaid session", async () => {
    const meta = { akana_kind: "org_signup", user_id: USER, plan: "group_member_month", org_kind: "community_group", org_name: "Club", quantity: "6" };
    const closed = fakeRepo({ provision: "closed" });
    const out = await handleOrgBillingEvent(event("checkout.session.completed", { mode: "subscription", payment_status: "paid", subscription: "sub_SS", metadata: meta }), closed.repo);
    expect(out.action).toBe("self_serve_closed");
    expect(closed.calls.apply).toHaveLength(0);

    const waiting = fakeRepo();
    const w = await handleOrgBillingEvent(event("checkout.session.completed", { mode: "subscription", payment_status: "unpaid", subscription: "sub_SS", metadata: meta }), waiting.repo);
    expect(w.action).toBe("signup_awaiting_payment");
    expect(waiting.calls.provisions).toHaveLength(0);
  });

  it("ignores a session without a usable plan and anything else", async () => {
    const { repo, calls } = fakeRepo();
    const out = await handleOrgBillingEvent(
      event("checkout.session.completed", { mode: "subscription", payment_status: "paid", subscription: "sub_SS", metadata: { akana_kind: "org_signup", user_id: USER, plan: "church_band_9", quantity: "1" } }),
      repo,
    );
    expect(out.action).toBe("ignored");
    expect((await handleOrgBillingEvent(event("invoice.upcoming", {}), repo)).action).toBe("ignored");
    expect(calls.provisions).toHaveLength(0);
  });

  it("provisions the small-organisation plan and a church band as self-serve plans", async () => {
    for (const [plan, kind, qty] of [["small_org_year", "business", "12"], ["church_band_4", "church", "1"]] as const) {
      const session = {
        id: "cs_p",
        mode: "subscription",
        payment_status: "paid",
        subscription: "sub_SS",
        metadata: { akana_kind: "org_signup", user_id: USER, plan, org_kind: kind, org_name: "Name", quantity: qty },
      };
      const { repo, calls } = fakeRepo({ fresh: sub({ id: "sub_SS", metadata: { akana_kind: "org_signup" } }) });
      const out = await handleOrgBillingEvent(event("checkout.session.completed", session), repo);
      expect(out.action).toBe("signup_provisioned");
      expect(calls.provisions[0]).toMatchObject({ plan, orgKind: kind, quantity: Number(qty) });
    }
    expect(isSignupPlan("church_band_4")).toBe(true);
    expect(isSignupPlan("church_band_5")).toBe(false);
    expect(isSignupPlan("group_licence_six")).toBe(false);
  });

  it("makes a six-seat group licence from a paid one-off session, once per session", async () => {
    const WB = "a0300000-0000-0000-0000-0000000000c1";
    const session = {
      id: "cs_pack1",
      mode: "payment",
      payment_status: "paid",
      payment_intent: "pi_pack1",
      amount_total: 3900,
      total_details: { amount_tax: 650 },
      currency: "gbp",
      customer_details: { email: "b@home.example", address: { country: "gb" } },
      metadata: { akana_kind: "org_pack", user_id: USER, workbook_id: WB, org_name: "Tuesday group", plan: "group_licence_six" },
    };
    const { repo, calls } = fakeRepo();
    const out = await handleOrgBillingEvent(event("checkout.session.completed", session), repo);
    expect(out.action).toBe("pack_provisioned");
    expect(calls.packs[0]).toEqual({
      userId: USER,
      workbookId: WB,
      name: "Tuesday group",
      sessionId: "cs_pack1",
      paymentIntent: "pi_pack1",
      amountMinor: 3900,
      taxMinor: 650,
      currency: "GBP",
      livemode: false,
      country: "GB",
    });
    expect(calls.apply).toHaveLength(0);
  });

  it("waits for an unpaid group licence, ignores a bad one, and reports a closed shop", async () => {
    const meta = { akana_kind: "org_pack", user_id: USER, workbook_id: "a0300000-0000-0000-0000-0000000000c1", org_name: "G" };
    const waiting = fakeRepo();
    expect((await handleOrgBillingEvent(event("checkout.session.completed", { id: "cs_x", mode: "payment", payment_status: "unpaid", metadata: meta }), waiting.repo)).action).toBe("signup_awaiting_payment");
    expect(waiting.calls.packs).toHaveLength(0);
    const bad = fakeRepo();
    expect((await handleOrgBillingEvent(event("checkout.session.completed", { id: "cs_y", mode: "payment", payment_status: "paid", metadata: { ...meta, workbook_id: "nope" } }), bad.repo)).action).toBe("ignored");
    expect((await handleOrgBillingEvent(event("checkout.session.completed", { id: "cs_z", mode: "subscription", payment_status: "paid", metadata: meta }), bad.repo)).action).toBe("ignored");
    expect(bad.calls.packs).toHaveLength(0);
    const closed = fakeRepo({ pack: "closed" });
    expect((await handleOrgBillingEvent(event("checkout.session.completed", { id: "cs_w", mode: "payment", payment_status: "paid", payment_intent: "pi_w", amount_total: 3900, metadata: meta }), closed.repo)).action).toBe("self_serve_closed");
  });

  it("0089: attaches the organisation terms acceptance once the organisation exists", async () => {
    const { repo, calls } = fakeRepo();
    const meta = { akana_kind: "org_signup", user_id: USER, plan: "small_org_year", org_kind: "business", org_name: "Co", quantity: "6", org_terms_id: "42" };
    const out = await handleOrgBillingEvent(event("checkout.session.completed", { id: "cs_t1", mode: "subscription", payment_status: "paid", subscription: "sub_T", metadata: meta }), repo);
    expect(out).toMatchObject({ action: "signup_provisioned", termsAttached: true });
    expect(calls.terms).toEqual([`42:${USER}:cs_t1:${LICENCE}`]);

    const pack = fakeRepo();
    const packMeta = { akana_kind: "org_pack", user_id: USER, workbook_id: "a0300000-0000-0000-0000-0000000000d1", org_name: "", org_terms_id: "43" };
    const p = await handleOrgBillingEvent(event("checkout.session.completed", { id: "cs_t2", mode: "payment", payment_status: "paid", payment_intent: "pi_1", metadata: packMeta }), pack.repo);
    expect(p).toMatchObject({ action: "pack_provisioned", termsAttached: true });
    expect(pack.calls.terms).toEqual([`43:${USER}:cs_t2:${LICENCE}`]);
  });

  it("0089: attaches nothing when the metadata has no acceptance or a bad id, and a refused sale attaches nothing", async () => {
    const { repo, calls } = fakeRepo();
    const meta = { akana_kind: "org_signup", user_id: USER, plan: "small_org_year", org_kind: "business", org_name: "Co", quantity: "6", org_terms_id: "1; drop" };
    const out = await handleOrgBillingEvent(event("checkout.session.completed", { id: "cs_t3", mode: "subscription", payment_status: "paid", subscription: "sub_T", metadata: meta }), repo);
    expect(out.termsAttached).toBeUndefined();
    expect(calls.terms).toEqual([]);
    const closed = fakeRepo({ provision: "closed" });
    await handleOrgBillingEvent(event("checkout.session.completed", { id: "cs_t4", mode: "subscription", payment_status: "paid", subscription: "sub_T", metadata: { ...meta, org_terms_id: "5" } }), closed.repo);
    expect(closed.calls.terms).toEqual([]);
  });
});
