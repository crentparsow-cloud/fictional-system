import type Stripe from "stripe";
import { errorCode } from "@/lib/membership-refund";

/**
 * Billing stops when a reader asks to delete their account (review finding
 * PO-04, migration 0080). The privacy notice says so, and before this a
 * monthly renewal inside the 7-day undo was still charged.
 *
 *   1. holdBilling, in the request action: every live membership is set to
 *      end at the period end in Stripe, so nothing renews. The update carries
 *      the metadata key below and an idempotency key per request, so a double
 *      submit makes one change. Each one set is recorded in
 *      deletion_billing_holds. A membership the reader had already set to end
 *      is left alone and not recorded.
 *   2. releaseBilling, in the cancel action: only the memberships step 1 set
 *      are put back to renew. One that has ended since is just marked done.
 *   3. refundInvoiceRemainder, in the deletion job: a membership invoice paid
 *      on or after the request (a payment Stripe retried, or a hold that
 *      failed) is refunded in full, less anything already refunded on it.
 *
 * The webhook leaves a subscription carrying the hold key alone: no
 * cooling-off cancel and no "your membership will end" email
 * (lib/stripe-webhook.ts). The reader asked for deletion, not a cancel, and
 * can still change their mind.
 *
 * Ids are never logged, only Stripe error codes.
 */

/** The metadata key a held subscription carries: the deletion request id. */
export const DELETION_HOLD_KEY = "akana_deletion_hold";

const LIVE = new Set(["active", "trialing", "past_due"]);

export interface MirrorSubscription {
  stripe_subscription_id: string;
  status: string;
  cancel_at_period_end: boolean | null;
}

export interface DeletionRequestRef {
  id: string;
  requestedAt: string;
}

export type SubscriptionsUpdateApi = Pick<Stripe["subscriptions"], "update">;

export interface HoldDeps {
  stripe: SubscriptionsUpdateApi;
  /** public.deletion_billing_hold_record() */
  record(subscriptionId: string): Promise<void>;
  log?(code: string, reason: string): void;
}

/** The memberships the request should hold: live, and not already set to end. */
export function subscriptionsToHold(rows: readonly MirrorSubscription[]): string[] {
  return [...new Set(rows.filter((r) => LIVE.has(r.status) && !r.cancel_at_period_end).map((r) => r.stripe_subscription_id))];
}

const stamp = (iso: string) => {
  const t = Date.parse(iso);
  return Number.isFinite(t) ? String(t) : iso.replace(/[^0-9]/g, "");
};

export function holdIdempotencyKey(request: DeletionRequestRef, subscriptionId: string): string {
  return `akana-deletion-hold-${request.id}-${stamp(request.requestedAt)}-${subscriptionId}`;
}

export function releaseIdempotencyKey(requestedAt: string, subscriptionId: string): string {
  return `akana-deletion-release-${stamp(requestedAt)}-${subscriptionId}`;
}

/** Step 1. Never throws: the deletion stands whatever Stripe says, and the job cancels at completion. */
export async function holdBilling(rows: readonly MirrorSubscription[], request: DeletionRequestRef, deps: HoldDeps): Promise<{ held: number; failed: number }> {
  const out = { held: 0, failed: 0 };
  for (const id of subscriptionsToHold(rows)) {
    try {
      await deps.stripe.update(
        id,
        { cancel_at_period_end: true, metadata: { [DELETION_HOLD_KEY]: request.id } },
        { idempotencyKey: holdIdempotencyKey(request, id) },
      );
    } catch (err) {
      out.failed += 1;
      deps.log?.("deletion_hold_failed", errorCode(err));
      continue;
    }
    try {
      await deps.record(id);
      out.held += 1;
    } catch (err) {
      // Stripe holds it; only the undo list missed it. Counted, never fatal.
      out.failed += 1;
      deps.log?.("deletion_hold_record_failed", errorCode(err));
    }
  }
  return out;
}

export interface ReleaseDeps {
  stripe: Pick<Stripe["subscriptions"], "update" | "retrieve">;
  /** public.deletion_billing_holds_to_release() */
  holds(): Promise<{ stripe_subscription_id: string; requested_at: string }[]>;
  /** public.deletion_billing_hold_release() */
  release(subscriptionId: string): Promise<void>;
  log?(code: string, reason: string): void;
}

const ENDED = new Set(["canceled", "incomplete_expired"]);

/** Step 2. Never throws. A hold whose Stripe call failed stays listed, so the next cancel or staff can retry it. */
export async function releaseBilling(deps: ReleaseDeps): Promise<{ released: number; failed: number }> {
  const out = { released: 0, failed: 0 };
  let holds: { stripe_subscription_id: string; requested_at: string }[] = [];
  try {
    holds = await deps.holds();
  } catch (err) {
    out.failed += 1;
    deps.log?.("deletion_release_lookup_failed", errorCode(err));
    return out;
  }
  for (const h of holds) {
    const id = h.stripe_subscription_id;
    try {
      const sub = await deps.stripe.retrieve(id);
      if (!ENDED.has(sub.status) && sub.metadata?.[DELETION_HOLD_KEY]) {
        await deps.stripe.update(
          id,
          { cancel_at_period_end: false, metadata: { [DELETION_HOLD_KEY]: "" } },
          { idempotencyKey: releaseIdempotencyKey(h.requested_at, id) },
        );
      }
      await deps.release(id);
      out.released += 1;
    } catch (err) {
      out.failed += 1;
      deps.log?.("deletion_release_failed", errorCode(err));
    }
  }
  return out;
}

/** True when the webhook should leave this subscription's cancel request alone: the deletion hold set it. */
export function isDeletionHold(sub: { metadata?: Stripe.Metadata | null } | null | undefined): boolean {
  return Boolean(sub?.metadata?.[DELETION_HOLD_KEY]);
}

// ---------------------------------------------------------------------------
// Step 3, in the deletion job
// ---------------------------------------------------------------------------

export interface StripeInvoiceRefundApi {
  invoices: Pick<Stripe["invoices"], "retrieve">;
  invoicePayments: Pick<Stripe["invoicePayments"], "list">;
  refunds: Pick<Stripe["refunds"], "create" | "list">;
}

export type InvoiceRefundOutcome =
  | { status: "refunded"; amountMinor: number }
  | { status: "already_refunded" }
  | { status: "not_due"; reason: "not_paid" | "no_payment" };

function refOf(ref: string | { id: string } | null | undefined): string | null {
  if (!ref) return null;
  return typeof ref === "string" ? ref : ref.id;
}

/** Refund what is left of one invoice. Throws on a Stripe error so the job can count it. */
export async function refundInvoiceRemainder(api: StripeInvoiceRefundApi, invoiceId: string): Promise<InvoiceRefundOutcome> {
  const invoice = await api.invoices.retrieve(invoiceId);
  const paid = typeof invoice.amount_paid === "number" ? invoice.amount_paid : 0;
  if (invoice.status !== "paid" || paid <= 0) return { status: "not_due", reason: "not_paid" };
  const payments = await api.invoicePayments.list({ invoice: invoiceId, status: "paid", limit: 1 });
  const payment = payments.data[0]?.payment;
  const paymentIntent = refOf(payment?.payment_intent);
  const charge = refOf(payment?.charge);
  if (!paymentIntent && !charge) return { status: "not_due", reason: "no_payment" };
  const target = paymentIntent ? { payment_intent: paymentIntent } : { charge: charge! };

  const existing = await api.refunds.list({ ...target, limit: 100 });
  const already = existing.data
    .filter((r) => r.status !== "failed" && r.status !== "canceled")
    .reduce((sum, r) => sum + (typeof r.amount === "number" ? r.amount : 0), 0);
  const due = paid - already;
  if (due <= 0) return { status: "already_refunded" };
  await api.refunds.create(
    { ...target, amount: due, reason: "requested_by_customer", metadata: { akana_reason: "account_deletion_after_request", akana_refund_invoice: invoiceId } },
    { idempotencyKey: `akana-deletion-refund-${invoiceId}` },
  );
  return { status: "refunded", amountMinor: due };
}

/** The Stripe customer a Checkout Session made, if it made one. A guest checkout has none. */
export async function checkoutSessionCustomer(api: { checkout: { sessions: Pick<Stripe["checkout"]["sessions"], "retrieve"> } }, sessionId: string): Promise<string | null> {
  const s = await api.checkout.sessions.retrieve(sessionId);
  return refOf(s.customer as string | { id: string } | null);
}
