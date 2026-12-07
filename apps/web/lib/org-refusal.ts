import type Stripe from "stripe";
import type { CloseReason } from "@/lib/duplicate-subscription";

/**
 * MO-07 (fix plan 2). An organisation paid at checkout, but the sale cannot
 * stand: self-serve sign-up was switched off, the plan was withdrawn, a
 * field the checkout should have caught, or the account is being deleted.
 * Before this the webhook only logged it and the subscription kept running.
 * Now the subscription is cancelled at once and its payment refunded in
 * full (closeDuplicateSubscription with this reason), a one-off group
 * licence payment is refunded in full, and staff are alerted. Both are safe
 * to repeat: an earlier refund with the same reason is found first, and the
 * create call carries an idempotency key.
 */

export const ORG_REFUSED_MARK = "akana_org_signup_refused";
export const ORG_REFUSED_CLOSE: CloseReason = { mark: ORG_REFUSED_MARK, refundReason: "org_signup_refused", stripeReason: "requested_by_customer" };
export const ORG_REFUSED_ALERT_SOURCE = "api/stripe/webhook/org-refused";

export interface StripePackRefundApi {
  refunds: Pick<Stripe["refunds"], "create" | "list">;
}

/** Refund a refused group licence payment in full, once. */
export async function refundRefusedPack(api: StripePackRefundApi, paymentIntent: string, sessionId: string): Promise<"refunded" | "already_refunded"> {
  const existing = await api.refunds.list({ payment_intent: paymentIntent, limit: 100 });
  const live = existing.data.filter((r) => r.status !== "failed" && r.status !== "canceled");
  if (live.some((r) => r.metadata?.akana_reason === "org_signup_refused")) return "already_refunded";
  await api.refunds.create(
    { payment_intent: paymentIntent, reason: "requested_by_customer", metadata: { akana_reason: "org_signup_refused", akana_session: sessionId } },
    { idempotencyKey: `akana-org-pack-refused-${sessionId}` },
  );
  return "refunded";
}
