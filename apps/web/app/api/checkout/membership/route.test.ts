import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CHECKOUT_CONSENTS, CONSENT_CHANGED_MESSAGE, CONSENT_REQUIRED_MESSAGE, PAYMENT_ACK, paymentAckText } from "@/lib/checkout-consent";
import { READER_TERMS_VERSION } from "@/lib/terms";

/**
 * POST /api/checkout/membership over fakes. Covers the 14-day pro rata
 * refund consent (0019): refused without it, recorded before Stripe,
 * carried in the session and subscription metadata, linked to the session.
 */

const TENANT = "00000000-0000-0000-0000-00000000000a";

const fake = {
  rpcs: [] as { name: string; args: Record<string, unknown> }[],
  acks: [] as Record<string, unknown>[],
  ackFails: false,
  limits: [] as string[],
  limited: false,
  recordFails: false,
  linkFails: false,
  seatHeld: false,
  country: "GB" as string | null,
  subRows: [] as Record<string, unknown>[],
  purchases: [] as Record<string, unknown>[],
  created: [] as Record<string, unknown>[],
  expired: [] as string[],
  reset() {
    this.rpcs = [];
    this.acks = [];
    this.ackFails = false;
    this.limits = [];
    this.limited = false;
    this.recordFails = false;
    this.linkFails = false;
    this.seatHeld = false;
    this.country = "GB";
    this.subRows = [];
    this.purchases = [];
    this.created = [];
    this.expired = [];
  },
  rpc(name: string, args: Record<string, unknown>) {
    // F-143 (0027): the per-reader checkout limit, kept apart from the consent calls.
    if (name === "rate_limit_self") {
      this.limits.push(String(args.p_bucket));
      return { data: !this.limited, error: null };
    }
    this.rpcs.push({ name, args });
    if (name === "record_checkout_consent") return this.recordFails ? { data: null, error: { code: "AKC29" } } : { data: 91, error: null };
    if (name === "link_checkout_consent") return this.linkFails ? { data: null, error: { code: "AKC01" } } : { data: true, error: null };
    return { data: null, error: { code: "42883" } };
  },
};

class Query {
  constructor(private table: string) {}
  select() {
    return this;
  }
  eq() {
    return this;
  }
  maybeSingle() {
    return Promise.resolve(this.table === "profiles" ? { data: { country: fake.country }, error: null } : { data: null, error: null });
  }
  then<T>(res: (v: unknown) => T, rej?: (e: unknown) => T) {
    const rows = this.table === "membership_seats" ? (fake.seatHeld ? [{ id: "seat-1" }] : []) : this.table === "subscriptions" ? fake.subRows : [];
    return Promise.resolve({ data: rows, error: null }).then(res, rej);
  }
}

vi.mock("server-only", () => ({}));
vi.mock("@/lib/auth", () => ({ getReaderSession: async () => ({ userId: "user-1", email: "reader@test" }) }));
vi.mock("@/lib/tenant-id", () => ({ tenantIdForRequest: async () => TENANT }));
vi.mock("@/lib/funnel", () => ({ countFunnelEvent: async () => undefined }));
vi.mock("@/lib/terms-server", () => ({ acceptReaderTerms: async () => true }));
vi.mock("@/lib/supabase/server", () => ({
  createUserClient: async () => ({
    from: (t: string) => new Query(t),
    rpc: async (name: string, args: Record<string, unknown>) => fake.rpc(name, args),
  }),
}));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    rpc: async (name: string, args: Record<string, unknown>) => {
      if (name !== "record_subscription_payment_ack") return { data: null, error: { code: "42883" } };
      if (fake.ackFails) return { data: null, error: { code: "AKC03" } };
      fake.acks.push(args);
      return { data: 501, error: null };
    },
    from: () => ({
      insert: async (row: Record<string, unknown>) => {
        fake.purchases.push(row);
        return { error: null };
      },
    }),
  }),
}));
vi.mock("@/lib/stripe", () => ({
  getStripe: () => ({
    checkout: {
      sessions: {
        create: async (params: Record<string, unknown>, options?: { idempotencyKey?: string }) => {
          keys.push(options?.idempotencyKey);
          fake.created.push(params);
          return { id: "cs_test_member1", url: "https://checkout.stripe.test/cs_test_member1" };
        },
        expire: async (id: string) => {
          fake.expired.push(id);
        },
      },
    },
  }),
}));

const { GET, POST } = await import("@/app/api/checkout/membership/route");

/** The payment box as the last step shows it, at the ladder price for the plan (0087). Pass payment: null to leave it out. */
const LADDER_PRICE: Record<string, [string, "month" | "year"]> = {
  monthly: ["£7.99", "month"],
  yearly: ["£69.99", "year"],
  two_monthly: ["£11.99", "month"],
  two_yearly: ["£104.99", "year"],
};
function withAck(body: Record<string, unknown>): Record<string, unknown> {
  if ("payment" in body) return body.payment === null ? { ...body, payment: undefined } : body;
  const [price, interval] = LADDER_PRICE[String(body.plan)] ?? ["£7.99", "month"];
  return { ...body, payment: { version: PAYMENT_ACK.version, text: paymentAckText(price, interval) } };
}

function post(raw: Record<string, unknown>) {
  const body = withAck(raw);
  return POST(
    new NextRequest("https://akana.test/api/checkout/membership", {
      method: "POST",
      headers: { host: "akana.test", "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
  );
}

const good = { plan: "monthly", workbook: "calm-week", terms: READER_TERMS_VERSION, consent: CHECKOUT_CONSENTS.membership.version };

/** L6: the idempotency key each Checkout Session was created with. */
const keys = vi.hoisted(() => [] as (string | undefined)[]);

describe("POST /api/checkout/membership: pro rata refund consent", () => {
  beforeEach(() => {
    fake.reset();
    vi.stubEnv("STRIPE_PRICE_MEMBERSHIP_MONTHLY", "price_test_monthly");
    vi.stubEnv("STRIPE_PRICE_MEMBERSHIP_YEARLY", "price_test_yearly");
    vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("refuses with 409 consent_required when the box was not ticked", async () => {
    const res = await post({ plan: "monthly", terms: READER_TERMS_VERSION });
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: CONSENT_REQUIRED_MESSAGE, code: "consent_required" });
    expect(fake.rpcs).toEqual([]);
    expect(fake.created).toEqual([]);
  });

  it("refuses the single workbook wording for a membership", async () => {
    const res = await post({ ...good, consent: CHECKOUT_CONSENTS.workbook.version });
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: CONSENT_CHANGED_MESSAGE, code: "consent_changed" });
  });

  it("records the consent for the plan, carries it in both metadata sets and links it", async () => {
    const res = await post({ ...good, plan: "yearly" });
    expect(res.status).toBe(200);
    expect(fake.rpcs.map((r) => r.name)).toEqual(["record_checkout_consent", "link_checkout_consent"]);
    expect(fake.rpcs[0]?.args).toEqual({
      p_kind: "membership",
      p_version: CHECKOUT_CONSENTS.membership.version,
      p_tenant: TENANT,
      p_workbook: null,
      p_plan: "member_year",
    });
    expect(fake.rpcs[1]?.args).toEqual({ p_id: 91, p_session: "cs_test_member1" });
    const params = fake.created[0] as { metadata: Record<string, string>; subscription_data: { metadata: Record<string, string> } };
    const meta = { consent_id: "91", consent_version: CHECKOUT_CONSENTS.membership.version };
    expect(params.metadata).toMatchObject({ ...meta, plan: "member_year", user_id: "user-1" });
    expect(params.subscription_data.metadata).toMatchObject({ ...meta, plan: "member_year", tenant_id: TENANT });
    expect(fake.purchases).toHaveLength(1);
  });

  it("refuses with 429 after the reader's hourly checkout limit (F-143), before recording anything", async () => {
    fake.limited = true;
    const res = await post(good);
    expect(res.status).toBe(429);
    expect(((await res.json()) as { code?: string }).code).toBe("rate_limited");
    expect(fake.limits).toEqual(["checkout_user"]);
    expect(fake.rpcs).toEqual([]);
    expect(fake.created).toEqual([]);
  });

  it("does not open Stripe when the consent cannot be recorded", async () => {
    fake.recordFails = true;
    const res = await post(good);
    expect(res.status).toBe(500);
    expect(fake.created).toEqual([]);
  });

  it("expires the session and writes no purchase when the link fails", async () => {
    fake.linkFails = true;
    const res = await post(good);
    expect(res.status).toBe(500);
    expect(fake.expired).toEqual(["cs_test_member1"]);
    expect(fake.purchases).toEqual([]);
  });

  it("takes the two-person plan: its own price, its own consent plan, its own metadata", async () => {
    vi.stubEnv("STRIPE_PRICE_MEMBERSHIP_TWO_MONTHLY", "price_test_two");
    const res = await post({ ...good, plan: "two_monthly" });
    expect(res.status).toBe(200);
    expect(fake.rpcs[0]?.args).toMatchObject({ p_kind: "membership", p_plan: "member_two_month" });
    const params = fake.created[0] as { line_items: { price: string }[]; metadata: Record<string, string>; subscription_data: { metadata: Record<string, string> } };
    expect(params.line_items[0]?.price).toBe("price_test_two");
    expect(params.metadata.plan).toBe("member_two_month");
    expect(params.subscription_data.metadata.plan).toBe("member_two_month");
    expect(fake.purchases[0]).toMatchObject({ kind: "membership", price_point_id: "member_two_month" });
  });

  it("takes the annual two-person plan with no trial and the yearly total on the pay screen", async () => {
    vi.stubEnv("STRIPE_PRICE_MEMBERSHIP_TWO_YEARLY", "price_test_two_year");
    const res = await post({ ...good, plan: "two_yearly" });
    expect(res.status).toBe(200);
    expect(fake.rpcs[0]?.args).toMatchObject({ p_kind: "membership", p_plan: "member_two_year" });
    const params = fake.created[0] as {
      line_items: { price: string }[];
      metadata: Record<string, string>;
      subscription_data: { metadata: Record<string, string>; trial_period_days?: number };
      custom_text: { submit: { message: string } };
    };
    expect(params.line_items[0]?.price).toBe("price_test_two_year");
    expect(params.metadata.plan).toBe("member_two_year");
    expect(params.subscription_data.trial_period_days).toBeUndefined();
    expect(params.custom_text.submit.message).toMatch(/renews automatically each year/);
    expect(fake.purchases[0]).toMatchObject({ kind: "membership", price_point_id: "member_two_year" });
  });

  it("says not open yet while the annual two-person price is unset", async () => {
    vi.stubEnv("STRIPE_PRICE_MEMBERSHIP_TWO_MONTHLY", "price_test_two");
    const res = await post({ ...good, plan: "two_yearly" });
    expect(res.status).toBe(409);
    expect(fake.created).toEqual([]);
  });

  it("says not open yet while the two-person price is unset, and opens nothing", async () => {
    const res = await post({ ...good, plan: "two_monthly" });
    expect(res.status).toBe(409);
    expect(fake.created).toEqual([]);
  });

  it("refuses a person who already holds the second place on someone else's membership", async () => {
    vi.stubEnv("STRIPE_PRICE_MEMBERSHIP_TWO_MONTHLY", "price_test_two");
    fake.seatHeld = true;
    const res = await post({ ...good, plan: "two_monthly" });
    expect(res.status).toBe(409);
    expect(((await res.json()) as { error: string }).error).toMatch(/shared membership/);
    expect(fake.created).toEqual([]);
    expect(fake.rpcs).toEqual([]);
  });
});

describe("POST /api/checkout/membership: the trial does not depend on the reader's country", () => {
  type Params = {
    custom_text: { submit: { message: string } };
    subscription_data: { trial_period_days?: number };
    payment_method_collection?: string;
  };
  beforeEach(() => {
    fake.reset();
    vi.stubEnv("STRIPE_PRICE_MEMBERSHIP_MONTHLY", "price_test_monthly");
    vi.stubEnv("STRIPE_PRICE_MEMBERSHIP_YEARLY", "price_test_yearly");
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("gives a reader with no country a 14 day trial on monthly, with the notice in GBP", async () => {
    fake.country = null;
    const res = await post(good);
    expect(res.status).toBe(200);
    const params = fake.created[0] as unknown as Params;
    expect(params.subscription_data.trial_period_days).toBe(14);
    expect(params.payment_method_collection).toBe("always");
    expect(params.custom_text.submit.message).toContain("Your trial lasts 14 days");
    expect(params.custom_text.submit.message).toContain("£7.99");
    expect(fake.purchases[0]?.currency).toBe("GBP");
  });

  it("gives a reader with no country a 21 day trial on yearly, with the notice in GBP", async () => {
    fake.country = null;
    const res = await post({ ...good, plan: "yearly" });
    expect(res.status).toBe(200);
    const params = fake.created[0] as unknown as Params;
    expect(params.subscription_data.trial_period_days).toBe(21);
    expect(params.custom_text.submit.message).toContain("Your trial lasts 21 days");
    expect(params.custom_text.submit.message).toContain("£69.99");
  });

  it("gives a UK reader the same trial", async () => {
    const res = await post(good);
    expect(res.status).toBe(200);
    expect((fake.created[0] as unknown as Params).subscription_data.trial_period_days).toBe(14);
  });

  it("gives no trial to a reader with an earlier subscription row, whatever the country", async () => {
    fake.country = null;
    fake.subRows = [{ status: "canceled", plan: "member_month", ended_at: "2026-01-01T00:00:00Z", stripe_customer_id: "cus_1", updated_at: "2026-01-01T00:00:00Z" }];
    const res = await post(good);
    expect(res.status).toBe(200);
    const params = fake.created[0] as unknown as Params;
    expect(params.subscription_data.trial_period_days).toBeUndefined();
    expect(params.custom_text.submit.message).not.toContain("Your trial lasts");
  });

  it("gives no trial on a two-person plan", async () => {
    vi.stubEnv("STRIPE_PRICE_MEMBERSHIP_TWO_MONTHLY", "price_test_two_monthly");
    fake.country = null;
    const res = await post({ ...good, plan: "two_monthly" });
    expect(res.status).toBe(200);
    expect((fake.created[0] as unknown as Params).subscription_data.trial_period_days).toBeUndefined();
  });
});

describe("POST /api/checkout/membership: one Checkout Session for one attempt (L6)", () => {
  beforeEach(() => {
    fake.reset();
    keys.length = 0;
    vi.stubEnv("STRIPE_PRICE_MEMBERSHIP_MONTHLY", "price_test_monthly");
    vi.stubEnv("STRIPE_PRICE_MEMBERSHIP_YEARLY", "price_test_yearly");
    vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("sends an idempotency key made from the request, so a retried request cannot make a second session", async () => {
    expect((await post({ ...good, plan: "yearly" })).status).toBe(200);
    expect(keys).toHaveLength(1);
    expect(keys[0]).toMatch(/^akana-checkout-membership-[0-9a-f]{48}$/);
    // The key is the hash of what was sent to Stripe: the same parameters give the same key.
    const { checkoutIdempotencyKey } = await import("@/lib/checkout-idempotency");
    expect(checkoutIdempotencyKey("membership", "user-1", fake.created[0])).toBe(keys[0]);
    expect(keys[0]).not.toContain("user-1");
  });
});

describe("the payment acknowledgement and the last step (DMCC regime, 0087)", () => {
  beforeEach(() => {
    fake.reset();
    keys.length = 0;
    vi.stubEnv("STRIPE_PRICE_MEMBERSHIP_MONTHLY", "price_test_monthly");
    vi.stubEnv("STRIPE_PRICE_MEMBERSHIP_YEARLY", "price_test_yearly");
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("refuses without the box ticked, before anything is recorded or Stripe is called", async () => {
    const res = await post({ ...good, payment: null });
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ code: "payment_ack_required" });
    expect(fake.rpcs).toEqual([]);
    expect(fake.acks).toEqual([]);
    expect(fake.created).toEqual([]);
  });

  it("refuses words with another price, and sends back the words for the price it will charge", async () => {
    const res = await post({ ...good, plan: "yearly", payment: { version: PAYMENT_ACK.version, text: paymentAckText("£7.99", "year") } });
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ code: "payment_ack_changed", text: "I understand I will pay £69.99 every year until I cancel." });
    expect(fake.created).toEqual([]);
  });

  it("records the acknowledgement against the consent, for the signed-in reader, before Stripe", async () => {
    const res = await post({ ...good, plan: "yearly" });
    expect(res.status).toBe(200);
    expect(fake.acks).toEqual([
      {
        p_user: "user-1",
        p_consent: 91,
        p_version: PAYMENT_ACK.version,
        p_plan: "member_year",
        p_amount_minor: 6999,
        p_currency: "GBP",
        p_interval: "year",
        p_wording: "I understand I will pay £69.99 every year until I cancel.",
      },
    ]);
  });

  it("does not open Stripe when the acknowledgement cannot be recorded", async () => {
    fake.ackFails = true;
    const res = await post(good);
    expect(res.status).toBe(500);
    expect(fake.created).toEqual([]);
  });

  it("GET gives the last step the price, trial, key information and the exact words of the box", async () => {
    const res = await GET(new NextRequest("https://akana.test/api/checkout/membership?plan=monthly", { headers: { host: "akana.test" } }));
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      price: string;
      interval: string;
      trialDays: number;
      keyInformation: { label: string; value: string }[];
      payment: { version: string; text: string };
    };
    expect(body).toMatchObject({ price: "£7.99", interval: "month", trialDays: 14 });
    expect(body.payment).toEqual({ version: PAYMENT_ACK.version, text: "I understand I will pay £7.99 every month until I cancel." });
    expect(body.keyInformation.map((r) => r.label)).toContain("Reminders");
    expect(body.keyInformation.map((r) => r.label)).toContain("Cooling-off");
    expect(fake.rpcs).toEqual([]);
    expect(fake.acks).toEqual([]);
    expect((await GET(new NextRequest("https://akana.test/api/checkout/membership?plan=weekly", { headers: { host: "akana.test" } }))).status).toBe(400);
  });
});
