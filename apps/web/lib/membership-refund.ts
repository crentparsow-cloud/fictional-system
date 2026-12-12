import type Stripe from "stripe";

/**
 * The cooling-off refund for a membership that ends early (F-097, F-025),
 * shared by the two places that end one: the webhook, when a member cancels
 * through the Stripe portal inside the window, and the account deletion job.
 * docs/legal/refund-policy.md section 2 is the rule this follows.
 *
 * When the window opens (coolingOffWindow, the one rule every path uses):
 *   * First period: when the membership starts (the subscription's
 *     start_date, which is when the first invoice was paid).
 *   * After a trial: at the first payment, the day the trial ended
 *     (coolingOffOpensAt, isFirstPaymentAfterTrial). The DMCC regime gives a
 *     new cooling-off period when a trial converts to paid.
 *   * Renewal of a yearly plan: at the start of the renewed year, when the
 *     renewal is charged. This is the renewal cooling-off the DMCC Act
 *     subscription regime adds for contracts of a year or more.
 *   * Renewal of a monthly plan: no window, so no refund. Cancelling simply
 *     stops the next renewal.
 *
 * How long it runs (MO-05): to the end of the 14th day after the day the
 * window opened, on the UK calendar (Europe/London), as the Consumer
 * Contracts Regulations 2013 count it (regulation 30). Not 14 times 24
 * hours: a member who joined at 09:00 on 1 December may cancel until
 * midnight at the end of 15 December, across a clock change too. This is
 * the reading the reader terms and refund policy state (legal board, 11
 * December 2026; K2 in docs/compliance/legal-corrections.md).
 *
 * The amount: amount paid times unused whole days over days in the period,
 * rounded down to the penny.
 *
 * Once per invoice: before refunding, the payment's existing refunds are
 * read, and one already made for this invoice (metadata akana_refund_invoice)
 * means nothing more is refunded. The create call also carries an
 * idempotency key per invoice, so two runs racing within Stripe's 24 hours
 * still make one refund.
 */

export const COOLING_OFF_DAYS = 14;
const DAY_MS = 86_400_000;
const LONDON = "Europe/London";

/** The calendar day in London that an instant falls on. */
function londonDay(at: Date): { y: number; m: number; d: number } {
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone: LONDON, year: "numeric", month: "numeric", day: "numeric" }).formatToParts(at);
  const n = (t: string) => Number(parts.find((p) => p.type === t)?.value);
  return { y: n("year"), m: n("month"), d: n("day") };
}

/** London's offset from UTC at an instant, in milliseconds (0 in winter, one hour in summer). */
function londonOffsetMs(at: Date): number {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: LONDON,
    hourCycle: "h23",
    year: "numeric",
    month: "numeric",
    day: "numeric",
    hour: "numeric",
    minute: "numeric",
    second: "numeric",
  }).formatToParts(at);
  const n = (t: string) => Number(parts.find((p) => p.type === t)?.value);
  const wall = Date.UTC(n("year"), n("month") - 1, n("day"), n("hour"), n("minute"), n("second"));
  return wall - Math.floor(at.getTime() / 1000) * 1000;
}

/** Midnight at the start of a London calendar day. The clocks change at 01:00 UTC, so midnight is never skipped or doubled. */
function londonMidnight(y: number, m: number, d: number): Date {
  const utcMidnight = Date.UTC(y, m - 1, d);
  return new Date(utcMidnight - londonOffsetMs(new Date(utcMidnight)));
}

/**
 * The moment the cooling-off period ends: midnight in London at the end of
 * the 14th day after the day it opened. A request before this moment is in
 * time.
 */
export function coolingOffEndsAt(windowFrom: Date): Date {
  const { y, m, d } = londonDay(windowFrom);
  return londonMidnight(y, m, d + COOLING_OFF_DAYS + 1);
}

export interface ProRataInput {
  /** What the invoice took, in minor units. */
  amountPaid: number;
  /** When the cooling-off window opened. */
  windowFrom: Date;
  /** When the reader asked to end the membership. Defaults to now. */
  requestedAt?: Date;
  periodStart: Date;
  periodEnd: Date;
  now: Date;
}

export type ProRata =
  | { due: true; amountMinor: number; unusedDays: number; periodDays: number }
  | { due: false; reason: "outside_cooling_off" | "nothing_unused" };

/** True when the request falls in the cooling-off period that opened at windowFrom (to the end of its 14th day, London time). */
export function inCoolingOff(windowFrom: Date, requestedAt: Date): boolean {
  return requestedAt.getTime() >= windowFrom.getTime() && requestedAt.getTime() < coolingOffEndsAt(windowFrom).getTime();
}

/**
 * When the first-period cooling-off window opens (DMCC: cooling-off after a
 * trial converts). Without a trial it is the membership's start. With a trial
 * it is the day the trial ends and the first payment is taken, so a member
 * who is charged on day 14 still has 14 days to cancel for a refund. During
 * the trial the window has not opened yet, so nothing is refundable (nothing
 * has been paid).
 */
export function coolingOffOpensAt(sub: Pick<Stripe.Subscription, "start_date" | "trial_end">): Date {
  const start = sub.start_date * 1000;
  const trialEnd = typeof sub.trial_end === "number" ? sub.trial_end * 1000 : 0;
  return new Date(Math.max(start, trialEnd));
}

/** What decides the cooling-off window, from a Stripe subscription or the stored row. */
export interface CoolingOffFacts {
  status: string;
  /** When the membership started, in Unix seconds. */
  startSeconds: number;
  trialEndSeconds: number | null;
  /** A yearly plan: each renewal opens a new window (DMCC renewal cooling-off). */
  yearly: boolean;
  /** Start of the period paid for now, in Unix seconds, when known. */
  periodStartSeconds: number | null;
  /**
   * 0090: when the first full-price payment after a lower price (student
   * price, a code, a friend's invitation) was taken, in Unix seconds. That
   * payment is a relevant renewal under the subscription regime and opens a
   * new 14 days. Null when there was none or it is not known.
   */
  fullPriceFromSeconds?: number | null;
}

export type CoolingOffBasis = "start" | "after_trial" | "renewal" | "full_price";

/** More than a day after the window first opened: the current period is a renewal, not the first period. */
const RENEWAL_GAP_S = 86_400;

/**
 * The one rule (M11, MO-06): when the cooling-off window that covers a
 * request opened, and why. Null in a trial, when nothing has been paid.
 * The first period opens at coolingOffOpensAt; a yearly plan that has
 * renewed opens again at the start of the renewed year. A monthly renewal
 * opens nothing, so its window is still the first one, long closed.
 */
export function coolingOffWindow(f: CoolingOffFacts, at: Date): { opensAt: Date; basis: CoolingOffBasis } | null {
  if (inTrial({ status: f.status as Stripe.Subscription.Status, trial_end: f.trialEndSeconds }, at)) return null;
  const first = Math.max(f.startSeconds, f.trialEndSeconds ?? 0);
  const yearlyRenewal =
    f.yearly && f.periodStartSeconds !== null && f.periodStartSeconds > first + RENEWAL_GAP_S && f.periodStartSeconds * 1000 <= at.getTime() ? f.periodStartSeconds : null;
  // 0090: the first full-price payment after a lower price, when it is the latest window to open.
  const full = f.fullPriceFromSeconds ?? null;
  if (full !== null && full > first + RENEWAL_GAP_S && full * 1000 <= at.getTime() && (yearlyRenewal === null || full > yearlyRenewal)) {
    return { opensAt: new Date(full * 1000), basis: "full_price" };
  }
  if (yearlyRenewal !== null) {
    return { opensAt: new Date(yearlyRenewal * 1000), basis: "renewal" };
  }
  const afterTrial = f.trialEndSeconds !== null && f.trialEndSeconds > f.startSeconds;
  return { opensAt: new Date(first * 1000), basis: afterTrial ? "after_trial" : "start" };
}

/** The facts from a Stripe subscription: the plan's interval and the current period from its first item. */
export function coolingOffFactsOf(sub: Pick<Stripe.Subscription, "status" | "start_date" | "trial_end"> & { items?: Stripe.Subscription["items"] }): CoolingOffFacts {
  const item = sub.items?.data?.[0] as (Stripe.SubscriptionItem & { current_period_start?: number }) | undefined;
  return {
    status: sub.status,
    startSeconds: sub.start_date,
    trialEndSeconds: typeof sub.trial_end === "number" ? sub.trial_end : null,
    yearly: item?.price?.recurring?.interval === "year",
    periodStartSeconds: typeof item?.current_period_start === "number" ? item.current_period_start : null,
  };
}

/**
 * The one rule for a cancel asked at a given moment (M11): true when the
 * membership ends now with a pro rata refund, false when it simply stops
 * renewing. In the trial nothing has been paid, so it is false. After that
 * it is true while coolingOffWindow's window is open, which for a yearly
 * plan includes the 14 days after each renewal. The webhook, the cancel
 * that runs the refund and the cancel page all ask this rule, so the page
 * never promises something else.
 */
export function coolingOffCancelApplies(
  sub: Pick<Stripe.Subscription, "status" | "start_date" | "trial_end"> & { items?: Stripe.Subscription["items"] },
  requestedAt: Date,
  fullPriceFrom: Date | null = null,
): boolean {
  const w = coolingOffWindow({ ...coolingOffFactsOf(sub), fullPriceFromSeconds: fullPriceFrom ? Math.floor(fullPriceFrom.getTime() / 1000) : null }, requestedAt);
  return w !== null && inCoolingOff(w.opensAt, requestedAt);
}

/** The subscription row as the cancel page reads it (migration 0075 stores started_at and trial_end). */
export interface CoolingOffRow {
  status: string;
  /** subscriptions.started_at, else the row's created_at for a row written before 0075. */
  startedAt: string | null;
  trialEnd: string | null;
  createdAt: string;
  /** subscriptions.plan: a yearly plan has a window after each renewal. */
  plan?: string | null;
  /** subscriptions.current_period_end: the current year started a year before it. */
  currentPeriodEnd?: string | null;
  /** subscriptions.full_price_from (0090): the first full-price payment after a lower price. */
  fullPriceFrom?: string | null;
}

const YEARLY_PLANS = new Set(["member_year", "member_two_year"]);

/**
 * coolingOffCancelApplies over the stored row. afterTrial says the window is
 * counted from the first payment after a trial, and renewal that it is the
 * window after a yearly renewal, so the page can say which.
 */
export function coolingOffForRow(row: CoolingOffRow, at: Date): { applies: boolean; afterTrial: boolean; renewal?: true; fullPrice?: true } {
  const seconds = (iso: string | null | undefined) => (iso && Number.isFinite(Date.parse(iso)) ? Math.floor(Date.parse(iso) / 1000) : null);
  const start = seconds(row.startedAt) ?? seconds(row.createdAt);
  if (start === null) return { applies: false, afterTrial: false };
  const trialEnd = seconds(row.trialEnd);
  const yearly = YEARLY_PLANS.has(row.plan ?? "");
  const end = row.currentPeriodEnd ? new Date(row.currentPeriodEnd) : null;
  let periodStart: number | null = null;
  if (yearly && end && Number.isFinite(end.getTime())) {
    const s = new Date(end.getTime());
    s.setUTCFullYear(s.getUTCFullYear() - 1);
    periodStart = Math.floor(s.getTime() / 1000);
  }
  const w = coolingOffWindow({ status: row.status, startSeconds: start, trialEndSeconds: trialEnd, yearly, periodStartSeconds: periodStart, fullPriceFromSeconds: seconds(row.fullPriceFrom) }, at);
  const applies = w !== null && inCoolingOff(w.opensAt, at);
  return {
    applies,
    afterTrial: trialEnd !== null && trialEnd > start,
    ...(w?.basis === "renewal" ? { renewal: true as const } : {}),
    ...(w?.basis === "full_price" ? { fullPrice: true as const } : {}),
  };
}

/**
 * True when an invoice is the first payment after a trial: its period starts
 * at the trial's end. That payment opens the cooling-off window like a first
 * payment does, whatever its billing reason says.
 */
export function isFirstPaymentAfterTrial(sub: Pick<Stripe.Subscription, "trial_end">, periodStartSeconds: number): boolean {
  return typeof sub.trial_end === "number" && Math.abs(periodStartSeconds - sub.trial_end) <= 3600;
}

/**
 * 0090: true when a paid renewal carries no discount and the paid invoice
 * before it did: the first payment at the full price after a lower price.
 * Under the subscription regime that payment opens a new 14 days.
 */
export function isFirstFullPriceAfterDiscount(
  latest: Pick<Stripe.Invoice, "billing_reason" | "total_discount_amounts"> | undefined,
  previous: Pick<Stripe.Invoice, "total_discount_amounts"> | undefined,
): boolean {
  if (!latest || !previous || latest.billing_reason !== "subscription_cycle") return false;
  const off = (i: Pick<Stripe.Invoice, "total_discount_amounts">) => (i.total_discount_amounts ?? []).reduce((n, d) => n + (typeof d.amount === "number" && d.amount > 0 ? d.amount : 0), 0);
  return off(latest) === 0 && off(previous) > 0;
}

/**
 * True while the subscription is in its trial, whatever else the object
 * carries. Nothing has been paid, so there is nothing to refund and nothing
 * to end early: a cancel in the trial stops the subscription at the trial's
 * end (cancel_at_period_end) and the reader keeps access until then.
 */
export function inTrial(sub: Pick<Stripe.Subscription, "status" | "trial_end">, at: Date): boolean {
  if (sub.status === "trialing") return true;
  return typeof sub.trial_end === "number" && sub.trial_end * 1000 > at.getTime();
}

export function proRataRefund(i: ProRataInput): ProRata {
  if (!inCoolingOff(i.windowFrom, i.requestedAt ?? i.now)) return { due: false, reason: "outside_cooling_off" };
  const periodDays = Math.round((i.periodEnd.getTime() - i.periodStart.getTime()) / DAY_MS);
  if (!(i.amountPaid > 0) || periodDays <= 0) return { due: false, reason: "nothing_unused" };
  const unusedDays = Math.min(periodDays, Math.max(0, Math.floor((i.periodEnd.getTime() - i.now.getTime()) / DAY_MS)));
  const amountMinor = Math.floor((i.amountPaid * unusedDays) / periodDays);
  if (amountMinor <= 0) return { due: false, reason: "nothing_unused" };
  return { due: true, amountMinor, unusedDays, periodDays };
}

/** Where a refund stands, in the words the cancellation email uses. */
export type RefundState = "pending" | "succeeded" | "failed";

/** What a refund attempt did. Ids are never part of it. */
export type RefundOutcome =
  | { status: "refunded"; amountMinor: number; currency: string; refundState?: RefundState }
  | { status: "already_refunded"; amountMinor?: number; currency?: string; refundState?: RefundState }
  | { status: "not_due"; reason: "no_paid_invoice" | "outside_cooling_off" | "nothing_unused" | "no_payment" };

/** The slice of the Stripe client the refund uses, so a fake can stand in for it. */
export interface StripeRefundApi {
  subscriptions: Pick<Stripe["subscriptions"], "retrieve">;
  invoices: Pick<Stripe["invoices"], "list">;
  invoicePayments: Pick<Stripe["invoicePayments"], "list">;
  refunds: Pick<Stripe["refunds"], "create" | "list">;
}

export type RefundReason = "account_deletion" | "cooling_off_cancel";

const DAY_S = 86_400;

/** The plan's interval, from the subscription item, else from the length of the paid period. */
function isYearly(sub: Stripe.Subscription, period: { start: number; end: number }): boolean {
  const interval = sub.items?.data?.[0]?.price?.recurring?.interval;
  if (interval) return interval === "year";
  return period.end - period.start >= 300 * DAY_S;
}

/**
 * Refund the unused part of the latest paid membership invoice when the
 * cooling-off window covers it. Throws on a Stripe error.
 */
export async function refundCoolingOff(
  api: StripeRefundApi,
  subscriptionId: string,
  opts: { now: Date; requestedAt?: Date; reason: RefundReason; subscription?: Stripe.Subscription },
): Promise<RefundOutcome> {
  const sub = opts.subscription ?? (await api.subscriptions.retrieve(subscriptionId));
  if (inTrial(sub, opts.requestedAt ?? opts.now)) return { status: "not_due", reason: "outside_cooling_off" };
  // Two: the latest, and the one before it to see whether a lower price has just ended (0090).
  const list = await api.invoices.list({ subscription: subscriptionId, status: "paid", limit: 2 });
  const invoice = list.data[0];
  const paidAt = invoice?.status_transitions?.paid_at;
  if (!invoice?.id || typeof paidAt !== "number") return { status: "not_due", reason: "no_paid_invoice" };

  // The subscription line's period is the paid-for period; the invoice's own
  // period_start and period_end describe the period before it.
  const line = invoice.lines?.data?.find((l) => l.period?.start && l.period?.end);
  const period = line?.period ?? { start: invoice.period_start, end: invoice.period_end };

  // First period: the window opens when the membership starts. Yearly
  // renewal: it opens at the start of the renewed year, as coolingOffWindow
  // has it, so the page, the webhook and the refund agree (MO-06). Monthly
  // renewal: no window.
  let windowFrom: number | null;
  if (invoice.billing_reason === "subscription_create") windowFrom = sub.start_date ?? paidAt;
  else if (isFirstPaymentAfterTrial(sub, period.start)) windowFrom = paidAt;
  else if (isYearly(sub, period)) windowFrom = period.start;
  else if (isFirstFullPriceAfterDiscount(invoice, list.data[1])) windowFrom = paidAt;
  else windowFrom = null;
  if (windowFrom === null) return { status: "not_due", reason: "outside_cooling_off" };

  const r = proRataRefund({
    amountPaid: invoice.amount_paid,
    windowFrom: new Date(windowFrom * 1000),
    requestedAt: opts.requestedAt,
    periodStart: new Date(period.start * 1000),
    periodEnd: new Date(period.end * 1000),
    now: opts.now,
  });
  if (!r.due) return { status: "not_due", reason: r.reason };

  const payments = await api.invoicePayments.list({ invoice: invoice.id, status: "paid", limit: 1 });
  const payment = payments.data[0]?.payment;
  const paymentIntent = refOf(payment?.payment_intent);
  const charge = refOf(payment?.charge);
  if (!paymentIntent && !charge) return { status: "not_due", reason: "no_payment" };
  const target = paymentIntent ? { payment_intent: paymentIntent } : { charge: charge! };

  // Once per invoice, whichever path got there first.
  const existing = await api.refunds.list({ ...target, limit: 100 });
  const earlier = existing.data.find((x) => x.metadata?.akana_refund_invoice === invoice.id && x.status !== "failed" && x.status !== "canceled");
  if (earlier) {
    // The amount and state go to the cancellation email when a retry gets here.
    return typeof earlier.amount === "number"
      ? { status: "already_refunded", amountMinor: earlier.amount, currency: (earlier.currency ?? invoice.currency).toUpperCase(), refundState: refundStateOf(earlier.status) }
      : { status: "already_refunded" };
  }

  const created = await api.refunds.create(
    {
      ...target,
      amount: r.amountMinor,
      reason: "requested_by_customer",
      metadata: { akana_reason: opts.reason, akana_refund_invoice: invoice.id, unused_days: String(r.unusedDays), period_days: String(r.periodDays) },
    },
    { idempotencyKey: `akana-cooling-off-refund-${invoice.id}` },
  );
  return { status: "refunded", amountMinor: r.amountMinor, currency: invoice.currency.toUpperCase(), refundState: refundStateOf(created?.status) };
}

/** Stripe's refund status as pending, succeeded or failed. */
export function refundStateOf(status: string | null | undefined): RefundState {
  if (status === "succeeded") return "succeeded";
  if (status === "failed" || status === "canceled") return "failed";
  return "pending";
}

export type CoolingOffCancelResult =
  | { status: "cancelled"; refund: RefundOutcome }
  | { status: "not_requested" | "outside_cooling_off" | "already_ended" };

export interface StripeCoolingOffApi extends StripeRefundApi {
  subscriptions: Pick<Stripe["subscriptions"], "retrieve" | "cancel">;
}

const ENDED = new Set(["canceled", "incomplete_expired"]);

/**
 * A member asked through the portal to cancel within 14 days of the
 * membership starting: end it now and refund the unused days. Reads the
 * subscription fresh, so a repeated or late webhook does nothing once it
 * has ended. Refunds first, then cancels: if the cancel fails the webhook
 * is retried, the refund is not repeated and the cancel is tried again.
 * Throws on a Stripe error.
 */
export async function cancelInCoolingOff(
  api: StripeCoolingOffApi,
  subscriptionId: string,
  opts: { now: Date; requestedAt: Date; fullPriceFrom?: Date | null },
): Promise<CoolingOffCancelResult> {
  const sub = await api.subscriptions.retrieve(subscriptionId);
  if (ENDED.has(sub.status)) return { status: "already_ended" };
  if (!sub.cancel_at_period_end && !sub.cancel_at) return { status: "not_requested" };
  if (!coolingOffCancelApplies(sub, opts.requestedAt, opts.fullPriceFrom ?? null)) return { status: "outside_cooling_off" };

  const refund = await refundCoolingOff(api, subscriptionId, { now: opts.now, requestedAt: opts.requestedAt, reason: "cooling_off_cancel", subscription: sub });
  const ended = await api.subscriptions.cancel(subscriptionId, { invoice_now: false, prorate: false });
  if (!ENDED.has(ended.status)) throw new Error(`subscription still ${ended.status}`);
  return { status: "cancelled", refund };
}

/** A Stripe error's code or type, or "unknown". Never the message, which can carry ids. */
export function errorCode(err: unknown): string {
  const e = err as { code?: unknown; type?: unknown } | null;
  if (e && typeof e.code === "string" && /^[a-z0-9_]{1,64}$/.test(e.code)) return e.code;
  if (e && typeof e.type === "string" && /^[A-Za-z0-9_]{1,64}$/.test(e.type)) return e.type;
  return "unknown";
}

function refOf(ref: string | { id: string } | null | undefined): string | null {
  if (!ref) return null;
  return typeof ref === "string" ? ref : ref.id;
}
