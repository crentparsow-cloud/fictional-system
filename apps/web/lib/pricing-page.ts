import { monthlyEquivalentMinor } from "@/lib/price-display";
import { MARKETS } from "@/lib/markets";
import { amountFor, formatPrice, pricePointFromRow, PRICE_TO_BE_CONFIRMED, WORKBOOK_AMOUNTS } from "@/lib/pricing";
import type { PricePointRowLike } from "@/lib/plans";
import { trialLabel, type TrialConfig } from "@/lib/membership-trial";

/**
 * The pricing page (5.4) as data. The page only lays it out.
 *
 * Rules, all from the plan's DMCC and CMA list and checked in the tests:
 *  - The annual plan is shown as a monthly equivalent with the yearly total
 *    beside it, both at the same size (14.21).
 *  - No struck-through price, no "was", no "save", no per-day sum.
 *  - Nothing paid is called free. "Week 1 is free, no card" is true of the
 *    first unit of a workbook and appears only as that.
 *  - A trial is described by its length and what follows, never as free.
 *  - The recommended plan comes first and carries a badge. It is the annual
 *    plan, the lower monthly figure, when the annual price is set.
 *  - Key terms (price, period, renewal, how to cancel) sit together on each
 *    membership card.
 */

export type PlanId = "annual" | "monthly" | "two" | "two_annual" | "workbook";

/** The id on each card, so sign-in can bring a visitor back to the card they chose. */
export const PLAN_ANCHORS: Readonly<Record<PlanId, string>> = { annual: "annual", monthly: "monthly", two: "two-people", two_annual: "two-people-annual", workbook: "one-workbook" };

export interface PlanCard {
  id: PlanId;
  heading: string;
  /** "Recommended" on one card, else null. */
  badge: string | null;
  /** The two figures, same size. `secondary` is the yearly total for the annual plan, else null. */
  primary: string;
  secondary: string | null;
  /** A single plain sentence on what is charged and when. */
  billing: string;
  /** The key terms, together. */
  terms: string[];
  /** The checkout plan the Join button starts, or null for a card that links elsewhere. */
  checkout: "yearly" | "monthly" | "two_monthly" | "two_yearly" | null;
  /** For the workbook card: where to look at the library. */
  href: string | null;
  /** PR-03: the words on the card's Join button, or null for a card with no checkout. */
  joinLabel: string | null;
}

/** PR-03: the Join button's words. A plan with a trial says so; the checkout decides whether this reader still qualifies. */
export function joinLabelFor(checkout: PlanCard["checkout"], trial: TrialConfig): string | null {
  switch (checkout) {
    case "yearly":
      return trial.yearly > 0 ? "Start the annual trial" : "Join, annual";
    case "monthly":
      return trial.monthly > 0 ? "Start the monthly trial" : "Join, monthly";
    case "two_monthly":
      return "Join for two, monthly";
    case "two_yearly":
      return "Join for two, annual";
    default:
      return null;
  }
}

export interface PricingInput {
  rows: readonly PricePointRowLike[] | null | undefined;
  trial: TrialConfig;
  /** The monthly two-person plan can be bought now (its Stripe price id is set). */
  sharedOpen: boolean;
  /** The annual two-person plan can be bought now (its Stripe price id is set). Defaults to false. */
  sharedYearlyOpen?: boolean;
  /** The single-person plans that can be bought now. */
  open: { monthly: boolean; yearly: boolean };
}

const gb = MARKETS.GB;

function minorFor(rows: readonly PricePointRowLike[], id: string): number | null {
  const row = rows.find((r) => r.id === id);
  const point = row ? pricePointFromRow(row) : null;
  if (!point || !point.active || point.kind !== "membership") return null;
  return amountFor(point, gb);
}

export const CANCEL_TERMS = "Cancel in two taps: You, then Cancel membership. You do not have to give a reason.";
const COOLING = "Cancel within 14 days of your first payment and you are refunded for the days you have not used.";
const COOLING_YEARLY = "Cancel within 14 days of your first payment, or of a yearly renewal, and you are refunded for the days you have not used.";

function trialTerm(plan: "monthly" | "yearly", days: number, price: string): string | null {
  return days > 0 ? `Starts with a trial: ${trialLabel(plan, days, price)}. A card is needed to start it. Nothing is taken until the first payment date, and we email you three days before.` : null;
}

/** The cards, recommended first. A plan with no decided price is left out, except that nothing is invented. */
export function planCards(input: PricingInput): PlanCard[] {
  const rows = input.rows ?? [];
  const monthlyMinor = minorFor(rows, "member_month");
  const yearlyMinor = minorFor(rows, "member_year");
  const twoMinor = minorFor(rows, "member_two_month");
  const twoYearMinor = minorFor(rows, "member_two_year");
  const cards: PlanCard[] = [];

  if (yearlyMinor !== null) {
    const total = formatPrice(yearlyMinor, gb);
    cards.push({
      id: "annual",
      heading: "Membership, annual",
      badge: null,
      primary: `${total} a year`,
      secondary: `${formatPrice(monthlyEquivalentMinor(yearlyMinor), gb)} a month`,
      billing: `${total} once a year, until you cancel. The monthly figure is the yearly price divided by twelve.`,
      terms: [
        ...(trialTerm("yearly", input.trial.yearly, total) ? [trialTerm("yearly", input.trial.yearly, total)!] : []),
        "Renews once a year, automatically, until you cancel. We email you 21 to 30 days and again 3 to 7 days before each renewal.",
        COOLING_YEARLY,
        CANCEL_TERMS,
      ],
      checkout: input.open.yearly ? "yearly" : null,
      href: null,
      joinLabel: null,
    });
  }
  if (monthlyMinor !== null) {
    const price = formatPrice(monthlyMinor, gb);
    cards.push({
      id: "monthly",
      heading: "Membership, monthly",
      badge: null,
      primary: `${price} a month`,
      secondary: null,
      billing: `${price} each month, until you cancel.`,
      terms: [
        ...(trialTerm("monthly", input.trial.monthly, price) ? [trialTerm("monthly", input.trial.monthly, price)!] : []),
        "Renews every month, automatically, until you cancel. We email you every six months, 3 to 14 days before a payment, with the price and the next payment date.",
        COOLING,
        CANCEL_TERMS,
      ],
      checkout: input.open.monthly ? "monthly" : null,
      href: null,
      joinLabel: null,
    });
  }
  if (twoMinor !== null && input.sharedOpen) {
    const price = formatPrice(twoMinor, gb);
    cards.push({
      id: "two",
      heading: "Membership for two people",
      badge: null,
      primary: `${price} a month`,
      secondary: null,
      billing: `${price} each month for two people, until you cancel. About one and a half times the single monthly price.`,
      terms: [
        "One person pays and owns the membership. The second person joins from a link, and each of you keeps your own answers private to you.",
        "Renews every month, automatically, until you cancel. If the person who pays cancels, you both lose access at the end of the paid period.",
        COOLING,
        CANCEL_TERMS,
      ],
      checkout: "two_monthly",
      href: null,
      joinLabel: null,
    });
  }
  if (twoYearMinor !== null && input.sharedYearlyOpen) {
    const total = formatPrice(twoYearMinor, gb);
    cards.push({
      id: "two_annual",
      heading: "Membership for two people, annual",
      badge: null,
      primary: `${total} a year`,
      secondary: `${formatPrice(monthlyEquivalentMinor(twoYearMinor), gb)} a month`,
      billing: `${total} once a year for two people, until you cancel. The monthly figure is the yearly price divided by twelve.`,
      terms: [
        "One person pays and owns the membership. The second person joins from a link, and each of you keeps your own answers private to you.",
        "Renews once a year, automatically, until you cancel. We email you 21 to 30 days and again 3 to 7 days before each renewal. If the person who pays cancels, you both lose access at the end of the paid period.",
        COOLING_YEARLY,
        CANCEL_TERMS,
      ],
      checkout: "two_yearly",
      href: null,
      joinLabel: null,
    });
  }
  // The workbook card, last: a range from the ladder, shown as prices, never a discount.
  const amounts = Object.values(WORKBOOK_AMOUNTS).map((a) => a.GBP ?? 0).filter((n) => n > 0);
  const lo = amounts.length ? Math.min(...amounts) : null;
  const hi = amounts.length ? Math.max(...amounts) : null;
  cards.push({
    id: "workbook",
    heading: "One workbook",
    badge: null,
    primary: lo !== null && hi !== null ? `${formatPrice(lo, gb)} to ${formatPrice(hi, gb)}` : PRICE_TO_BE_CONFIRMED,
    secondary: null,
    billing: "Paid once. Each workbook page shows its own price.",
    terms: [
      "Yours to keep. No renewal.",
      "Week 1 is free, no card. Read the first week before you decide.",
      "Access starts when you pay, because you ask for that at checkout. Your 14-day right to cancel ends then. Your rights if a workbook is faulty stay.",
    ],
    checkout: null,
    href: "/explore",
    joinLabel: null,
  });

  for (const c of cards) c.joinLabel = joinLabelFor(c.checkout, input.trial);

  const first = cards.find((c) => c.id === "annual") ?? cards.find((c) => c.id === "monthly");
  if (first) first.badge = "Recommended";
  return [...cards].sort((a, b) => (a.badge ? -1 : 0) - (b.badge ? -1 : 0));
}

// ---------------------------------------------------------------------------
// Which should I pick. Plain, no pressure, no claim that one is the best.
// ---------------------------------------------------------------------------

export const WHICH_TO_PICK: readonly { label: string; text: string }[] = [
  { label: "One workbook", text: "Pick this if one book is the one you want. You pay once and keep it. Nothing renews." },
  { label: "Monthly membership", text: "Pick this to try several workbooks, or if you do not know how long you will use it. You can stop at any time." },
  { label: "Annual membership", text: "Pick this if you expect to use the library for most of a year. The monthly figure is lower, and you pay once a year." },
  { label: "Membership for two people", text: "Pick this if you and one other person would each use it. Each of you keeps your own answers private to you." },
];

// ---------------------------------------------------------------------------
// FAQ. Real steps, real dates, nothing promised that the product does not do.
// ---------------------------------------------------------------------------

export interface Faq {
  q: string;
  a: string;
}

export const FAQ: readonly Faq[] = [
  {
    q: "Can I cancel?",
    a: "Yes, at any time. Go to You, then Cancel membership, then press Cancel. That is two taps. You do not have to give a reason. You can also write to support and say you want to cancel, and we will do it. We email you to confirm as soon as it is done, and within 24 hours at the latest. You keep access until the end of the period you have paid for, and nothing more is charged.",
  },
  {
    q: "What if I cancel soon after paying?",
    a: "If you cancel within 14 days of your first payment, or of a yearly renewal, your membership ends that day and you are refunded for the days you have not used. With a trial, the 14 days start from the first payment after the trial. If you joined at a lower price for a time, such as the student price or a code, you get 14 days again from your first payment at the full price. The refund goes back to the card you paid with and the email we send says how much. We email you on the day each new 14 days starts. If you cancel during a trial, you are not charged.",
  },
  {
    q: "What happens to my answers if I cancel?",
    a: "They stay yours. They are private to you, so nobody at Akana can read them. You can still read everything you wrote and download it from the You page.",
  },
  {
    q: "Can I pause instead?",
    a: "On the monthly plans, yes, for one to three months. It is offered on the cancel screen. Nothing is charged while it is paused and your answers stay readable. Payments restart on the date we show you.",
  },
  {
    q: "When am I charged?",
    a: "The first payment date is shown before you pay. A membership that starts with a trial takes nothing until the trial ends, and we email you 2 to 3 days before. After that it renews each month or each year until you cancel. If you pay a lower price for a time, we email you 1 to 7 days before your first payment at the full price. Before you pay, the last step shows the key information and asks you to confirm the price you will pay each month or year.",
  },
  {
    q: "Is there a free week?",
    a: "The first week of any workbook is free to read, with no card. That is a sample of the workbook. The membership is paid.",
  },
  {
    q: "Do you track me?",
    a: "No. There are no advertising trackers or pixels on Akana, and no analytics cookies. We count page visits ourselves, without a cookie or a profile, and you can turn that off on the What we count page. If sign-in with Google is offered, nothing loads from Google until you press Continue with Google on the sign-in page. If error reporting is switched on, a report of a page error goes to our error-tracking provider, without your answers, email address or IP address. The cookie statement has the details.",
  },
];
