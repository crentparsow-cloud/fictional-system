import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The reminders cron route over a fake service role client: the secret
 * check, the RPC calls it makes, the claim and the stamp. The mailer runs
 * for real on its dev transport (no RESEND_API_KEY), so nothing leaves.
 */

type Row = {
  stripe_subscription_id: string;
  email: string;
  current_period_end: string;
  reminder_anchor_at: string;
  amount_minor: number | null;
  currency: string | null;
};

type NoticeRow = {
  notice: "renewal_early" | "renewal_final" | "trial_ending" | "cooling_off" | "discount_ending" | "cooling_off_full_price";
  stripe_subscription_id: string;
  email: string;
  plan: string;
  due_at: string;
  amount_minor: number | null;
  currency: string | null;
};

const fake = {
  rows: [] as Row[],
  notices: [] as NoticeRow[],
  claims: new Set<string>(),
  stamped: [] as { p_subscription: string; p_at: string }[],
  calls: [] as string[],
  failDue: false,
  /** 0090: Stripe's next invoice per subscription. Missing means the preview fails. */
  previews: {} as Record<string, { amount_due: number; currency: string; total_discount_amounts: { amount: number }[] }>,
  reset() {
    this.previews = {};
    this.rows = [];
    this.notices = [];
    this.claims = new Set();
    this.stamped = [];
    this.calls = [];
    this.failDue = false;
  },
  async rpc(name: string, args: Record<string, unknown>) {
    this.calls.push(name);
    switch (name) {
      case "due_terms_reminders":
        if (this.failDue) return { data: null, error: { code: "XX000" } };
        return { data: this.rows.filter((r) => !this.stamped.some((s) => s.p_subscription === r.stripe_subscription_id)), error: null };
      case "due_subscription_notices":
        return { data: this.notices, error: null };
      case "claim_email": {
        const key = String(args.p_key);
        if (this.claims.has(key)) return { data: false, error: null };
        this.claims.add(key);
        return { data: true, error: null };
      }
      case "release_email":
        this.claims.delete(String(args.p_key));
        return { data: true, error: null };
      case "mark_terms_reminder_sent":
        this.stamped.push(args as { p_subscription: string; p_at: string });
        return { data: true, error: null };
      default:
        return { data: null, error: { code: "42883" } };
    }
  },
};

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({ rpc: (name: string, args: Record<string, unknown>) => fake.rpc(name, args) }),
}));

vi.mock("@/lib/stripe", () => ({
  getStripe: () => ({
    invoices: {
      createPreview: async (p: { subscription: string }) => {
        const inv = fake.previews[p.subscription];
        if (!inv) throw new Error("no preview");
        return inv;
      },
    },
  }),
}));

const { GET, POST } = await import("@/app/api/membership/reminders/route");

function request(headers: Record<string, string> = {}) {
  return new NextRequest("https://akana.test/api/membership/reminders", { headers: { host: "akana.test", ...headers } });
}

const inDays = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString();

describe("GET /api/membership/reminders", () => {
  beforeEach(() => {
    fake.reset();
    vi.stubEnv("CRON_SECRET", "a-long-enough-cron-secret");
    vi.stubEnv("EMAIL_MODE", "live");
    vi.stubEnv("EMAIL_FROM", "Akana <hello@akana.test>");
    vi.stubEnv("RESEND_API_KEY", "");
    vi.spyOn(console, "info").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("does nothing without CRON_SECRET, or with the wrong one", async () => {
    vi.stubEnv("CRON_SECRET", "");
    expect((await GET(request({ authorization: "Bearer a-long-enough-cron-secret" }))).status).toBe(503);
    vi.stubEnv("CRON_SECRET", "a-long-enough-cron-secret");
    expect((await GET(request())).status).toBe(401);
    expect((await GET(request({ authorization: "Bearer wrong" }))).status).toBe(401);
    expect(fake.calls).toEqual([]);
  });

  it("sends each due reminder once, claims its key and stamps the subscription", async () => {
    fake.rows = [
      { stripe_subscription_id: "sub_1", email: "reader@example.com", current_period_end: inDays(7), reminder_anchor_at: inDays(-200), amount_minor: 799, currency: "GBP" },
      { stripe_subscription_id: "sub_2", email: "two@example.com", current_period_end: inDays(9), reminder_anchor_at: inDays(-190), amount_minor: null, currency: null },
    ];
    const res = await GET(request({ authorization: "Bearer a-long-enough-cron-secret" }));
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const body = await res.json();
    expect(body).toEqual({
      due: 2,
      sent: 1,
      already_sent: 0,
      no_price: 1,
      not_due: 0,
      failed: 0,
      stamp_failed: 0,
      notices: { due: 0, sent: 0, already_sent: 0, no_price: 0, not_due: 0, still_discounted: 0, failed: 0 },
    });
    expect(JSON.stringify(body)).not.toMatch(/@|sub_/);
    expect([...fake.claims]).toEqual([`membership_terms_reminder:sub_1:${inDays(7).slice(0, 10)}`]);
    expect(fake.stamped.map((s) => s.p_subscription)).toEqual(["sub_1"]);

    // The next day's run sends nothing new.
    const again = await (await POST(request({ "x-cron-secret": "a-long-enough-cron-secret" }))).json();
    expect(again).toMatchObject({ due: 1, sent: 0, no_price: 1 });
    expect(fake.stamped).toHaveLength(1);
  });

  it("sends the yearly, trial and cooling-off notices from its own schedule, once each, under the webhook's keys", async () => {
    fake.notices = [
      { notice: "renewal_early", stripe_subscription_id: "sub_y", email: "y@example.com", plan: "member_year", due_at: inDays(25), amount_minor: 6999, currency: "GBP" },
      { notice: "renewal_final", stripe_subscription_id: "sub_y2", email: "y2@example.com", plan: "member_two_year", due_at: inDays(5), amount_minor: 10499, currency: "GBP" },
      { notice: "trial_ending", stripe_subscription_id: "sub_t", email: "t@example.com", plan: "member_month", due_at: inDays(2.5), amount_minor: 799, currency: "GBP" },
      { notice: "cooling_off", stripe_subscription_id: "sub_c", email: "c@example.com", plan: "member_year", due_at: inDays(-1), amount_minor: 6999, currency: "GBP" },
      // Outside its window by the job's own clock, and one with no price: neither is sent.
      { notice: "renewal_final", stripe_subscription_id: "sub_late", email: "l@example.com", plan: "member_year", due_at: inDays(12), amount_minor: 6999, currency: "GBP" },
      { notice: "trial_ending", stripe_subscription_id: "sub_np", email: "n@example.com", plan: "member_month", due_at: inDays(2.5), amount_minor: null, currency: null },
    ];
    const res = await GET(request({ authorization: "Bearer a-long-enough-cron-secret" }));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.notices).toEqual({ due: 6, sent: 4, already_sent: 0, no_price: 1, not_due: 1, still_discounted: 0, failed: 0 });
    expect(JSON.stringify(body)).not.toMatch(/@|sub_/);
    expect([...fake.claims].sort()).toEqual(
      [
        `renewal_early:sub_y:${inDays(25).slice(0, 10)}`,
        `renewal_notice:sub_y2:${inDays(5).slice(0, 10)}`,
        `trial_reminder:sub_t:${inDays(2.5).slice(0, 10)}`,
        `cooling_off_notice:sub_c:${inDays(-1).slice(0, 10)}`,
      ].sort(),
    );
    // A second run the same day sends nothing new.
    const again = await (await GET(request({ authorization: "Bearer a-long-enough-cron-secret" }))).json();
    expect(again.notices).toMatchObject({ sent: 0, already_sent: 4 });
  });

  it("0090: sends the lower-price reminder only when Stripe's next invoice has no discount, and the full-price cooling-off notice", async () => {
    fake.notices = [
      { notice: "discount_ending", stripe_subscription_id: "sub_full", email: "f@example.com", plan: "member_month", due_at: inDays(5), amount_minor: 399, currency: "GBP" },
      { notice: "discount_ending", stripe_subscription_id: "sub_still", email: "s@example.com", plan: "member_month", due_at: inDays(5), amount_minor: 399, currency: "GBP" },
      { notice: "cooling_off_full_price", stripe_subscription_id: "sub_cf", email: "cf@example.com", plan: "member_month", due_at: inDays(-1), amount_minor: 799, currency: "GBP" },
    ];
    fake.previews = {
      sub_full: { amount_due: 799, currency: "gbp", total_discount_amounts: [] },
      sub_still: { amount_due: 399, currency: "gbp", total_discount_amounts: [{ amount: 400 }] },
    };
    const body = await (await GET(request({ authorization: "Bearer a-long-enough-cron-secret" }))).json();
    expect(body.notices).toEqual({ due: 3, sent: 2, already_sent: 0, no_price: 0, not_due: 0, still_discounted: 1, failed: 0 });
    expect([...fake.claims].sort()).toEqual([`cooling_off_notice:sub_cf:${inDays(-1).slice(0, 10)}`, `discount_ending:sub_full:${inDays(5).slice(0, 10)}`].sort());
  });

  it("answers 500 when the due list cannot be read", async () => {
    fake.failDue = true;
    const res = await GET(request({ authorization: "Bearer a-long-enough-cron-secret" }));
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "sql_failed" });
  });
});
