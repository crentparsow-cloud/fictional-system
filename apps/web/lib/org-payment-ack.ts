import { PAYMENT_ACK, PAYMENT_ACK_CHANGED_MESSAGE, PAYMENT_ACK_REQUIRED_MESSAGE, paymentAckText } from "@/lib/checkout-consent";
import type { KeyInformationRow } from "@/lib/membership-schedule";
import { TERMS_REMINDER_LEAD_MAX_DAYS, TERMS_REMINDER_LEAD_MIN_DAYS } from "@/lib/membership-reminders";

/**
 * Who the subscription regime covers among organisation plans, and what the
 * Group plan order form shows a consumer organiser (DMCC Act 2024 Part 4
 * Chapter 2, from 1 January 2027).
 *
 * The regime protects consumers: individuals acting wholly or mainly outside
 * their trade, business, craft or profession. On Akana:
 *   group_member_month  the Group plan, bought by a person for a book club or
 *                       peer group they organise. Not for a business, so the
 *                       buyer is treated as a consumer (org_profiles
 *                       buyer_type 'consumer' since 0031). The regime applies:
 *                       key information, the payment box, reminders and the
 *                       cooling-off right.
 *   teams_seat_*, small_org_year
 *                       bought for a business or a charity, which the form
 *                       requires. The buyer acts for that organisation, so
 *                       it is not a consumer contract. The organisation terms
 *                       say so (section 1).
 *   group_licence_six   paid once, never renews: not a subscription.
 *
 * Pure code: the form (client) and the action (server) both use it, so the
 * words shown and the words checked are made the same way.
 */

export const CONSUMER_ORG_PLANS = ["group_member_month"] as const;
export type ConsumerOrgPlan = (typeof CONSUMER_ORG_PLANS)[number];

export function isConsumerOrgPlan(plan: unknown): plan is ConsumerOrgPlan {
  return typeof plan === "string" && (CONSUMER_ORG_PLANS as readonly string[]).includes(plan);
}

/** The Group plan price from Stripe: the amount per place each month, in minor units. */
export interface GroupPlanPrice {
  unitMinor: number;
  currency: string;
}

/** "£6.00" from minor units. Null when the currency is unknown. */
export function money(minor: number, currency: string): string | null {
  try {
    return new Intl.NumberFormat("en-GB", { style: "currency", currency: currency.toUpperCase() }).format(minor / 100);
  } catch {
    return null;
  }
}

export interface GroupPlanQuote {
  places: number;
  amountMinor: number;
  currency: string;
  price: string;
  unitPrice: string;
  keyInformation: KeyInformationRow[];
  payment: { version: string; text: string };
}

/**
 * The key information and the payment box for a Group plan of `places`
 * people. Null when the price or the number cannot make a sensible total.
 * Monthly only: the Group plan has no yearly price, no trial and no
 * discount, so there is no relevant renewal and no renewal cooling-off
 * period after the first.
 */
export function groupPlanQuote(price: GroupPlanPrice | null, places: number): GroupPlanQuote | null {
  if (!price || !Number.isInteger(price.unitMinor) || price.unitMinor <= 0) return null;
  if (!Number.isInteger(places) || places < 1 || places > 1000) return null;
  const amountMinor = price.unitMinor * places;
  const total = money(amountMinor, price.currency);
  const unit = money(price.unitMinor, price.currency);
  if (!total || !unit) return null;
  const keyInformation: KeyInformationRow[] = [
    { label: "Plan", value: `Group plan for ${places} people, paid by you.` },
    { label: "Price", value: `${total} every month (${unit} a person), taken automatically.` },
    { label: "First payment", value: "Today." },
    { label: "How long", value: "It renews every month until you cancel. There is no minimum term." },
    { label: "Places", value: "Adding places is charged straight away for the rest of the month. Fewer places apply from your next payment." },
    { label: "Price changes", value: "If the price changes, we email you at least 30 days before it applies, so you can cancel first." },
    { label: "To cancel", value: "Go to Billing in your organisation console and choose Cancel, at any time. No further payments are taken." },
    { label: "Reminders", value: `We email you a reminder every six months, ${TERMS_REMINDER_LEAD_MIN_DAYS} to ${TERMS_REMINDER_LEAD_MAX_DAYS} days before a payment.` },
    {
      label: "Cooling-off",
      value: "You can cancel within 14 days of your first payment and get back the days you have not used. Monthly renewals do not start a new 14 days.",
    },
  ];
  return {
    places,
    amountMinor,
    currency: price.currency.toUpperCase(),
    price: total,
    unitPrice: unit,
    keyInformation,
    payment: { version: PAYMENT_ACK.version, text: paymentAckText(total, "month") },
  };
}

/** The form fields: the tick, and the version and words shown beside it. */
export const ORG_PAYMENT_ACK_FIELD = "payment_ack";
export const ORG_PAYMENT_VERSION_FIELD = "payment_version";
export const ORG_PAYMENT_TEXT_FIELD = "payment_text";

export type OrgPaymentAckDecision = { ok: true; version: string; text: string } | { ok: false; error: string };

/** May the Group plan order go ahead on the box as sent? The words must be the ones for this total. */
export function orgPaymentAckDecision(get: (k: string) => unknown, quote: GroupPlanQuote): OrgPaymentAckDecision {
  if (get(ORG_PAYMENT_ACK_FIELD) !== "yes") return { ok: false, error: PAYMENT_ACK_REQUIRED_MESSAGE };
  const version = get(ORG_PAYMENT_VERSION_FIELD);
  const text = get(ORG_PAYMENT_TEXT_FIELD);
  if (version !== quote.payment.version || text !== quote.payment.text) return { ok: false, error: PAYMENT_ACK_CHANGED_MESSAGE };
  return { ok: true, version: quote.payment.version, text: quote.payment.text };
}
