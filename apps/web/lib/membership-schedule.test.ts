import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  coolingOffWords,
  insideWindow,
  keyInformationRows,
  NOTICE_WINDOWS,
  noticeStillDue,
  reminderWords,
  runSubscriptionNotices,
  studentPriceWords,
  subscriptionNoticeDedupeKey,
  type DueSubscriptionNotice,
} from "@/lib/membership-schedule";
import { coolingOffLastDay } from "@/lib/membership-email";

const NOW = new Date("2027-03-01T08:41:00Z");
const days = (n: number) => new Date(NOW.getTime() + n * 86_400_000);

describe("notice windows (DMCC regime, from 1 January 2027)", () => {
  it("states the windows the key information promises", () => {
    expect(NOTICE_WINDOWS.renewal_early).toEqual({ minDays: 21, maxDays: 30 });
    expect(NOTICE_WINDOWS.renewal_final).toEqual({ minDays: 3, maxDays: 7 });
    expect(NOTICE_WINDOWS.trial_ending).toEqual({ minDays: 2, maxDays: 3 });
    expect(NOTICE_WINDOWS.six_monthly).toEqual({ minDays: 3, maxDays: 14 });
  });

  it("includes both ends and nothing outside", () => {
    const w = NOTICE_WINDOWS.renewal_final;
    expect(insideWindow(w, days(3), NOW)).toBe(true);
    expect(insideWindow(w, days(7), NOW)).toBe(true);
    expect(insideWindow(w, days(2.9), NOW)).toBe(false);
    expect(insideWindow(w, days(7.1), NOW)).toBe(false);
  });

  it("uses the same figures as migration 0087", () => {
    const sql = readFileSync(join(__dirname, "../../../supabase/migrations/0087_subscription_regime.sql"), "utf8");
    for (const [min, max] of [
      [21, 30],
      [3, 7],
    ]) {
      expect(sql).toContain(`current_period_end >= v_now + interval '${min} days'`);
      expect(sql).toContain(`current_period_end <= v_now + interval '${max} days'`);
    }
    expect(sql).toContain("trial_end >= v_now + interval '2 days'");
    expect(sql).toContain("trial_end <= v_now + interval '3 days'");
  });

  it("checks the timing again in the job, including the cooling-off catch-up", () => {
    expect(noticeStillDue({ notice: "renewal_early", dueAt: days(25).toISOString() }, NOW)).toBe(true);
    expect(noticeStillDue({ notice: "renewal_early", dueAt: days(31).toISOString() }, NOW)).toBe(false);
    expect(noticeStillDue({ notice: "cooling_off", dueAt: days(-1).toISOString() }, NOW)).toBe(true);
    expect(noticeStillDue({ notice: "cooling_off", dueAt: days(-6).toISOString() }, NOW)).toBe(false);
    expect(noticeStillDue({ notice: "trial_ending", dueAt: "not a date" }, NOW)).toBe(false);
  });

  it("shares the webhook's keys for the final yearly reminder and the trial reminder", () => {
    expect(subscriptionNoticeDedupeKey("renewal_final", "sub_1", "2028-01-15T00:00:00.000Z")).toBe("renewal_notice:sub_1:2028-01-15");
    expect(subscriptionNoticeDedupeKey("trial_ending", "sub_1", "2028-01-15T00:00:00.000Z")).toBe("trial_reminder:sub_1:2028-01-15");
    expect(subscriptionNoticeDedupeKey("renewal_early", "sub_1", "2028-01-15T00:00:00.000Z")).toBe("renewal_early:sub_1:2028-01-15");
    expect(subscriptionNoticeDedupeKey("cooling_off", "sub_1", "2028-01-15T00:00:00.000Z")).toBe("cooling_off_notice:sub_1:2028-01-15");
    // 0090: one cooling-off notice a day, whichever rule found it.
    expect(subscriptionNoticeDedupeKey("cooling_off_full_price", "sub_1", "2028-01-15T00:00:00.000Z")).toBe("cooling_off_notice:sub_1:2028-01-15");
    expect(subscriptionNoticeDedupeKey("discount_ending", "sub_1", "2028-01-15T00:00:00.000Z")).toBe("discount_ending:sub_1:2028-01-15");
  });
});

describe("key information", () => {
  it("names the standard price after the student price (R3-05)", () => {
    expect(studentPriceWords("£4.00", "£7.99")).toBe("£4.00 (£7.99 once the student price ends)");
  });

  it("covers price, frequency, start, term, price changes, cancelling, reminders and cooling-off, in that order", () => {
    const rows = keyInformationRows({ planName: "Annual", price: "£69.99", interval: "year", trialDays: 21, firstPaymentDate: "22 March 2027" });
    expect(rows.map((r) => r.label)).toEqual(["Plan", "Price", "First payment", "How long", "Price changes", "To cancel", "Reminders", "Cooling-off"]);
    expect(rows[1]!.value).toBe("£69.99 every year, taken automatically.");
    expect(rows[2]!.value).toContain("22 March 2027, after a 21-day trial. Nothing is taken today.");
    expect(rows[6]!.value).toBe(
      "We email you 2 to 3 days before your trial ends. We email you twice before each yearly renewal: 21 to 30 days before, and again 3 to 7 days before. If you pay a lower price for a time, we also email you 1 to 7 days before your first payment at the full price.",
    );
    expect(rows[7]!.value).toContain("each yearly renewal");
  });

  it("monthly plans: six-monthly reminders, and monthly renewals start no new 14 days", () => {
    expect(reminderWords("month", false)).toBe(
      "We email you a reminder every six months, 3 to 14 days before a payment. If you pay a lower price for a time, we also email you 1 to 7 days before your first payment at the full price.",
    );
    // 0090: a lower price ending is a relevant renewal.
    expect(coolingOffWords("month", false)).toContain("you get 14 days again from your first payment at the full price");
    expect(coolingOffWords("month", false)).toContain("Monthly renewals do not start a new 14 days.");
    expect(coolingOffWords("month", true)).toContain("within 14 days of your first payment, after the trial");
  });

  it("never says free, and has no em dash", () => {
    const text = JSON.stringify(keyInformationRows({ planName: "Monthly", price: "£7.99", interval: "month", trialDays: 14, firstPaymentDate: "15 March 2027" }));
    expect(text).not.toMatch(/\bfree\b/i);
    expect(text).not.toContain("—");
  });
});

describe("the cooling-off last day", () => {
  it("is the 14th day after the day the period started, on the UK calendar", () => {
    expect(coolingOffLastDay(new Date("2027-06-01T09:00:00Z"))).toBe("15 June 2027");
    expect(coolingOffLastDay(new Date("2027-03-20T23:30:00Z"))).toBe("3 April 2027");
  });
});

describe("runSubscriptionNotices", () => {
  const row = (over: Partial<DueSubscriptionNotice> = {}): DueSubscriptionNotice => ({
    notice: "renewal_final",
    subscriptionId: "sub_1",
    email: "reader@example.com",
    plan: "member_year",
    dueAt: days(5).toISOString(),
    amountMinor: 6999,
    currency: "GBP",
    ...over,
  });

  it("sends each due notice once, skips one with no price, and counts a failed send", async () => {
    const sent: string[] = [];
    const run = await runSubscriptionNotices({
      now: NOW,
      due: async () => [row(), row({ subscriptionId: "sub_2", amountMinor: null }), row({ subscriptionId: "sub_3" }), row({ subscriptionId: "sub_4", dueAt: days(40).toISOString() })],
      send: async (n) => {
        if (n.subscriptionId === "sub_3") return { status: "failed" };
        sent.push(n.dedupeKey);
        return { status: "sent" };
      },
    });
    expect(run).toEqual({ due: 4, sent: 1, already_sent: 0, no_price: 1, not_due: 1, still_discounted: 0, failed: 1 });
    expect(sent).toEqual([`renewal_notice:sub_1:${days(5).toISOString().slice(0, 10)}`]);
  });

  it("discount_ending: sent only when Stripe's next invoice has no discount, with that amount (0090)", async () => {
    const sent: { key: string; amount: number }[] = [];
    const due = async () => [
      row({ notice: "discount_ending", subscriptionId: "sub_a", plan: "member_month", amountMinor: 399 }),
      row({ notice: "discount_ending", subscriptionId: "sub_b", plan: "member_month", amountMinor: 399 }),
      row({ notice: "discount_ending", subscriptionId: "sub_c", plan: "member_month", amountMinor: 399 }),
    ];
    const run = await runSubscriptionNotices({
      now: NOW,
      due,
      nextInvoice: async (id) => (id === "sub_a" ? { amountMinor: 799, currency: "GBP", discountMinor: 0 } : id === "sub_b" ? { amountMinor: 399, currency: "GBP", discountMinor: 400 } : null),
      send: async (n) => {
        sent.push({ key: n.dedupeKey, amount: n.amountMinor });
        return { status: "sent" };
      },
    });
    expect(run).toMatchObject({ due: 3, sent: 1, still_discounted: 1, no_price: 1 });
    expect(sent).toEqual([{ key: `discount_ending:sub_a:${days(5).toISOString().slice(0, 10)}`, amount: 799 }]);
    // Without a way to read the next invoice, nothing is sent for it.
    const none = await runSubscriptionNotices({ now: NOW, due, send: async () => ({ status: "sent" }) });
    expect(none).toMatchObject({ sent: 0, no_price: 3 });
  });

  it("states the next invoice's amount in a renewal reminder when it can be read, else the last payment", async () => {
    const amounts: number[] = [];
    const send = async (n: { amountMinor: number }) => {
      amounts.push(n.amountMinor);
      return { status: "sent" as const };
    };
    await runSubscriptionNotices({ now: NOW, due: async () => [row()], nextInvoice: async () => ({ amountMinor: 7999, currency: "GBP", discountMinor: 0 }), send });
    await runSubscriptionNotices({ now: NOW, due: async () => [row()], nextInvoice: async () => null, send });
    await runSubscriptionNotices({ now: NOW, due: async () => [row()], nextInvoice: async () => { throw new Error("down"); }, send });
    expect(amounts).toEqual([7999, 6999, 6999]);
  });

  it("sends the full-price cooling-off notice in its catch-up window, without asking Stripe", async () => {
    let asked = 0;
    const run = await runSubscriptionNotices({
      now: NOW,
      due: async () => [row({ notice: "cooling_off_full_price", plan: "member_month", dueAt: days(-1).toISOString(), amountMinor: 799 })],
      nextInvoice: async () => {
        asked += 1;
        return null;
      },
      send: async () => ({ status: "sent" }),
    });
    expect(run).toMatchObject({ sent: 1 });
    expect(asked).toBe(0);
  });

  it("counts a key already claimed as sent before, not as a failure", async () => {
    const run = await runSubscriptionNotices({ now: NOW, due: async () => [row()], send: async () => ({ status: "skipped", reason: "already_sent" }) });
    expect(run).toMatchObject({ already_sent: 1, failed: 0 });
  });
});
