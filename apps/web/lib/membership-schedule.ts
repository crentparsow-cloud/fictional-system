import type { SendStatus } from "@akana/emails";
import { TERMS_REMINDER_LEAD_MAX_DAYS, TERMS_REMINDER_LEAD_MIN_DAYS } from "@/lib/membership-reminders";

/**
 * The subscription contracts regime (DMCC Act 2024 Part 4 Chapter 2, in
 * force from 1 January 2027): when Akana sends each notice, the key
 * information shown before payment, and the daily job that sends the
 * notices from Akana's own schedule. Pure code and the job's loop; the
 * route (app/api/membership/reminders) supplies the database and mailer.
 *
 * The schedule. Windows are in days before the date they lead up to. The job
 * runs once a day and sends on the first run inside the window; one dedupe
 * key per notice in public.email_claims stops a second send and is the
 * record that it went.
 *   renewal_early  yearly plans, 21 to 30 days before each renewal
 *   renewal_final  yearly plans, 3 to 7 days before each renewal
 *   trial_ending   any plan, 2 to 3 days before a trial ends
 *   six-monthly    monthly plans, every six months, 3 to 14 days before a
 *                  payment (lib/membership-reminders.ts, migration 0011)
 *   cooling_off    on the day a trial converts to paid or a yearly plan
 *                  renews, or the next daily run: the new 14-day right
 *   discount_ending a lower price (student price, a code, a friend's
 *                  invitation) ends at the next payment: 1 to 7 days before
 *                  it, once Stripe's next invoice shows no discount (0090)
 *   cooling_off_full_price  on the day the first full-price payment after
 *                  a lower price is taken, or the next daily run (0090)
 * app.due_subscription_notices (migrations 0087, 0090) uses the same figures.
 *
 * The amount in a notice sent before a payment is the amount of Stripe's
 * next invoice when it can be read (so a lower price ending, or a code
 * running on, is stated as it will be charged), else the last payment or
 * the acknowledged price.
 *
 * Stripe may also raise invoice.upcoming and trial_will_end. Those reuse the
 * same dedupe keys (renewal_notice:..., trial_reminder:...), so a reader gets
 * one of each, and lib/membership-email.ts drops a renewal_notice that
 * arrives outside the 3 to 7 day window, whatever Stripe's dashboard says.
 *
 * Logs and results carry counts only. Never an address, an id or a title.
 */

const DAY_MS = 86_400_000;

export interface NoticeWindow {
  minDays: number;
  maxDays: number;
}

export const NOTICE_WINDOWS = Object.freeze({
  renewal_early: Object.freeze({ minDays: 21, maxDays: 30 }),
  renewal_final: Object.freeze({ minDays: 3, maxDays: 7 }),
  trial_ending: Object.freeze({ minDays: 2, maxDays: 3 }),
  discount_ending: Object.freeze({ minDays: 1, maxDays: 7 }),
  six_monthly: Object.freeze({ minDays: TERMS_REMINDER_LEAD_MIN_DAYS, maxDays: TERMS_REMINDER_LEAD_MAX_DAYS }),
}) satisfies Record<string, NoticeWindow>;

/** How many days after the renewal payment the cooling-off notice can still go (the job's catch-up). */
export const COOLING_OFF_NOTICE_CATCH_UP_DAYS = 3;

/** Is `target` between minDays and maxDays after `now`? Both ends included. */
export function insideWindow(w: NoticeWindow, target: Date, now: Date): boolean {
  const lead = target.getTime() - now.getTime();
  return lead >= w.minDays * DAY_MS && lead <= w.maxDays * DAY_MS;
}

// ---------------------------------------------------------------------------
// Words, shared by the key information, the terms and the emails
// ---------------------------------------------------------------------------

export type BillingInterval = "month" | "year";

/** 0090: the reminder before a lower price ends, in words. */
export const DISCOUNT_REMINDER_WORDS = `If you pay a lower price for a time, we also email you ${NOTICE_WINDOWS.discount_ending.minDays} to ${NOTICE_WINDOWS.discount_ending.maxDays} days before your first payment at the full price.`;

/** 0090: the cooling-off right after a lower price ends, in words. */
export const DISCOUNT_COOLING_OFF_WORDS = "If you pay a lower price for a time, you get 14 days again from your first payment at the full price. We email you on the day it starts.";

/**
 * Review 3 (R3-05): the price words at the student price. The student price
 * lasts while the academic email stays confirmed, then the standard price
 * applies (reader terms section 6), so the key information and the payment
 * box name both. "£4.00 (£7.99 once the student price ends)".
 */
export function studentPriceWords(studentPrice: string, fullPrice: string): string {
  return `${studentPrice} (${fullPrice} once the student price ends)`;
}

/** When reminders go, in words, for the key information and the terms. */
export function reminderWords(interval: BillingInterval, trial: boolean): string {
  const w = NOTICE_WINDOWS;
  const parts: string[] = [];
  if (trial) parts.push(`We email you ${w.trial_ending.minDays} to ${w.trial_ending.maxDays} days before your trial ends.`);
  parts.push(
    interval === "year"
      ? `We email you twice before each yearly renewal: ${w.renewal_early.minDays} to ${w.renewal_early.maxDays} days before, and again ${w.renewal_final.minDays} to ${w.renewal_final.maxDays} days before.`
      : `We email you a reminder every six months, ${w.six_monthly.minDays} to ${w.six_monthly.maxDays} days before a payment.`,
  );
  parts.push(DISCOUNT_REMINDER_WORDS);
  return parts.join(" ");
}

/** The cooling-off summary for the key information. */
export function coolingOffWords(interval: BillingInterval, trial: boolean): string {
  const first = trial
    ? "You can cancel within 14 days of your first payment, after the trial, and get back the days you have not used."
    : "You can cancel within 14 days of joining and get back the days you have not used.";
  const renewal =
    interval === "year"
      ? " The same 14 days apply again from each yearly renewal. We email you on the day it starts."
      : trial
        ? " We email you on the day the first payment is taken. Monthly renewals after that do not start a new 14 days."
        : " Monthly renewals do not start a new 14 days.";
  return `${first}${renewal} ${DISCOUNT_COOLING_OFF_WORDS}`;
}

export interface KeyInformationInput {
  /** "Monthly" or "Annual", or the two-person names. */
  planName: string;
  /** "£7.99" */
  price: string;
  interval: BillingInterval;
  /** Trial length in days, 0 for none. */
  trialDays: number;
  /** The first payment date in words, for a trial. */
  firstPaymentDate?: string | null;
  /** Who it covers, for the two-person plans. */
  covers?: string | null;
}

export interface KeyInformationRow {
  label: string;
  value: string;
}

/**
 * The key information (DMCC Act Sch 23 Part 1), together and in this order:
 * what it is, what it costs and how often, when payments start, that it
 * renews with no minimum term, price changes, how to cancel, when reminders
 * come, and the cooling-off rights. Shown in one block before payment, apart
 * from other text, with no extra click.
 */
export function keyInformationRows(i: KeyInformationInput): KeyInformationRow[] {
  const trial = i.trialDays > 0;
  const rows: KeyInformationRow[] = [
    { label: "Plan", value: `${i.planName} membership${i.covers ? `. ${i.covers}` : ""}` },
    { label: "Price", value: `${i.price} every ${i.interval}, taken automatically.` },
    {
      label: "First payment",
      value: trial ? `${i.firstPaymentDate ?? "When the trial ends"}, after a ${i.trialDays}-day trial. Nothing is taken today.` : "Today.",
    },
    { label: "How long", value: `It renews every ${i.interval} until you cancel. There is no minimum term.` },
    { label: "Price changes", value: "If the price changes, we email you at least 30 days before it applies, so you can cancel first." },
    {
      label: "To cancel",
      value: `Go to You, then Cancel membership, at any time. No further payments are taken.${trial ? " Cancel before the trial ends and you pay nothing." : ""}`,
    },
    { label: "Reminders", value: reminderWords(i.interval, trial) },
    { label: "Cooling-off", value: coolingOffWords(i.interval, trial) },
  ];
  return rows;
}

// ---------------------------------------------------------------------------
// The daily job
// ---------------------------------------------------------------------------

export type SubscriptionNoticeKind = "renewal_early" | "renewal_final" | "trial_ending" | "cooling_off" | "discount_ending" | "cooling_off_full_price";

/** A row from public.due_subscription_notices(). */
export interface DueSubscriptionNotice {
  notice: SubscriptionNoticeKind;
  subscriptionId: string;
  email: string;
  plan: string;
  /** Renewal date, trial end, the start of the paid period for cooling_off, or the full-price payment for cooling_off_full_price. */
  dueAt: string;
  amountMinor: number | null;
  currency: string | null;
}

/** What the mailer gets: everything the template needs, never a title. */
export interface SubscriptionNoticeToSend {
  notice: SubscriptionNoticeKind;
  to: string;
  subscriptionId: string;
  plan: string;
  dueAt: string;
  amountMinor: number;
  currency: string;
  dedupeKey: string;
}

export function intervalOfPlan(plan: string): BillingInterval {
  return plan === "member_year" || plan === "member_two_year" ? "year" : "month";
}

/**
 * One key per notice. renewal_final and trial_ending use the keys the
 * Stripe webhook uses (lib/stripe-webhook.ts), so a reader gets one email
 * whichever path is first.
 */
export function subscriptionNoticeDedupeKey(kind: SubscriptionNoticeKind, subscriptionId: string, dueIso: string): string {
  const day = dueIso.slice(0, 10);
  const prefix = {
    renewal_early: "renewal_early",
    renewal_final: "renewal_notice",
    trial_ending: "trial_reminder",
    cooling_off: "cooling_off_notice",
    discount_ending: "discount_ending",
    // One cooling-off notice a day per membership, whichever rule found it.
    cooling_off_full_price: "cooling_off_notice",
  }[kind];
  return `${prefix}:${subscriptionId}:${day}`;
}

/** The job's own check of the timing, so a row the SQL returned near a boundary is not sent late. */
export function noticeStillDue(row: Pick<DueSubscriptionNotice, "notice" | "dueAt">, now: Date): boolean {
  const due = new Date(row.dueAt);
  if (Number.isNaN(due.getTime())) return false;
  if (row.notice === "cooling_off" || row.notice === "cooling_off_full_price") {
    const since = now.getTime() - due.getTime();
    // The period started (it may be stamped a moment ahead of the payment), and no more than the catch-up ago.
    return since >= -DAY_MS && since <= (COOLING_OFF_NOTICE_CATCH_UP_DAYS + 1) * DAY_MS;
  }
  return insideWindow(NOTICE_WINDOWS[row.notice], due, now);
}

/** Stripe's next invoice for a membership: what will be taken and what the discounts take off it. */
export interface NextInvoice {
  amountMinor: number;
  currency: string;
  discountMinor: number;
}

/** The notices sent before a payment. Their amount is the next invoice's when it can be read. */
const BEFORE_PAYMENT: ReadonlySet<SubscriptionNoticeKind> = new Set(["renewal_early", "renewal_final", "trial_ending", "discount_ending"]);

export interface SubscriptionNoticeDeps {
  now: Date;
  due(now: Date): Promise<DueSubscriptionNotice[]>;
  send(n: SubscriptionNoticeToSend): Promise<{ status: SendStatus; reason?: string }>;
  /**
   * 0090: Stripe's next invoice for the subscription, or null when it cannot
   * be read. Optional: without it discount_ending is never sent and the other
   * notices state the last payment, as before.
   */
  nextInvoice?(subscriptionId: string): Promise<NextInvoice | null>;
  log?(code: string, detail?: string): void;
}

export interface SubscriptionNoticeRun {
  due: number;
  sent: number;
  already_sent: number;
  no_price: number;
  not_due: number;
  /** discount_ending rows whose next invoice still carries the discount: nothing ends yet. */
  still_discounted: number;
  failed: number;
}

/** Send every due notice. One failure never stops the others; the mailer releases a failed claim so the next run retries. */
export async function runSubscriptionNotices(deps: SubscriptionNoticeDeps): Promise<SubscriptionNoticeRun> {
  const run: SubscriptionNoticeRun = { due: 0, sent: 0, already_sent: 0, no_price: 0, not_due: 0, still_discounted: 0, failed: 0 };
  const rows = await deps.due(deps.now);
  run.due = rows.length;
  for (const original of rows) {
    if (!noticeStillDue(original, deps.now)) {
      run.not_due += 1;
      continue;
    }
    let row = original;
    if (BEFORE_PAYMENT.has(row.notice)) {
      let next: NextInvoice | null = null;
      try {
        next = deps.nextInvoice ? await deps.nextInvoice(row.subscriptionId) : null;
      } catch {
        next = null;
      }
      if (row.notice === "discount_ending") {
        // Sent only when Stripe confirms the next payment is at the full price.
        if (!next) {
          run.no_price += 1;
          continue;
        }
        if (next.discountMinor > 0) {
          run.still_discounted += 1;
          continue;
        }
      }
      if (next && next.amountMinor > 0 && next.currency) row = { ...row, amountMinor: next.amountMinor, currency: next.currency };
    }
    // Every notice states the price. Without one, leave it for a later run inside the window.
    if (row.amountMinor === null || row.amountMinor <= 0 || !row.currency) {
      run.no_price += 1;
      continue;
    }
    let status: SendStatus;
    let reason: string | undefined;
    try {
      const r = await deps.send({
        notice: row.notice,
        to: row.email,
        subscriptionId: row.subscriptionId,
        plan: row.plan,
        dueAt: row.dueAt,
        amountMinor: row.amountMinor,
        currency: row.currency,
        dedupeKey: subscriptionNoticeDedupeKey(row.notice, row.subscriptionId, row.dueAt),
      });
      status = r.status;
      reason = r.reason;
    } catch {
      status = "failed";
    }
    if (status === "sent" || status === "sent_test") run.sent += 1;
    else if (status === "skipped" && reason === "already_sent") run.already_sent += 1;
    else {
      run.failed += 1;
      deps.log?.("subscription_notice_send_failed", `${row.notice}:${status}`);
    }
  }
  return run;
}
