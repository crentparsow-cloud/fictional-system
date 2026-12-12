import { checkoutConsentDecision, PAYMENT_ACK, paymentAckDecision, paymentAckText } from "@/lib/checkout-consent";
import { checkoutIdempotencyKey } from "@/lib/checkout-idempotency";
import { isFaithWorkbook } from "@/lib/consent";
import { hasLiveMembership, MEMBERSHIP_PLAN_POINT, portalCustomerId, type SubscriptionRow } from "@/lib/membership";
import { keyInformationRows, type BillingInterval, type KeyInformationRow } from "@/lib/membership-schedule";
import { addDaysUtc, trialCheckoutNotice, trialEligible, ukDateWords, type TrialConfig } from "@/lib/membership-trial";
import type { Price } from "@/lib/pricing";
import { TENANT_CLAIM, TENANT_READER_ROLE, type JwtClaims, type SessionScope } from "@/lib/session-scope";
import {
  tenantCheckoutOrigin,
  tenantMembershipSessionParams,
  tenantMembershipUrls,
  tenantSessionExpiresAt,
  tenantWorkbookSessionParams,
  tenantWorkbookUrls,
  type TenantCheckoutRefusal,
  type TenantMembershipPlan,
} from "@/lib/tenant-checkout";
import { checkoutTermsDecision } from "@/lib/terms";
import type Stripe from "stripe";

/**
 * The order of a checkout on a tenant host (fix plan 2, batch 6). Every
 * effect is passed in, so each refusal is tested with fakes
 * (tenant-checkout-flow.test.ts); lib/tenant-checkout-server.ts supplies the
 * real ones. Nothing here reads a header, a cookie or a form field that
 * names a tenant: the tenant and host come from deps.request(), which
 * resolves the Host through the proxy's resolver, and the reader from
 * deps.scopedUser(), the central scope check (lib/session-scope-server.ts).
 *
 * Order, the same for a workbook and a membership:
 *   1. This host is a white-label tenant with sign-in on, and checkout is
 *      on for it (the tenant_checkout flag and the deployment switch).
 *   2. The session passed the central scope check for this tenant, and its
 *      verified claims name this tenant.
 *   3. No two-step sign-in on the account (as sign-in refuses it).
 *   4. The gates: 18 or over, the current reader terms, not read only.
 *   5. The terms version and the immediate-access consent the page showed.
 *   6. What is being bought: listed here, live, not demo, not faith, priced,
 *      not already held (or for a membership: not already a member).
 *   7. A workbook only: the reader's earlier open sessions for the title
 *      are expired (a paid one refuses this checkout as owned).
 *   7b. A membership only: the key information was shown and the separate
 *      box "I understand I will pay [price] every [period] until I cancel"
 *      was ticked, with the words for the price this reader will pay
 *      (DMCC Act 2024 subscription regime, from 1 January 2027). The
 *      acknowledgement is recorded against the consent (0087) before Stripe
 *      is called, as on the Akana site.
 *   8. The consent is recorded (the database checks 1, 3, 4 and 6 again
 *      and counts the hour's checkouts), then the session is created with
 *      an idempotency key, the consent is linked and the pending purchase
 *      written (the database checks it again and sets the royalty channel).
 *      A failure after the session exists expires it.
 */

export interface CheckoutRequest {
  tenantId: string;
  host: string;
  /** Reader sign-in is on for this tenant. */
  signIn: boolean;
}

export interface CheckoutReader {
  userId: string;
  email: string | null;
  claims: JwtClaims;
  scope: SessionScope;
  /** The tenant the request's Host resolved to when the scope check ran. */
  tenantId: string | null;
  /** True when the account has a verified second factor. */
  twoStep: boolean;
}

export interface CheckoutGates {
  adultConfirmed: boolean;
  termsAccepted: boolean;
  readOnly: boolean;
}

export interface CheckoutListing {
  workbookId: string;
  code: string;
  slug: string;
  isDemo: boolean;
  pricePointId: string | null;
}

export interface CheckoutWorkbookFacts {
  /** The workbook's own tenant: where its entitlement is kept. */
  tenantId: string;
  status: string;
  isDemo: boolean;
  genreId: string | null;
  shelfId: string | null;
}

export interface ReaderHoldings {
  listed: boolean;
  opens: boolean;
  owns: boolean;
}

export interface PendingPurchase {
  userId: string;
  entitlementTenantId: string;
  saleTenantId: string;
  workbookId: string | null;
  kind: "workbook" | "membership";
  pricePointId: string;
  sessionId: string;
  currency: string;
  amountMinor: number;
}

export type RecordConsentResult = number | "busy" | null;

export interface TenantCheckoutDeps {
  /** The tenant and host this request resolved to, or null off a white-label host. */
  request(): Promise<CheckoutRequest | null>;
  /** The tenant_checkout flag (with sign-in and seller of record) and the deployment switch. */
  checkoutOpen(tenantId: string): Promise<boolean>;
  /** The central scope check. Null when signed out or the session may not be used here. */
  scopedUser(): Promise<CheckoutReader | null>;
  siteName(tenantId: string): Promise<string | null>;
  gates(): Promise<CheckoutGates | null>;
  listing(tenantId: string, slug: string): Promise<CheckoutListing | null>;
  workbookFacts(workbookId: string): Promise<CheckoutWorkbookFacts | null>;
  holdings(userId: string, tenantId: string, workbookId: string): Promise<ReaderHoldings | null>;
  /** The workbook price from the database for this reader's market. */
  workbookPrice(pricePointId: string, userId: string): Promise<Price | null>;
  recordConsent(i: { userId: string; tenantId: string; kind: "workbook" | "membership"; version: string; workbookId: string | null; plan: string | null }): Promise<RecordConsentResult>;
  linkConsent(i: { userId: string; tenantId: string; id: number; sessionId: string }): Promise<boolean>;
  createSession(params: Stripe.Checkout.SessionCreateParams, idempotencyKey: string): Promise<{ id: string; url: string | null } | null>;
  expireSession(id: string): Promise<void>;
  /**
   * RX2-5, as MO-03 on the Akana site: the reader's earlier pending sessions
   * for this title are expired before a new one is made. "paid" when one was
   * already paid, so the purchase is on its way.
   */
  settleOpenSessions(i: { userId: string; entitlementTenantId: string; saleTenantId: string; workbookId: string }): Promise<"clear" | "paid">;
  insertPurchase(row: PendingPurchase): Promise<boolean>;
  /** Membership only. */
  membershipPriceId(plan: TenantMembershipPlan): string | null;
  subscriptions(userId: string): Promise<SubscriptionRow[] | null>;
  holdsSharedSeat(userId: string): Promise<boolean | null>;
  trialConfig(): Promise<TrialConfig>;
  /** The renewal price as words and in minor units, for the key information, the payment box and the trial notice. Null when it cannot be worked out. */
  membershipPrice(plan: TenantMembershipPlan, userId: string): Promise<{ currency: string; renewal: string | null; renewalMinor?: number | null } | null>;
  /** public.record_subscription_payment_ack (0087), with the service role. False when it did not save. */
  recordPaymentAck(i: { userId: string; consentId: number; plan: string; amountMinor: number; currency: string; interval: BillingInterval; text: string }): Promise<boolean>;
  now(): Date;
  marketplaceTenantId: string;
}

export type TenantCheckoutResult = { ok: true; url: string } | { ok: false; reason: TenantCheckoutRefusal };

interface Ready {
  req: CheckoutRequest;
  reader: CheckoutReader;
  siteName: string;
  origin: string;
  terms: string;
  consentVersion: string;
}

const no = (reason: TenantCheckoutRefusal): { ok: false; reason: TenantCheckoutRefusal } => ({ ok: false, reason });

/** Steps 1 to 5, shared by both kinds. */
async function ready(deps: TenantCheckoutDeps, kind: "workbook" | "membership", sent: { terms?: string | null; consent?: string | null }): Promise<Ready | { ok: false; reason: TenantCheckoutRefusal }> {
  const req = await deps.request();
  if (!req || !req.signIn) return no("closed");
  if (!(await deps.checkoutOpen(req.tenantId))) return no("closed");
  const origin = tenantCheckoutOrigin(req.host);
  if (!origin) return no("closed");

  const reader = await deps.scopedUser();
  if (!reader || reader.scope !== "tenant" || reader.tenantId !== req.tenantId) return no("signed_out");
  // The verified token itself must name this tenant, as the scope check already required.
  if (reader.claims.role !== TENANT_READER_ROLE || String(reader.claims[TENANT_CLAIM] ?? "").toLowerCase() !== req.tenantId) return no("signed_out");
  if (reader.twoStep) return no("two_step");

  const gates = await deps.gates();
  if (!gates) return no("unavailable");
  if (gates.readOnly) return no("read_only");
  if (!gates.adultConfirmed || !gates.termsAccepted) return no("gates");

  const terms = checkoutTermsDecision(sent.terms);
  if (!terms.ok) return no("terms");
  const consent = checkoutConsentDecision(kind, sent.consent);
  if (!consent.ok) return no("consent");

  const siteName = await deps.siteName(req.tenantId);
  if (!siteName) return no("closed");
  return { req, reader, siteName, origin, terms: terms.version, consentVersion: consent.version };
}

/** Steps 7: record, create, link, write. Expires the session on any failure after it exists. */
async function finish(
  deps: TenantCheckoutDeps,
  r: Ready,
  consentId: number,
  params: Stripe.Checkout.SessionCreateParams,
  kind: "workbook" | "membership",
  purchase: Omit<PendingPurchase, "sessionId">,
): Promise<TenantCheckoutResult> {
  let session: { id: string; url: string | null } | null;
  try {
    session = await deps.createSession(params, checkoutIdempotencyKey(kind, r.reader.userId, params));
  } catch {
    session = null;
  }
  if (!session) return no("failed");
  if (!(await deps.linkConsent({ userId: r.reader.userId, tenantId: r.req.tenantId, id: consentId, sessionId: session.id }))) {
    await deps.expireSession(session.id);
    return no("failed");
  }
  if (!(await deps.insertPurchase({ ...purchase, sessionId: session.id }))) {
    await deps.expireSession(session.id);
    return no("failed");
  }
  if (!session.url) return no("failed");
  return { ok: true, url: session.url };
}

export interface TenantWorkbookInput {
  slug: string;
  terms?: string | null;
  consent?: string | null;
}

export async function startTenantWorkbookCheckout(input: TenantWorkbookInput, deps: TenantCheckoutDeps): Promise<TenantCheckoutResult> {
  const r = await ready(deps, "workbook", input);
  if ("ok" in r) return r;

  const card = await deps.listing(r.req.tenantId, input.slug);
  if (!card) return no("not_listed");
  if (card.isDemo) return no("demo");
  const facts = await deps.workbookFacts(card.workbookId);
  if (!facts) return no("unavailable");
  if (facts.isDemo) return no("demo");
  if (facts.status !== "live") return no("not_listed");
  if (isFaithWorkbook({ shelfId: facts.shelfId, genreId: facts.genreId })) return no("faith");
  if (!card.pricePointId) return no("no_price");

  const held = await deps.holdings(r.reader.userId, r.req.tenantId, card.workbookId);
  if (!held) return no("unavailable");
  if (!held.listed) return no("not_listed");
  if (held.owns) return no("owned");

  const price = await deps.workbookPrice(card.pricePointId, r.reader.userId);
  if (!price) return no("no_price");

  // RX2-5: an earlier session for this title in another tab can no longer be paid.
  const open = await deps.settleOpenSessions({ userId: r.reader.userId, entitlementTenantId: facts.tenantId, saleTenantId: r.req.tenantId, workbookId: card.workbookId });
  if (open === "paid") return no("owned");

  const consentId = await deps.recordConsent({ userId: r.reader.userId, tenantId: r.req.tenantId, kind: "workbook", version: r.consentVersion, workbookId: card.workbookId, plan: null });
  if (consentId === "busy") return no("busy");
  if (consentId === null) return no("failed");

  const params = tenantWorkbookSessionParams({
    userId: r.reader.userId,
    entitlementTenantId: facts.tenantId,
    saleTenantId: r.req.tenantId,
    consentId,
    consentVersion: r.consentVersion,
    workbookId: card.workbookId,
    code: card.code,
    siteName: r.siteName,
    price,
    email: r.reader.email,
    urls: tenantWorkbookUrls(r.origin, card.slug),
    expiresAt: tenantSessionExpiresAt(deps.now()),
  });
  return finish(deps, r, consentId, params, "workbook", {
    userId: r.reader.userId,
    entitlementTenantId: facts.tenantId,
    saleTenantId: r.req.tenantId,
    workbookId: card.workbookId,
    kind: "workbook",
    pricePointId: card.pricePointId,
    currency: price.currency,
    amountMinor: price.amountMinor,
  });
}

export interface TenantMembershipInput {
  plan: TenantMembershipPlan;
  /** The workbook the reader came from, to return to it. Must be listed here. */
  from?: string | null;
  terms?: string | null;
  consent?: string | null;
  /** The payment box: the version and the words shown beside it. Null or absent when not ticked. */
  payment?: { version: string; text: string } | null;
}

export interface TenantMembershipQuote {
  price: string;
  amountMinor: number;
  currency: string;
  interval: BillingInterval;
  trialDays: number;
  keyInformation: KeyInformationRow[];
  payment: { version: string; text: string };
}

const TENANT_PLAN_NAMES: Readonly<Record<TenantMembershipPlan, string>> = { monthly: "Monthly", yearly: "Annual" };

/**
 * What this reader would pay for the plan on this site, the key information
 * and the exact words of the payment box. The join page shows it; the start
 * below works it out again and refuses words that do not match. Null when the
 * price cannot be worked out, so nothing is offered.
 */
export async function tenantMembershipQuote(plan: TenantMembershipPlan, userId: string, rows: readonly SubscriptionRow[], deps: TenantCheckoutDeps): Promise<TenantMembershipQuote | null> {
  const price = await deps.membershipPrice(plan, userId);
  if (!price || !price.renewal || typeof price.renewalMinor !== "number" || price.renewalMinor <= 0) return null;
  const interval: BillingInterval = plan === "yearly" ? "year" : "month";
  const trialDays = trialEligible(rows.length) ? (await deps.trialConfig())[plan] : 0;
  const firstPaymentDate = trialDays > 0 ? ukDateWords(addDaysUtc(deps.now(), trialDays)) : null;
  return {
    price: price.renewal,
    amountMinor: price.renewalMinor,
    currency: price.currency,
    interval,
    trialDays,
    keyInformation: keyInformationRows({ planName: TENANT_PLAN_NAMES[plan], price: price.renewal, interval, trialDays, firstPaymentDate }),
    payment: { version: PAYMENT_ACK.version, text: paymentAckText(price.renewal, interval) },
  };
}

export async function startTenantMembershipCheckout(input: TenantMembershipInput, deps: TenantCheckoutDeps): Promise<TenantCheckoutResult> {
  const r = await ready(deps, "membership", input);
  if ("ok" in r) return r;

  const priceId = deps.membershipPriceId(input.plan);
  if (!priceId) return no("closed");
  const rows = await deps.subscriptions(r.reader.userId);
  if (!rows) return no("unavailable");
  if (hasLiveMembership(rows)) return no("member");
  const seat = await deps.holdsSharedSeat(r.reader.userId);
  if (seat === null) return no("unavailable");
  if (seat) return no("member");
  const from = input.from ? ((await deps.listing(r.req.tenantId, input.from))?.slug ?? null) : null;

  const quote = await tenantMembershipQuote(input.plan, r.reader.userId, rows, deps);
  if (!quote) return no("no_price");
  // 7b: the box, with the words for this price. Not ticked, or ticked for other words, is refused.
  const ack = paymentAckDecision(input.payment ?? null, quote.payment.text);
  if (!ack.ok) return no(ack.code === "payment_ack_changed" ? "payment_ack_changed" : "payment_ack");
  const days = quote.trialDays;
  const notice = days > 0 ? trialCheckoutNotice(input.plan, days, quote.price, deps.now()) : null;

  const consentId = await deps.recordConsent({ userId: r.reader.userId, tenantId: r.req.tenantId, kind: "membership", version: r.consentVersion, workbookId: null, plan: MEMBERSHIP_PLAN_POINT[input.plan] });
  if (consentId === "busy") return no("busy");
  if (consentId === null) return no("failed");
  const acked = await deps.recordPaymentAck({
    userId: r.reader.userId,
    consentId,
    plan: MEMBERSHIP_PLAN_POINT[input.plan],
    amountMinor: quote.amountMinor,
    currency: quote.currency.toUpperCase(),
    interval: quote.interval,
    text: ack.text,
  });
  if (!acked) return no("failed");

  const params = tenantMembershipSessionParams({
    userId: r.reader.userId,
    entitlementTenantId: deps.marketplaceTenantId,
    saleTenantId: r.req.tenantId,
    consentId,
    consentVersion: r.consentVersion,
    plan: input.plan,
    priceId,
    siteName: r.siteName,
    email: r.reader.email,
    customerId: portalCustomerId(rows),
    urls: tenantMembershipUrls(r.origin, from),
    trial: notice ? { days, notice } : null,
    yearlyTotal: input.plan === "yearly" ? quote.price : null,
    expiresAt: tenantSessionExpiresAt(deps.now()),
  });
  return finish(deps, r, consentId, params, "membership", {
    userId: r.reader.userId,
    entitlementTenantId: deps.marketplaceTenantId,
    saleTenantId: r.req.tenantId,
    workbookId: null,
    kind: "membership",
    pricePointId: MEMBERSHIP_PLAN_POINT[input.plan],
    // The real amount is copied from the session when it completes.
    currency: quote.currency,
    amountMinor: 0,
  });
}
