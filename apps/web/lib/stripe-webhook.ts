import type Stripe from "stripe";
import { isDeletionHold } from "@/lib/deletion-billing";
import { subscriptionStateFrom, type SubscriptionState } from "@/lib/membership";
import { coolingOffCancelApplies, type CoolingOffCancelResult, type RefundOutcome, type RefundState } from "@/lib/membership-refund";
import type { MembershipPricePointId } from "@/lib/pricing";
import { disputeInfo, type LedgerRepo } from "@/lib/money/ledger";
import { DUPLICATE_MARK, type DuplicateClosed } from "@/lib/duplicate-subscription";

/**
 * What the Stripe webhook does with an event, as a pure function over a
 * small repository interface so it can be tested with a fake and no
 * network. The route verifies the signature, builds the Supabase-backed
 * repo and calls handleStripeEvent (F-096).
 *
 * Idempotency has two layers. Here, a purchase already marked paid is not
 * granted again and one already refunded is not revoked again. In the
 * database, app.grant_purchase_entitlement and app.revoke_purchase_entitlement
 * are themselves idempotent, so a race between two deliveries still ends
 * with one entitlement and one audit row.
 *
 * Logging is ids only: event id, type, session id, purchase id. Never an
 * email, a name or a title.
 *
 * Membership (F-097) adds customer.subscription.created, .updated and
 * .deleted, invoice.paid and invoice.payment_failed. Each subscription event
 * reads the subscription fresh from Stripe when it can (so delivery order
 * does not matter), upserts public.subscriptions through
 * app.upsert_subscription, and that function brings the membership
 * entitlement into line. Older observations are ignored in SQL, so a
 * repeated or late event changes nothing. Invoices are recorded by id with
 * amounts only. A failed renewal asks the route to send the payment_failed
 * email, which never names a title (F-098).
 *
 * Renewal reminders (UK DMCC Act subscription regime, expected January
 * 2027): invoice.upcoming for an annual membership asks the route to send
 * renewal_notice, with the renewal date, the amount and how to cancel, and
 * never a title. Each reminder carries a dedupe key made of the subscription
 * id and the renewal date. The route's mailer claims that key in
 * public.email_claims (migration 0010) before it sends, so a repeated or
 * replayed event sends nothing new, and releases it if the send fails so a
 * retry can go out. Monthly memberships get the six-monthly
 * membership_terms_reminder from a daily job instead
 * (lib/membership-reminders.ts, migration 0011), not from this webhook.
 *
 * Trial reminders (13.5): customer.subscription.trial_will_end, which Stripe
 * raises three days before a trial ends, asks the route to send
 * trial_reminder with the date of the first payment, the amount and how to
 * cancel, once per subscription and trial end. invoice.upcoming is skipped
 * for a trialing subscription so the first payment is announced once.
 * The first paid invoice of a trial (for nothing) asks for the day-zero
 * email instead of a receipt (14.20).
 *
 * Cooling-off cancel (docs/legal/refund-policy.md section 2): when
 * customer.subscription.updated shows a member asked to cancel (through the
 * portal: cancel_at_period_end turned true, or a cancel_at set) within 14
 * days of the membership starting, the repo ends the subscription now and
 * refunds the unused days pro rata, once per invoice
 * (lib/membership-refund.ts, shared with the deletion job). After 14 days
 * nothing extra happens: it simply stops renewing. A Stripe error throws, so
 * the route answers 500 and Stripe retries; the retry reads the
 * subscription fresh, so nothing is refunded or cancelled twice.
 *
 * Cancellation emails: the cooling-off cancel asks the route to send
 * `cancellation` with cancelMode immediate and the refund, once per
 * subscription. An ordinary cancel at period end (or a cancel_at date) asks
 * for `cancellation` with cancelMode period_end and the end date, once per
 * subscription and end date. Both are claimed in public.email_claims. Only
 * customer.subscription.updated on a subscription that is still running
 * does this. Account deletion cancels in Stripe at once, which arrives as
 * customer.subscription.deleted on an ended subscription, so it never sends
 * a cancellation email: account_deleted already says the membership ended.
 *
 * Royalty ledger (F-100, migration 0021), when the route passes a ledger
 * repo: a paid single purchase writes its receipt and sale line, a paid
 * membership invoice writes its pool receipt, charge.refunded records every
 * refund Stripe holds for the payment (so a console refund and a dashboard
 * refund both land once), and charge.dispute.created and .closed (won)
 * reverse and restore the author's share. All idempotent in SQL.
 *
 * Confirmation emails (0031 mail gaps), returned in outcome.mail for the
 * route to send through lib/purchase-email.ts. None names a title.
 *  - purchase_lifetime when a single purchase is paid, once per purchase
 *    (purchase:<purchase id>).
 *  - purchase_membership on the first paid membership invoice
 *    (billing_reason subscription_create), once per subscription
 *    (purchase_membership:<sub id>). Organisation subscriptions are not
 *    membership plans and send nothing here.
 *  - refund_confirmed on charge.refunded for a single purchase, once per
 *    Stripe refund (refund:<re_ id>), the same key the refund console
 *    claims (0027, lib/support-mail.ts). Whichever claims first sends;
 *    the other is skipped, so a console refund sends one email and a
 *    dashboard refund now sends one too.
 * Each key is claimed in public.email_claims (0010) before the send and
 * released if the send fails.
 *
 * Review of 21 November 2026, when the route passes a money repo (0075):
 *  - M9. One live membership per reader. When the database refuses a second
 *    live subscription, the other one is read fresh from Stripe. If that one
 *    has ended, it is recorded and this one is kept. If both are live, this
 *    one is cancelled in Stripe, its latest payment is refunded in full, and
 *    it is stored as cancelled. Nothing throws, so Stripe does not retry for
 *    ever, and staff get an alert.
 *  - M10. charge.dispute.created suspends what the payment gave and
 *    charge.dispute.closed gives it back when won (or when an enquiry closes
 *    with no chargeback). Lost: a workbook stays closed and a membership is
 *    ended in Stripe. Every dispute event raises an ops alert.
 *  - L7. refund.failed, or charge.refund.updated with status failed: a
 *    workbook a full refund closed is opened again, and staff are alerted.
 * Each is safe to deliver twice and in any order: the SQL functions keep one
 * row per dispute and change nothing on a repeat, and every Stripe write
 * carries an idempotency key or checks what is already there.
 */

export type PurchaseStatus = "pending" | "paid" | "refunded" | "failed";

export interface PurchaseRef {
  id: string;
  status: PurchaseStatus;
  /** The buyer, when the repo reads it. Used only to find the sign-in address. */
  userId?: string | null;
  /** The white-label site the sale was made on (0083), null for the Akana site. Undefined when the repo does not read it. */
  saleTenantId?: string | null;
}

/** Where a reader email goes: the sign-in address and first name. */
export interface ReaderContact {
  email: string;
  name: string | null;
}

/** One refund Stripe holds for a payment, as the refund email needs it. */
export interface RefundSummary {
  id: string;
  amountMinor: number;
  currency: string;
  status: string | null;
}

export interface GrantDetails {
  paymentIntentId: string | null;
  subscriptionId: string | null;
  amountMinor: number | null;
  taxMinor: number | null;
  currency: string | null;
}

export interface PurchaseRepo {
  findBySessionId(sessionId: string): Promise<PurchaseRef | null>;
  findByPaymentIntentId(paymentIntentId: string): Promise<PurchaseRef | null>;
  /** app.grant_purchase_entitlement */
  grant(purchaseId: string, details: GrantDetails): Promise<void>;
  /** app.revoke_purchase_entitlement */
  revoke(purchaseId: string, reason: string): Promise<void>;
  markFailed(purchaseId: string): Promise<void>;
  /** The reader's sign-in address and name. Optional: without it the address Stripe holds is used. */
  readerContact?(userId: string): Promise<ReaderContact | null>;
  /** Every refund Stripe holds for a payment. Optional: without it no refund email is asked for. */
  listRefunds?(paymentIntentId: string): Promise<RefundSummary[]>;
  /**
   * MO-03: public.purchase_mark_duplicate (0079). The purchase kept when this
   * paid purchase is a second one of the same title, else null. Optional.
   */
  markDuplicate?(purchaseId: string): Promise<string | null>;
  /** MO-03: refund a duplicate purchase in full in Stripe, once. Optional. */
  refundDuplicate?(purchaseId: string, paymentIntentId: string): Promise<"refunded" | "already_refunded">;
  /**
   * RX2-5: public.tenant_sale_open (0084). Is checkout still open on the site
   * a sale was made on? Without it a tenant sale is never granted.
   */
  tenantSaleOpen?(saleTenantId: string): Promise<boolean>;
  /**
   * RX2-5: refund the payment (or cancel the membership and refund its
   * invoice) in Stripe, once, then close the purchase as refunded without a
   * grant (public.purchase_refuse_tenant_sale). Throws on any error.
   */
  refuseTenantSale?(purchaseId: string, s: { mode: string; paymentIntentId: string | null; subscriptionId: string | null }): Promise<void>;
}

export type WebhookAction =
  | "granted"
  | "already_paid"
  | "awaiting_payment"
  | "marked_failed"
  | "revoked"
  | "already_refunded"
  | "partial_refund_kept"
  | "purchase_not_found"
  | "subscription_applied"
  | "subscription_unchanged"
  | "subscription_stale"
  | "subscription_unlinked"
  | "invoice_recorded"
  | "invoice_unchanged"
  | "invoice_unlinked"
  | "renewal_reminder"
  | "renewal_reminder_not_needed"
  | "renewal_reminder_no_address"
  | "trial_reminder"
  | "trial_reminder_not_needed"
  | "trial_reminder_no_address"
  | "cooling_off_cancelled"
  | "dispute_recorded"
  | "dispute_lost"
  | "subscription_duplicate_closed"
  | "refund_failed_restored"
  | "refund_failed_flagged"
  | "purchase_duplicate_refunded"
  | "sale_tenant_mismatch"
  | "tenant_sale_refused"
  | "ignored";

export type SubscriptionUpsertResult = "applied" | "unchanged" | "stale" | "unlinked" | "duplicate_closed";
export type InvoiceRecordResult = "recorded" | "unchanged" | "unlinked";

export interface InvoiceRecord {
  invoiceId: string;
  subscriptionId: string;
  status: "paid" | "failed";
  currency: string;
  amountMinor: number;
  taxMinor: number;
  billingReason: string | null;
  periodStart: string | null;
  periodEnd: string | null;
  at: string;
  /** What the discounts took off this invoice, in minor units (0090: discounted periods). */
  discountMinor?: number;
}

export interface MembershipRepo {
  /** app.upsert_subscription. Also syncs the membership entitlement. */
  upsertSubscription(state: SubscriptionState): Promise<SubscriptionUpsertResult>;
  /** app.sync_membership_entitlement, for a checkout that completed before any subscription state was readable. */
  syncMembership(userId: string, tenantId: string): Promise<void>;
  /** app.record_subscription_invoice */
  recordInvoice(record: InvoiceRecord): Promise<InvoiceRecordResult>;
  /**
   * The subscription as Stripe has it now, or null when it cannot be read.
   * Optional: without it the event's own copy is used, dated by event.created.
   */
  retrieveSubscription?(subscriptionId: string): Promise<Stripe.Subscription | null>;
  /** The customer's email from Stripe, for an upcoming invoice that does not carry one. Optional. */
  customerEmail?(customerId: string): Promise<string | null>;
  /**
   * End a membership now and refund the unused days, for a cancel asked
   * within 14 days of the start (lib/membership-refund.ts). Optional: without
   * it a portal cancel only stops the renewal. Throws on a Stripe error.
   * fullPriceFrom (0090): when the first full-price payment after a lower
   * price was taken, which opens a new 14 days.
   */
  cancelInCoolingOff?(subscriptionId: string, requestedAt: Date, fullPriceFrom?: Date | null): Promise<CoolingOffCancelResult>;
  /** 0090: subscriptions.full_price_from, or null. Optional: without it only the first period and yearly renewals count. */
  fullPriceFrom?(subscriptionId: string): Promise<Date | null>;
  /**
   * M9: the Stripe ids of the other live subscriptions on record for the
   * reader this one belongs to. Optional: without it a refused second
   * subscription throws as before.
   */
  otherLiveSubscriptions?(state: SubscriptionState): Promise<string[]>;
  /**
   * M9: cancel a duplicate subscription in Stripe and refund its latest
   * payment in full (lib/duplicate-subscription.ts). Safe to repeat.
   */
  closeDuplicate?(subscriptionId: string): Promise<DuplicateClosed>;
}

/** What public.dispute_open and public.dispute_close answer (0075). */
export interface DisputeResult {
  /** gift and bundle (0079, MO-10): recorded by the conversion webhook when the dispute opened. */
  kind: "workbook" | "membership" | "unmatched" | "gift" | "bundle";
  status: "open" | "won" | "lost";
  changed: boolean;
  /** The Stripe subscription, for a membership payment. */
  subscriptionId: string | null;
}

/** The money side of the review fixes (0075). All of it is safe to repeat. */
export interface MoneyRepo {
  /** public.dispute_open: suspend what the payment gave. */
  openDispute(disputeId: string, paymentIntentId: string): Promise<DisputeResult>;
  /** public.dispute_close: give it back when won, keep it closed when lost. */
  closeDispute(disputeId: string, paymentIntentId: string, outcome: "won" | "lost"): Promise<DisputeResult>;
  /** End a membership in Stripe after a lost dispute, with no refund. Does nothing once it has ended. */
  endMembership(subscriptionId: string): Promise<void>;
  /** What Stripe still holds as refunded on a payment: refunds that went or are going. Throws when Stripe cannot be read. */
  refundedMinor(paymentIntentId: string): Promise<number>;
  /** public.restore_after_failed_refund */
  restoreAfterFailedRefund(paymentIntentId: string, refundId: string, stillRefundedMinor: number): Promise<"none" | "unchanged" | "still_refunded" | "disputed" | "restored">;
}

/** An alert for staff, raised by the route through lib/ops-alerts.ts. Codes only, never a name or an amount. */
export interface OpsNotice {
  kind: "webhook_failure" | "payout_failure";
  source: string;
  code: string;
}

export const DISPUTE_ALERT_SOURCE = "api/stripe/webhook/dispute";
export const REFUND_FAILED_ALERT_SOURCE = "api/stripe/webhook/refund-failed";
export const DUPLICATE_ALERT_SOURCE = "api/stripe/webhook/duplicate-subscription";
export const DUPLICATE_PURCHASE_ALERT_SOURCE = "api/stripe/webhook/duplicate-purchase";
export const SALE_TENANT_ALERT_SOURCE = "api/stripe/webhook/sale-tenant";
export const TENANT_SALE_REFUSED_ALERT_SOURCE = "api/stripe/webhook/tenant-sale-closed";

/** An email the route should send. Never carries a title; the template has no title prop (F-098). */
export interface PaymentFailedNotice {
  template: "payment_failed";
  to: string;
  invoiceId: string;
  amountMinor: number | null;
  currency: string | null;
  /** One email per failed invoice. */
  dedupeKey: string;
}

/**
 * Confirms a cancel. Never carries a title. immediate: the cooling-off cancel
 * ended it today, with the refund when one was made. period_end: it stops
 * renewing and access runs to endsAt.
 */
export interface CancellationNotice {
  template: "cancellation";
  to: string;
  subscriptionId: string;
  cancelMode: "immediate" | "period_end";
  /** ISO timestamp access ends, for period_end. */
  endsAt: string | null;
  refundAmountMinor: number | null;
  refundCurrency: string | null;
  refundState: RefundState | null;
  /** cancellation:<sub id>:immediate, or cancellation:<sub id>:period_end:<yyyy-mm-dd>. */
  dedupeKey: string;
}

/** The reminder before an annual renewal. Never carries a title. */
export interface RenewalNotice {
  template: "renewal_notice";
  to: string;
  subscriptionId: string;
  /** ISO timestamp of the renewal. */
  renewsAt: string;
  amountMinor: number | null;
  currency: string | null;
  /** One reminder per subscription and renewal date: renewal_notice:<sub id>:<yyyy-mm-dd>. */
  dedupeKey: string;
}

/**
 * The reminder before a trial converts (13.5). Sent on
 * customer.subscription.trial_will_end, which Stripe raises three days before
 * the trial ends. States the first payment date, the amount and how to
 * cancel. Never carries a title.
 */
export interface TrialReminderNotice {
  template: "trial_reminder";
  to: string;
  subscriptionId: string;
  plan: MembershipPricePointId;
  /** ISO timestamp of the first payment (the trial's end). */
  trialEndsAt: string;
  amountMinor: number | null;
  currency: string | null;
  /** One reminder per subscription and trial end: trial_reminder:<sub id>:<yyyy-mm-dd>. */
  dedupeKey: string;
}

export type MembershipNotice = PaymentFailedNotice | RenewalNotice | CancellationNotice | TrialReminderNotice;

/** Fields every confirmation email carries. Never a title. */
interface ReaderMailBase {
  to: string;
  name: string | null;
  userId: string | null;
  dedupeKey: string;
}

/** A single purchase is paid: purchase_lifetime, once per purchase. */
export interface PurchaseConfirmedNotice extends ReaderMailBase {
  template: "purchase_lifetime";
  purchaseId: string;
  amountMinor: number;
  currency: string;
}

/** The first membership invoice is paid: purchase_membership, once per subscription. */
export interface MembershipConfirmedNotice extends ReaderMailBase {
  template: "purchase_membership";
  /**
   * Set when the membership starts with a trial. The first invoice is then
   * for nothing, so the email is the day-zero email (14.20): the first week's
   * plan and the dates, not a receipt. nextPaymentAt is the trial's end, and
   * amountMinor is 0.
   */
  trial?: boolean;
  subscriptionId: string;
  plan: MembershipPricePointId;
  amountMinor: number;
  currency: string;
  /** ISO timestamp of the next payment. */
  nextPaymentAt: string;
}

/** A refund of a single purchase: refund_confirmed, once per Stripe refund. */
export interface RefundConfirmedNotice extends ReaderMailBase {
  template: "refund_confirmed";
  refundId: string;
  amountMinor: number;
  currency: string;
  accessEnded: boolean;
}

export type ReaderMailNotice = PurchaseConfirmedNotice | MembershipConfirmedNotice | RefundConfirmedNotice;

/** The dedupe keys, in one place so the refund console and the webhook agree. */
export const purchaseMailKey = (purchaseId: string) => `purchase:${purchaseId}`;
export const membershipMailKey = (subscriptionId: string) => `purchase_membership:${subscriptionId}`;
export const refundMailKey = (refundId: string) => `refund:${refundId}`;

export interface WebhookOutcome {
  eventId: string;
  type: string;
  action: WebhookAction;
  purchaseId: string | null;
  /** Set for subscription and invoice events. */
  subscriptionId?: string | null;
  /** Set when the route should send an email. */
  notify?: MembershipNotice;
  /** Confirmation emails the route should send (purchase, membership, refund). */
  mail?: ReaderMailNotice[];
  /** Alerts the route should raise for staff (0075). */
  alerts?: OpsNotice[];
}

export async function handleStripeEvent(
  event: Stripe.Event,
  repo: PurchaseRepo,
  membership?: MembershipRepo,
  ledger?: LedgerRepo,
  money?: MoneyRepo,
): Promise<WebhookOutcome> {
  const base = { eventId: event.id, type: event.type };
  // Not every event type here is in the Stripe types for the pinned API version.
  const type = event.type as string;
  if (type === "refund.failed" || type === "charge.refund.updated") {
    return refundFailed(event, base, ledger, money);
  }

  switch (event.type) {
    case "checkout.session.completed":
    case "checkout.session.async_payment_succeeded": {
      const session = event.data.object;
      // completed fires for delayed methods before the money arrives; the
      // async_payment_succeeded event follows when it does.
      if (session.payment_status === "unpaid") return { ...base, action: "awaiting_payment", purchaseId: null };
      const purchase = await repo.findBySessionId(session.id);
      if (!purchase) return { ...base, action: "purchase_not_found", purchaseId: null };
      if (purchase.status === "refunded") return { ...base, action: "already_refunded", purchaseId: purchase.id };
      // Tenant checkout (0083): the site in the metadata Akana wrote must be the purchase row's.
      if (saleTenantMismatch(session, purchase)) return { ...base, action: "sale_tenant_mismatch", purchaseId: purchase.id, alerts: [saleTenantAlert()] };
      // RX2-5: a tenant sale completed after its site was suspended or its
      // checkout switched off is refunded, never granted. Without the check
      // (a repo that cannot ask) it is not granted either, and staff are told.
      if (purchase.saleTenantId && purchase.status !== "paid") {
        const open = repo.tenantSaleOpen ? await repo.tenantSaleOpen(purchase.saleTenantId) : false;
        if (!open) {
          if (repo.refuseTenantSale) {
            await repo.refuseTenantSale(purchase.id, { mode: session.mode, paymentIntentId: idOf(session.payment_intent), subscriptionId: idOf(session.subscription) });
          }
          return { ...base, action: "tenant_sale_refused", purchaseId: purchase.id, alerts: [{ kind: "webhook_failure", source: TENANT_SALE_REFUSED_ALERT_SOURCE, code: repo.refuseTenantSale ? "tenant_sale_refunded" : "tenant_sale_not_granted" }] };
        }
      }
      const already = purchase.status === "paid";
      if (!already) await repo.grant(purchase.id, grantDetailsFrom(session));
      // A membership: bring the subscription mirror and the entitlement into
      // line now, so the reader is not waiting on customer.subscription.created.
      if (session.mode === "subscription" && membership) await settleMembershipCheckout(session, event, membership);
      // F-100: the sale's receipt and royalty line. Memberships reach the
      // ledger through invoice.paid instead.
      if (ledger && session.mode === "payment") await ledger.recordSale(purchase.id, idOf(session.payment_intent), event.livemode);
      const pi = session.mode === "payment" ? idOf(session.payment_intent) : null;
      // MO-11: a refund can arrive before this event, when no purchase carried
      // the payment yet. Look again now the sale is recorded.
      if (pi) {
        const early = await refundedBeforeSale(pi, session, purchase, repo, ledger, event.livemode);
        if (early) return { ...base, ...early };
      }
      // MO-03: a second paid purchase of a title the reader already holds is
      // refunded in full and staff are told, like a second membership (M9).
      if (pi && repo.markDuplicate && repo.refundDuplicate) {
        const kept = await repo.markDuplicate(purchase.id);
        if (kept) {
          await repo.refundDuplicate(purchase.id, pi);
          return {
            ...base,
            action: "purchase_duplicate_refunded",
            purchaseId: purchase.id,
            alerts: [{ kind: "webhook_failure", source: DUPLICATE_PURCHASE_ALERT_SOURCE, code: "duplicate_purchase_refunded" }],
          };
        }
      }
      const outcome: WebhookOutcome = { ...base, action: already ? "already_paid" : "granted", purchaseId: purchase.id };
      // The purchase email. Asked for on a replay too: the claim keeps it to one.
      if (session.mode === "payment") {
        const notice = await purchaseConfirmed(session, purchase, repo);
        if (notice) outcome.mail = [notice];
      }
      return outcome;
    }

    case "checkout.session.async_payment_failed": {
      const session = event.data.object;
      const purchase = await repo.findBySessionId(session.id);
      if (!purchase) return { ...base, action: "purchase_not_found", purchaseId: null };
      if (purchase.status !== "pending") return { ...base, action: "ignored", purchaseId: purchase.id };
      await repo.markFailed(purchase.id);
      return { ...base, action: "marked_failed", purchaseId: purchase.id };
    }

    case "charge.refunded": {
      const charge = event.data.object;
      const pi = idOf(charge.payment_intent);
      if (!pi) return { ...base, action: "purchase_not_found", purchaseId: null };
      // F-100: record every refund on this payment in the ledger first,
      // purchase or membership, whoever started it.
      if (ledger) await ledger.syncRefunds(pi, event.livemode);
      const purchase = await repo.findByPaymentIntentId(pi);
      if (!purchase) return { ...base, action: "purchase_not_found", purchaseId: null };
      // A partial refund (the pro rata promise, F-096) leaves access in place.
      // Only a full refund closes the gate.
      const full = charge.amount_refunded >= charge.amount;
      let action: WebhookAction;
      if (purchase.status === "refunded") action = "already_refunded";
      else if (!full) action = "partial_refund_kept";
      else {
        await repo.revoke(purchase.id, "charge.refunded");
        action = "revoked";
      }
      const outcome: WebhookOutcome = { ...base, action, purchaseId: purchase.id };
      // Even when the purchase was already refunded (the console got there
      // first): the claim on refund:<re_ id> decides who sends.
      const mail = await refundsConfirmed(pi, purchase, full, charge.receipt_email ?? charge.billing_details?.email ?? null, repo);
      if (mail.length) outcome.mail = mail;
      return outcome;
    }

    case "customer.subscription.created":
    case "customer.subscription.updated":
    case "customer.subscription.deleted": {
      if (!membership) return { ...base, action: "ignored", purchaseId: null };
      const sub = event.data.object;
      const fresh = await upsertFresh(sub.id, sub, event, membership);
      const fullPriceFrom = event.type === "customer.subscription.updated" && fresh && membership.fullPriceFrom ? await membership.fullPriceFrom(sub.id) : null;
      if (event.type === "customer.subscription.updated" && fresh && membership.cancelInCoolingOff && cancelRequestedInCoolingOff(fresh.sub, event, fullPriceFrom)) {
        const requestedAt = new Date((fresh.sub.canceled_at ?? event.created) * 1000);
        const done = await membership.cancelInCoolingOff(sub.id, requestedAt, fullPriceFrom);
        if (done.status === "cancelled") {
          const outcome: WebhookOutcome = { ...base, action: "cooling_off_cancelled", purchaseId: null, subscriptionId: sub.id };
          const to = await subscriberEmail(fresh.sub, membership);
          if (to) outcome.notify = immediateCancellation(sub.id, to, done.refund);
          return outcome;
        }
      }
      const outcome: WebhookOutcome = { ...base, action: fresh ? `subscription_${fresh.result}` : "ignored", purchaseId: null, subscriptionId: sub.id };
      if (fresh?.result === "duplicate_closed") return { ...outcome, alerts: [duplicateAlert()] };
      if (event.type === "customer.subscription.updated" && fresh && cancelAtPeriodEndRequested(fresh.sub)) {
        const to = await subscriberEmail(fresh.sub, membership);
        if (to) outcome.notify = periodEndCancellation(sub.id, to, fresh.state.cancelAt ?? fresh.state.currentPeriodEnd);
      }
      return outcome;
    }

    case "customer.subscription.trial_will_end": {
      if (!membership) return { ...base, action: "ignored", purchaseId: null };
      const sub = event.data.object;
      const fresh = await upsertFresh(sub.id, sub, event, membership);
      const outcome = { ...base, purchaseId: null, subscriptionId: sub.id };
      if (fresh?.result === "duplicate_closed") return { ...outcome, action: "subscription_duplicate_closed", alerts: [duplicateAlert()] };
      const state = fresh?.state ?? null;
      // Nothing will be charged if the member has already cancelled or the trial is over.
      if (!fresh || !state || state.status !== "trialing" || state.cancelAtPeriodEnd || state.cancelAt) {
        return { ...outcome, action: "trial_reminder_not_needed" };
      }
      const trialEndsAt = isoOf(fresh.sub.trial_end) ?? state.currentPeriodEnd;
      if (!trialEndsAt || (state.plan !== "member_month" && state.plan !== "member_year")) return { ...outcome, action: "ignored" };
      const to = await subscriberEmail(fresh.sub, membership);
      if (!to) return { ...outcome, action: "trial_reminder_no_address" };
      const price = fresh.sub.items?.data?.[0]?.price;
      return {
        ...outcome,
        action: "trial_reminder",
        notify: {
          template: "trial_reminder",
          to,
          subscriptionId: sub.id,
          plan: state.plan,
          trialEndsAt,
          amountMinor: typeof price?.unit_amount === "number" ? price.unit_amount : null,
          currency: price?.currency ? price.currency.toUpperCase() : null,
          dedupeKey: trialReminderDedupeKey(sub.id, trialEndsAt),
        },
      };
    }

    case "invoice.paid":
    case "invoice.payment_failed": {
      if (!membership) return { ...base, action: "ignored", purchaseId: null };
      const invoice = event.data.object;
      const subscriptionId = invoiceSubscriptionId(invoice);
      if (!subscriptionId || !invoice.id) return { ...base, action: "ignored", purchaseId: null };
      const failed = event.type === "invoice.payment_failed";
      // Refresh the subscription first so the invoice has a row to hang on.
      const fresh = await upsertFresh(subscriptionId, null, event, membership);
      // M9: a payment that lands on a duplicate already closed is refunded too, whatever order the events came in.
      const duplicate = fresh?.result === "duplicate_closed" || fresh?.sub.cancellation_details?.comment === DUPLICATE_MARK;
      if (duplicate && !failed && fresh?.result !== "duplicate_closed" && membership.closeDuplicate) await membership.closeDuplicate(subscriptionId);
      const recorded = await membership.recordInvoice({
        invoiceId: invoice.id,
        subscriptionId,
        status: failed ? "failed" : "paid",
        currency: (invoice.currency ?? "gbp").toUpperCase(),
        amountMinor: failed ? (invoice.amount_due ?? 0) : (invoice.amount_paid ?? 0),
        taxMinor: (invoice.total_taxes ?? []).reduce((sum, t) => sum + (t.amount ?? 0), 0),
        billingReason: invoice.billing_reason ?? null,
        periodStart: isoOf(invoice.period_start),
        periodEnd: isoOf(invoice.period_end),
        at: new Date(event.created * 1000).toISOString(),
        discountMinor: invoiceDiscountMinor(invoice),
      });
      // F-100: membership money waits in the pool month.
      if (ledger && !failed && recorded !== "unlinked") await ledger.recordMembership(invoice.id, event.livemode);
      const outcome: WebhookOutcome = { ...base, action: `invoice_${recorded}`, purchaseId: null, subscriptionId };
      // A duplicate was closed and refunded: no welcome and no payment chase for it.
      if (duplicate) return fresh?.result === "duplicate_closed" ? { ...outcome, alerts: [duplicateAlert()] } : outcome;
      // The membership email, on the first paid invoice only.
      if (!failed && recorded !== "unlinked" && invoice.billing_reason === "subscription_create") {
        const notice = await membershipConfirmed(invoice, subscriptionId, fresh?.state ?? null, repo);
        if (notice) outcome.mail = [notice];
      }
      // One email per failed invoice. The first payment fails on Stripe's own
      // page during checkout, so there is nothing to tell the reader by email.
      if (failed && recorded === "recorded" && invoice.customer_email && invoice.billing_reason !== "subscription_create") {
        outcome.notify = {
          template: "payment_failed",
          to: invoice.customer_email,
          invoiceId: invoice.id,
          amountMinor: invoice.amount_due ?? null,
          currency: invoice.currency ? invoice.currency.toUpperCase() : null,
          dedupeKey: `payment_failed:${invoice.id}`,
        };
      }
      return outcome;
    }

    case "invoice.upcoming": {
      if (!membership) return { ...base, action: "ignored", purchaseId: null };
      const invoice = event.data.object;
      const subscriptionId = invoiceSubscriptionId(invoice);
      if (!subscriptionId) return { ...base, action: "ignored", purchaseId: null };
      const fresh = await upsertFresh(subscriptionId, null, event, membership);
      const state = fresh?.state ?? null;
      const outcome = { ...base, purchaseId: null, subscriptionId };
      if (fresh?.result === "duplicate_closed") return { ...outcome, action: "subscription_duplicate_closed", alerts: [duplicateAlert()] };

      const plan = state?.plan ?? planFromInvoiceLines(invoice);
      // Monthly members get the six-monthly terms reminder from the daily
      // job (lib/membership-reminders.ts), not a notice before each renewal.
      // Annual members, one person or two, get a notice before each renewal.
      if (plan !== "member_year" && plan !== "member_two_year") return { ...outcome, action: "renewal_reminder_not_needed" };
      // Nothing will renew: the reader has already cancelled, or the
      // subscription is not in good standing.
      if (state && (state.cancelAtPeriodEnd || !(state.status === "active" || state.status === "trialing"))) {
        return { ...outcome, action: "renewal_reminder_not_needed" };
      }
      // A trial's reminder comes from customer.subscription.trial_will_end, so
      // the first payment is not announced twice.
      if (state?.status === "trialing") return { ...outcome, action: "renewal_reminder_not_needed" };
      const renewsAt = renewalDateOf(invoice, state);
      if (!renewsAt) return { ...outcome, action: "ignored" };

      const customerId = idOf(invoice.customer as string | { id: string } | null);
      let to = invoice.customer_email ?? null;
      if (!to && customerId && membership.customerEmail) to = await membership.customerEmail(customerId);
      if (!to) return { ...outcome, action: "renewal_reminder_no_address" };

      return {
        ...outcome,
        action: "renewal_reminder",
        notify: {
          template: "renewal_notice",
          to,
          subscriptionId,
          renewsAt,
          amountMinor: typeof invoice.amount_due === "number" ? invoice.amount_due : null,
          currency: invoice.currency ? invoice.currency.toUpperCase() : null,
          dedupeKey: renewalDedupeKey(subscriptionId, renewsAt),
        },
      };
    }

    case "charge.dispute.created":
    case "charge.dispute.closed": {
      if (!ledger && !money) return { ...base, action: "ignored", purchaseId: null };
      const dispute = event.data.object;
      const pi = idOf(dispute.payment_intent);
      const info = disputeInfo(dispute);
      const created = event.type === "charge.dispute.created";
      // Won, or an enquiry that closed with no chargeback: the money stayed, so what it gave comes back.
      const won = dispute.status === "won" || dispute.status === "warning_closed";
      const lost = dispute.status === "lost";
      // A close with any other status (Stripe has none today) changes nothing.
      if (!created && !won && !lost) return { ...base, action: "ignored", purchaseId: null };

      // M10: access first, so a ledger problem never leaves a disputed payment open.
      let result: DisputeResult | null = null;
      if (money && pi) {
        result = created ? await money.openDispute(dispute.id, pi) : await money.closeDispute(dispute.id, pi, won ? "won" : "lost");
        // Lost on a membership payment: the bank took the money back, so the membership ends.
        if (lost && !created && result.kind === "membership" && result.subscriptionId) await money.endMembership(result.subscriptionId);
      }
      // F-100: the author's share is reversed on the dispute and restored on a win.
      let ledgered = false;
      if (ledger && info && (created || won)) {
        await ledger.recordDispute(created ? "dispute" : "dispute_reversal", info, event.livemode);
        ledgered = true;
      }
      if (!money) return { ...base, action: ledgered ? "dispute_recorded" : "ignored", purchaseId: null };
      const code = `${created ? "dispute_opened" : won ? "dispute_won" : "dispute_lost"}_${result?.kind ?? "unmatched"}`;
      return {
        ...base,
        action: !created && lost ? "dispute_lost" : "dispute_recorded",
        purchaseId: null,
        subscriptionId: result?.subscriptionId ?? null,
        alerts: [{ kind: "webhook_failure", source: DISPUTE_ALERT_SOURCE, code }],
      };
    }

    default:
      return { ...base, action: "ignored", purchaseId: null };
  }
}

/**
 * MO-11. Refunds Stripe already holds for a payment whose sale has just been
 * recorded. They reach the ledger now; a full refund closes access and the
 * reader gets the refund email, not a purchase receipt. Null when nothing
 * was refunded, so the sale goes on as normal. A partial refund keeps access;
 * it reaches the ledger here, and its email is not sent (a known gap, listed).
 */
async function refundedBeforeSale(
  pi: string,
  session: Stripe.Checkout.Session,
  purchase: PurchaseRef,
  repo: PurchaseRepo,
  ledger: LedgerRepo | undefined,
  livemode: boolean,
): Promise<Omit<WebhookOutcome, "eventId" | "type"> | null> {
  if (!repo.listRefunds || typeof session.amount_total !== "number") return null;
  const refunds = (await repo.listRefunds(pi)).filter((r) => (r.status === "succeeded" || r.status === "pending") && r.amountMinor > 0);
  if (!refunds.length) return null;
  if (ledger) await ledger.syncRefunds(pi, livemode);
  const refunded = refunds.reduce((sum, r) => sum + r.amountMinor, 0);
  const full = refunded >= session.amount_total;
  if (!full) return null;
  await repo.revoke(purchase.id, "charge.refunded");
  const mail = await refundsConfirmed(pi, purchase, true, session.customer_details?.email ?? session.customer_email ?? null, repo);
  return { action: "revoked", purchaseId: purchase.id, ...(mail.length ? { mail } : {}) };
}

/**
 * Tenant checkout (0083, docs/TENANT_CHECKOUT.md). Fulfilment trusts no
 * tenant: the grant reads the purchase row only. This check compares the
 * site Akana wrote into the session metadata (sale_tenant_id) with the site
 * on the purchase row found by the session id. Both absent: a sale on the
 * Akana site, unchanged. Anything else that differs (one side only, or two
 * different sites, or a repo that did not read the column) is not granted,
 * and staff are alerted so the payment can be refunded.
 */
export function saleTenantMismatch(session: Pick<Stripe.Checkout.Session, "metadata">, purchase: Pick<PurchaseRef, "saleTenantId">): boolean {
  const raw = session.metadata?.sale_tenant_id;
  const fromSession = typeof raw === "string" && raw !== "" ? raw.toLowerCase() : null;
  if (purchase.saleTenantId === undefined) return fromSession !== null;
  const fromRow = purchase.saleTenantId ? purchase.saleTenantId.toLowerCase() : null;
  return fromSession !== fromRow;
}

function saleTenantAlert(): OpsNotice {
  return { kind: "webhook_failure", source: SALE_TENANT_ALERT_SOURCE, code: "sale_tenant_mismatch" };
}

function duplicateAlert(): OpsNotice {
  return { kind: "webhook_failure", source: DUPLICATE_ALERT_SOURCE, code: "duplicate_closed_and_refunded" };
}

/**
 * L7: a refund did not reach the reader. refund.failed carries the refund;
 * charge.refund.updated carries it too and is used only when its status is
 * failed, so either event (or both, in any order) ends in the same place.
 * A workbook a full refund closed is opened again, unless Stripe still holds
 * the price as refunded or a dispute is open. Staff are alerted every time:
 * the reader is owed money, and the ledger line for the refund needs a look.
 */
async function refundFailed(
  event: Stripe.Event,
  base: { eventId: string; type: string },
  ledger: LedgerRepo | undefined,
  money: MoneyRepo | undefined,
): Promise<WebhookOutcome> {
  const refund = event.data.object as unknown as Pick<Stripe.Refund, "id" | "status" | "payment_intent">;
  if (!money || refund?.status !== "failed" || typeof refund.id !== "string") return { ...base, action: "ignored", purchaseId: null };
  const pi = idOf(refund.payment_intent);
  let restored = "none";
  if (pi) {
    const still = await money.refundedMinor(pi);
    restored = await money.restoreAfterFailedRefund(pi, refund.id, still);
    // Any other refund on the payment that did go is kept in step.
    if (ledger) await ledger.syncRefunds(pi, event.livemode);
  }
  return {
    ...base,
    action: restored === "restored" ? "refund_failed_restored" : "refund_failed_flagged",
    purchaseId: null,
    alerts: [{ kind: "webhook_failure", source: REFUND_FAILED_ALERT_SOURCE, code: `refund_failed_${restored}` }],
  };
}

/**
 * True when a live subscription carries a cancel request made within 14
 * days of the membership starting. The request time is canceled_at, which
 * Stripe sets when the cancel is asked for, else the event's own time.
 */
export function cancelRequestedInCoolingOff(sub: Stripe.Subscription, event: Pick<Stripe.Event, "created">, fullPriceFrom: Date | null = null): boolean {
  if (sub.status !== "active" && sub.status !== "trialing") return false;
  // PO-04: the deletion request set this end, not the reader. It stays undoable for 7 days.
  if (isDeletionHold(sub)) return false;
  if (!sub.cancel_at_period_end && !sub.cancel_at) return false;
  if (typeof sub.start_date !== "number") return false;
  const requestedAt = new Date((sub.canceled_at ?? event.created) * 1000);
  // A cancel in the trial just stops the subscription at the trial's end.
  // One rule, shared with the cancel page (M11).
  return coolingOffCancelApplies(sub, requestedAt, fullPriceFrom);
}

/**
 * True when a subscription that is still running is set to stop: cancel at
 * period end, or a cancel_at date. An ended subscription (a cooling-off
 * cancel or account deletion) is false.
 */
export function cancelAtPeriodEndRequested(sub: Pick<Stripe.Subscription, "status" | "cancel_at_period_end" | "cancel_at"> & Partial<Pick<Stripe.Subscription, "metadata">>): boolean {
  if (sub.status !== "active" && sub.status !== "trialing" && sub.status !== "past_due") return false;
  // PO-04: a deletion hold is not a cancel the reader asked for, so no "your membership will end" email.
  if (isDeletionHold(sub)) return false;
  return Boolean(sub.cancel_at_period_end || sub.cancel_at);
}

/** The cancellation email for a cooling-off cancel, once per subscription. */
export function immediateCancellation(subscriptionId: string, to: string, refund: RefundOutcome): CancellationNotice {
  const made = (refund.status === "refunded" || refund.status === "already_refunded") && typeof refund.amountMinor === "number" && refund.amountMinor > 0;
  return {
    template: "cancellation",
    to,
    subscriptionId,
    cancelMode: "immediate",
    endsAt: null,
    refundAmountMinor: made ? refund.amountMinor! : null,
    refundCurrency: made ? (refund.currency ?? null) : null,
    refundState: made ? (refund.refundState ?? "pending") : null,
    dedupeKey: `cancellation:${subscriptionId}:immediate`,
  };
}

/** The cancellation email for a cancel at period end, once per subscription and end date. */
export function periodEndCancellation(subscriptionId: string, to: string, endsAt: string | null): CancellationNotice {
  return {
    template: "cancellation",
    to,
    subscriptionId,
    cancelMode: "period_end",
    endsAt,
    refundAmountMinor: null,
    refundCurrency: null,
    refundState: null,
    dedupeKey: `cancellation:${subscriptionId}:period_end:${endsAt ? endsAt.slice(0, 10) : "open"}`,
  };
}

/** The sign-in address when the repo can read it, else the one Stripe holds. */
async function contactFor(userId: string | null, fallback: string | null | undefined, repo: PurchaseRepo): Promise<ReaderContact | null> {
  if (userId && repo.readerContact) {
    const c = await repo.readerContact(userId);
    if (c?.email) return c;
  }
  return fallback ? { email: fallback, name: null } : null;
}

/** purchase_lifetime for a paid single purchase, or null when there is no address or amount. */
async function purchaseConfirmed(session: Stripe.Checkout.Session, purchase: PurchaseRef, repo: PurchaseRepo): Promise<PurchaseConfirmedNotice | null> {
  if (typeof session.amount_total !== "number" || !session.currency) return null;
  const meta = (session.metadata ?? {}) as Record<string, string | undefined>;
  const userId = purchase.userId ?? meta.user_id ?? null;
  const who = await contactFor(userId, session.customer_details?.email ?? session.customer_email, repo);
  if (!who) return null;
  return {
    template: "purchase_lifetime",
    to: who.email,
    name: who.name,
    userId,
    purchaseId: purchase.id,
    amountMinor: session.amount_total,
    currency: session.currency.toUpperCase(),
    dedupeKey: purchaseMailKey(purchase.id),
  };
}

/** purchase_membership for the first paid invoice of a reader membership, or null. */
async function membershipConfirmed(
  invoice: Stripe.Invoice,
  subscriptionId: string,
  state: SubscriptionState | null,
  repo: PurchaseRepo,
): Promise<MembershipConfirmedNotice | null> {
  const plan = state?.plan ?? planFromInvoiceLines(invoice);
  if (plan !== "member_month" && plan !== "member_year" && plan !== "member_two_month" && plan !== "member_two_year") return null;
  const nextPaymentAt = state?.currentPeriodEnd ?? isoOf(invoice.lines?.data?.find((l) => l.period?.end)?.period?.end);
  if (!nextPaymentAt || typeof invoice.amount_paid !== "number" || !invoice.currency) return null;
  const userId = state?.userId ?? null;
  const who = await contactFor(userId, invoice.customer_email, repo);
  if (!who) return null;
  return {
    template: "purchase_membership",
    to: who.email,
    name: who.name,
    userId,
    subscriptionId,
    plan,
    amountMinor: invoice.amount_paid,
    currency: invoice.currency.toUpperCase(),
    nextPaymentAt,
    ...(state?.status === "trialing" ? { trial: true } : {}),
    dedupeKey: membershipMailKey(subscriptionId),
  };
}

/** refund_confirmed for every refund on a single purchase's payment that has gone or is going. */
async function refundsConfirmed(
  paymentIntentId: string,
  purchase: PurchaseRef,
  full: boolean,
  fallbackEmail: string | null,
  repo: PurchaseRepo,
): Promise<RefundConfirmedNotice[]> {
  if (!repo.listRefunds) return [];
  const refunds = (await repo.listRefunds(paymentIntentId)).filter((r) => (r.status === "succeeded" || r.status === "pending") && r.amountMinor > 0);
  if (!refunds.length) return [];
  const who = await contactFor(purchase.userId ?? null, fallbackEmail, repo);
  if (!who) return [];
  return refunds.map((r) => ({
    template: "refund_confirmed",
    to: who.email,
    name: who.name,
    userId: purchase.userId ?? null,
    refundId: r.id,
    amountMinor: r.amountMinor,
    currency: r.currency.toUpperCase(),
    accessEnded: full,
    dedupeKey: refundMailKey(r.id),
  }));
}

/** The address to tell: the customer's email from Stripe, when the repo can read it. */
async function subscriberEmail(sub: Stripe.Subscription, membership: MembershipRepo): Promise<string | null> {
  const customer = sub.customer as string | { id: string; email?: string | null; deleted?: boolean } | null;
  if (customer && typeof customer === "object" && !customer.deleted && customer.email) return customer.email;
  const id = idOf(customer);
  return id && membership.customerEmail ? membership.customerEmail(id) : null;
}

/** The dedupe key for one trial reminder: the subscription and the day the trial ends (UTC). */
/** 0090: what the discounts took off an invoice, in minor units. 0 when none. */
export function invoiceDiscountMinor(invoice: Pick<Stripe.Invoice, "total_discount_amounts">): number {
  return (invoice.total_discount_amounts ?? []).reduce((sum, d) => sum + (typeof d.amount === "number" && d.amount > 0 ? d.amount : 0), 0);
}

export function trialReminderDedupeKey(subscriptionId: string, trialEndsAt: string): string {
  return `trial_reminder:${subscriptionId}:${trialEndsAt.slice(0, 10)}`;
}

/** The dedupe key for one renewal reminder: the subscription and the renewal day (UTC). */
export function renewalDedupeKey(subscriptionId: string, renewsAt: string): string {
  return `renewal_notice:${subscriptionId}:${renewsAt.slice(0, 10)}`;
}

/**
 * When the upcoming invoice renews the membership. The subscription's
 * current period end is the renewal; without it, the start of the first
 * line's period, then Stripe's next payment attempt.
 */
function renewalDateOf(invoice: Stripe.Invoice, state: SubscriptionState | null): string | null {
  if (state?.currentPeriodEnd) return state.currentPeriodEnd;
  const line = invoice.lines?.data?.find((l) => l.period?.start);
  return isoOf(line?.period?.start) ?? isoOf(invoice.next_payment_attempt);
}

/** The plan from the length of the first line's period, when the subscription could not be read. */
function planFromInvoiceLines(invoice: Stripe.Invoice): MembershipPricePointId | null {
  const period = invoice.lines?.data?.find((l) => l.period?.start && l.period?.end)?.period;
  if (!period) return null;
  const days = (period.end - period.start) / 86_400;
  if (days >= 300) return "member_year";
  if (days >= 25 && days <= 35) return "member_month";
  return null;
}

/**
 * Thrown by a MembershipRepo when two deliveries for a new subscription race
 * to insert the same row and the database answers 23505 (unique violation).
 * The row now exists, so one more attempt takes the update path.
 */
export class SubscriptionInsertRaceError extends Error {
  constructor(message = "upsert_subscription failed: 23505") {
    super(message);
    this.name = "SubscriptionInsertRaceError";
  }
}

/**
 * Thrown by a MembershipRepo when the database refuses a second live
 * subscription for one reader and tenant (subscriptions_one_live_idx, 0075).
 */
export class DuplicateLiveSubscriptionError extends Error {
  constructor(message = "upsert_subscription failed: second live subscription") {
    super(message);
    this.name = "DuplicateLiveSubscriptionError";
  }
}

async function upsertTolerantOfRace(membership: MembershipRepo, state: SubscriptionState): Promise<SubscriptionUpsertResult> {
  try {
    return await membership.upsertSubscription(state);
  } catch (err) {
    if (!(err instanceof SubscriptionInsertRaceError)) throw err;
    // The other delivery won the insert. Try once more; any second failure still surfaces and alerts.
    return membership.upsertSubscription(state);
  }
}

/**
 * M9: the database refused this subscription because the reader already has
 * a live one. Events can arrive out of order, so the one on record is read
 * fresh first: if it has ended in Stripe it is recorded as ended and this
 * one is kept. Only when the other is live in Stripe too is this one a
 * duplicate: it is cancelled there, its latest payment refunded, and the
 * cancelled state stored. When the other cannot be read the error stands, so
 * Stripe retries later and nothing is cancelled on a guess.
 */
async function settleDuplicate(
  membership: MembershipRepo,
  state: SubscriptionState,
  error: DuplicateLiveSubscriptionError,
): Promise<{ result: SubscriptionUpsertResult; state: SubscriptionState; sub: Stripe.Subscription | null }> {
  if (!membership.otherLiveSubscriptions || !membership.closeDuplicate || !membership.retrieveSubscription) throw error;
  const others = (await membership.otherLiveSubscriptions(state)).filter((id) => id !== state.subscriptionId);
  if (others.length === 0) throw error;
  let stillLive = 0;
  for (const id of others) {
    const other = await membership.retrieveSubscription(id);
    if (!other) throw error;
    const otherState = subscriptionStateFrom(other, new Date(), { user_id: state.userId, tenant_id: state.tenantId });
    if (!otherState) throw error;
    if (LIVE_STATUSES.has(otherState.status)) stillLive += 1;
    else await upsertTolerantOfRace(membership, otherState);
  }
  if (stillLive === 0) {
    // The earlier membership had ended; its event was late. This one is the reader's membership.
    return { result: await upsertTolerantOfRace(membership, { ...state, observedAt: new Date().toISOString() }), state, sub: null };
  }
  const closed = await membership.closeDuplicate(state.subscriptionId);
  const closedState = subscriptionStateFrom(closed.subscription, new Date(), { user_id: state.userId, tenant_id: state.tenantId });
  if (!closedState || LIVE_STATUSES.has(closedState.status)) throw new Error("duplicate subscription still live after cancel");
  await upsertTolerantOfRace(membership, closedState);
  return { result: "duplicate_closed", state: closedState, sub: closed.subscription };
}

/** The statuses the one-live index covers (0075). */
const LIVE_STATUSES = new Set(["trialing", "active", "past_due"]);

/**
 * Read the subscription fresh when the repo can, else use the event's copy
 * dated by event.created. Returns null when there is nothing storable.
 */
async function upsertFresh(
  subscriptionId: string,
  fromEvent: Stripe.Subscription | null,
  event: Stripe.Event,
  membership: MembershipRepo,
  fallbackMeta?: { user_id?: string | null; tenant_id?: string | null } | null,
): Promise<{ result: SubscriptionUpsertResult; state: SubscriptionState; sub: Stripe.Subscription } | null> {
  let sub: Stripe.Subscription | null = null;
  let observedAt = new Date(event.created * 1000);
  if (membership.retrieveSubscription) {
    const fresh = await membership.retrieveSubscription(subscriptionId);
    if (fresh) {
      sub = fresh;
      observedAt = new Date();
    }
  }
  sub ??= fromEvent;
  if (!sub) return null;
  const state = subscriptionStateFrom(sub, observedAt, fallbackMeta);
  if (!state) return null;
  try {
    return { result: await upsertTolerantOfRace(membership, state), state, sub };
  } catch (err) {
    if (!(err instanceof DuplicateLiveSubscriptionError)) throw err;
    const settled = await settleDuplicate(membership, state, err);
    return { result: settled.result, state: settled.state, sub: settled.sub ?? sub };
  }
}

async function settleMembershipCheckout(session: Stripe.Checkout.Session, event: Stripe.Event, membership: MembershipRepo): Promise<void> {
  const subscriptionId = idOf(session.subscription);
  const meta = (session.metadata ?? {}) as Record<string, string | undefined>;
  const result = subscriptionId ? await upsertFresh(subscriptionId, null, event, membership, meta) : null;
  if (result === null && meta.user_id && meta.tenant_id) await membership.syncMembership(meta.user_id, meta.tenant_id);
}

function invoiceSubscriptionId(invoice: Stripe.Invoice): string | null {
  const details = invoice.parent?.subscription_details;
  return details ? idOf(details.subscription as string | { id: string } | null) : null;
}

function isoOf(seconds: number | null | undefined): string | null {
  return typeof seconds === "number" && Number.isFinite(seconds) ? new Date(seconds * 1000).toISOString() : null;
}

function grantDetailsFrom(session: Stripe.Checkout.Session): GrantDetails {
  return {
    paymentIntentId: idOf(session.payment_intent),
    subscriptionId: idOf(session.subscription),
    amountMinor: session.amount_total ?? null,
    taxMinor: session.total_details?.amount_tax ?? null,
    currency: session.currency ? session.currency.toUpperCase() : null,
  };
}

function idOf(ref: string | { id: string } | null | undefined): string | null {
  if (!ref) return null;
  return typeof ref === "string" ? ref : ref.id;
}
