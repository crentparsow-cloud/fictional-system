import "server-only";
import { orgPriceId } from "@/lib/org-billing";
import type { GroupPlanPrice, GroupPlanQuote } from "@/lib/org-payment-ack";
import { testStripe } from "@/lib/org-stripe";
import { createAdminClient } from "@/lib/supabase/admin";

/**
 * The server side of the Group plan payment box (lib/org-payment-ack.ts,
 * migration 0090). The price comes from the Stripe price the checkout uses
 * (STRIPE_PRICE_ORG_GROUP_MEMBER_MONTHLY), so the key information and the box
 * name what Stripe will charge per place. Null when it cannot be read or is
 * not a monthly price per place: then nothing is offered.
 */
export async function loadGroupPlanPrice(): Promise<GroupPlanPrice | null> {
  const id = orgPriceId("group_member_month");
  const stripe = testStripe();
  if (!id || !stripe) return null;
  try {
    const p = await stripe.prices.retrieve(id);
    if (!p.active || p.recurring?.interval !== "month" || (p.recurring.interval_count ?? 1) !== 1) return null;
    if (typeof p.unit_amount !== "number" || p.unit_amount <= 0 || !p.currency) return null;
    return { unitMinor: p.unit_amount, currency: p.currency.toUpperCase() };
  } catch {
    return null;
  }
}

/** public.record_org_payment_ack with the service role, against the acceptance just recorded. False when it did not save. */
export async function recordOrgPaymentAck(i: { userId: string; acceptanceId: number; quote: GroupPlanQuote; text: string }): Promise<boolean> {
  try {
    const { data, error } = await createAdminClient().rpc("record_org_payment_ack", {
      p_user: i.userId,
      p_acceptance: i.acceptanceId,
      p_version: i.quote.payment.version,
      p_plan: "group_member_month",
      p_places: i.quote.places,
      p_amount_minor: i.quote.amountMinor,
      p_currency: i.quote.currency,
      p_interval: "month",
      p_wording: i.text,
    });
    if (error || data === null || data === undefined) {
      console.error("org_payment_ack_failed", error?.code ?? "no_id");
      return false;
    }
    return true;
  } catch {
    console.error("org_payment_ack_failed", "unavailable");
    return false;
  }
}
