import type Stripe from "stripe";
import { brand } from "@/lib/brand";
import { PAYMENT_ACK_CHANGED_MESSAGE, PAYMENT_ACK_REQUIRED_MESSAGE, WORKBOOK_SUBMIT_NOTICE, consentMetadata } from "@/lib/checkout-consent";
import { membershipCheckoutParams, type MembershipPlan } from "@/lib/membership";
import type { Price } from "@/lib/pricing";

/**
 * Checkout on tenant hosts (fix plan 2, batch 6). docs/TENANT_CHECKOUT.md.
 *
 * Pure parts: the refusals and their words, the redirect addresses, the
 * Stripe parameters. The flow with its effects is lib/tenant-checkout-server.ts.
 *
 * Akana is the seller of record. The session is Akana's, the price is the
 * database's, the consent and the cooling-off rules are the Akana site's.
 * What differs is where the reader comes back to (the tenant host the
 * request resolved to) and what the reader is told: the site's name,
 * "powered by Akana", and never a workbook topic. Stripe sees the AK code
 * and the site's name, as the Akana site gives it the AK code alone (F-092).
 */

export type TenantCheckoutRefusal =
  /** Checkout is not open on this site: sign-in or checkout is off, or the deployment switch is unset. */
  | "closed"
  /** No session, or a session that is not scoped to this tenant. */
  | "signed_out"
  /** The account has two-step sign-in, which a tenant host cannot ask for. */
  | "two_step"
  /** The account cannot be added to from this site (a deletion is pending). */
  | "read_only"
  /** 18 or over and the reader terms come first. */
  | "gates"
  | "terms"
  | "consent"
  /** Membership: the "I understand I will pay" box was not ticked (DMCC Act 2024, from 1 January 2027). */
  | "payment_ack"
  /** Membership: the price in the box is no longer the price, so it must be read and ticked again. */
  | "payment_ack_changed"
  | "not_listed"
  | "demo"
  | "faith"
  | "no_price"
  | "owned"
  | "member"
  | "busy"
  | "unavailable"
  | "failed";

export const TENANT_CHECKOUT_REFUSALS: readonly TenantCheckoutRefusal[] = [
  "closed",
  "signed_out",
  "two_step",
  "read_only",
  "gates",
  "terms",
  "consent",
  "payment_ack",
  "payment_ack_changed",
  "not_listed",
  "demo",
  "faith",
  "no_price",
  "owned",
  "member",
  "busy",
  "unavailable",
  "failed",
];

export function isTenantCheckoutRefusal(v: unknown): v is TenantCheckoutRefusal {
  return typeof v === "string" && (TENANT_CHECKOUT_REFUSALS as readonly string[]).includes(v);
}

/** What the reader is told for each refusal. No topic, no reason that belongs to the Akana site alone. */
export const TENANT_CHECKOUT_MESSAGES: Readonly<Record<TenantCheckoutRefusal, string>> = Object.freeze({
  closed: "Buying is not open on this site right now.",
  signed_out: "Please sign in to buy.",
  two_step: `Your account uses two-step sign-in, which this site cannot ask for. You can buy on the ${brand.name} site with the same email address.`,
  read_only: `Your account cannot be changed on this site at the moment. You can manage it on the ${brand.name} site.`,
  gates: "Please confirm you are 18 or over and agree to the reader terms first.",
  terms: "Please agree to the reader terms to continue.",
  consent: "Please tick the box to confirm you want access to start now before you pay.",
  payment_ack: PAYMENT_ACK_REQUIRED_MESSAGE,
  payment_ack_changed: PAYMENT_ACK_CHANGED_MESSAGE,
  not_listed: "This workbook is not sold on this site.",
  demo: "Demo workbooks cannot be bought.",
  faith: "This workbook cannot be bought on this site yet.",
  no_price: "The price is not confirmed yet, so this workbook cannot be bought yet.",
  owned: "You already have this workbook. It is in your workbooks.",
  member: "You are already a member.",
  busy: "You have started a lot of checkouts in the last hour. Please try again later.",
  unavailable: "We could not check your account just now. Please try again in a few minutes.",
  failed: "Checkout could not start just now. Please try again later.",
});

/** The single-person plans. A shared plan is set up on the Akana site. */
export type TenantMembershipPlan = Extract<MembershipPlan, "monthly" | "yearly">;

export function isTenantMembershipPlan(v: unknown): v is TenantMembershipPlan {
  return v === "monthly" || v === "yearly";
}

const HOST = /^[a-z0-9]([a-z0-9.-]{0,251}[a-z0-9])?(:[0-9]{1,5})?$/;
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/**
 * The origin the reader comes back to. Built from the host the request
 * resolved to (lib/tenant-reader.ts tenantRequest: the Host header, checked
 * by the resolver to belong to this tenant), never from a forwarded header,
 * a form field or the browser. https, except a local development host.
 */
export function tenantCheckoutOrigin(host: string): string | null {
  const h = host.trim().toLowerCase();
  if (!HOST.test(h)) return null;
  const bare = h.replace(/:[0-9]+$/, "");
  const local = bare === "localhost" || bare.endsWith(".localhost");
  return `${local ? "http" : "https"}://${h}`;
}

export interface TenantCheckoutUrls {
  successUrl: string;
  cancelUrl: string;
}

/** Success and cancel addresses for a workbook: both on the tenant host. */
export function tenantWorkbookUrls(origin: string, slug: string): TenantCheckoutUrls {
  if (!SLUG.test(slug)) throw new Error("bad slug");
  return {
    successUrl: `${origin}/paid?session_id={CHECKOUT_SESSION_ID}&w=${slug}`,
    cancelUrl: `${origin}/buy/${slug}?cancelled=1`,
  };
}

/** Success and cancel addresses for a membership, with the workbook the reader came from if any. */
export function tenantMembershipUrls(origin: string, from: string | null): TenantCheckoutUrls {
  const w = from && SLUG.test(from) ? from : null;
  return {
    successUrl: `${origin}/paid?session_id={CHECKOUT_SESSION_ID}&m=1${w ? `&w=${w}` : ""}`,
    cancelUrl: `${origin}/join?cancelled=1${w ? `&w=${w}` : ""}`,
  };
}

/** The site's name as Stripe and the pages show it: printable, one line, at most 80 characters. */
export function cleanSiteName(name: string): string {
  const one = name.replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim();
  return one.length > 80 ? `${one.slice(0, 79).trimEnd()}…` : one;
}

/** "on <site>, powered by Akana". The site's name and nothing about a workbook. */
export function poweredByLine(siteName: string): string {
  return `on ${cleanSiteName(siteName)}, powered by ${brand.name}`;
}

/** The description Stripe shows and keeps for a workbook: the AK code and the site. */
export function tenantWorkbookDescription(code: string, siteName: string): string {
  return `${code} ${poweredByLine(siteName)}`;
}

/** The description Stripe keeps for a membership bought on a tenant site. */
export function tenantMembershipDescription(siteName: string): string {
  return `${brand.name} membership ${poweredByLine(siteName)}`;
}

/**
 * RX2-5: a tenant session can be paid for 30 minutes (Stripe's shortest),
 * not Stripe's default 24 hours, so a session made before the site was
 * suspended or its checkout switched off soon stops being payable. The
 * webhook refuses and refunds one completed in that time all the same. The
 * time is rounded up to the minute, so a retry inside the idempotency
 * window (60 seconds) sends the same parameters.
 */
export const TENANT_SESSION_MINUTES = 30;

export function tenantSessionExpiresAt(now: Date): number {
  return (Math.floor(now.getTime() / 60_000) + 1) * 60 + TENANT_SESSION_MINUTES * 60;
}

export interface TenantSaleMeta {
  userId: string;
  /** The tenant the entitlement belongs to: the workbook's own, or the marketplace for a membership. */
  entitlementTenantId: string;
  /** The white-label site the sale is made on. */
  saleTenantId: string;
  consentId: number;
  consentVersion: string;
}

/** Session metadata: ids and versions only. The webhook checks sale_tenant_id against the purchase row. */
export function tenantSaleMetadata(m: TenantSaleMeta): Record<string, string> {
  return {
    user_id: m.userId,
    tenant_id: m.entitlementTenantId,
    sale_tenant_id: m.saleTenantId,
    ...consentMetadata(m.consentId, m.consentVersion),
  };
}

export interface TenantWorkbookSessionInput extends TenantSaleMeta {
  workbookId: string;
  code: string;
  siteName: string;
  price: Pick<Price, "currency" | "amountMinor">;
  email: string | null;
  urls: TenantCheckoutUrls;
  /** Unix seconds: tenantSessionExpiresAt. */
  expiresAt: number;
}

/** The Checkout Session for one workbook. Same shape as the Akana site's, with the site named. */
export function tenantWorkbookSessionParams(i: TenantWorkbookSessionInput): Stripe.Checkout.SessionCreateParams {
  const description = tenantWorkbookDescription(i.code, i.siteName);
  return {
    mode: "payment",
    line_items: [
      {
        quantity: 1,
        price_data: {
          currency: i.price.currency.toLowerCase(),
          unit_amount: i.price.amountMinor,
          tax_behavior: "inclusive",
          product_data: { name: `${brand.name} workbook`, description },
        },
      },
    ],
    automatic_tax: { enabled: true },
    allow_promotion_codes: true,
    tax_id_collection: { enabled: true },
    payment_intent_data: { description },
    custom_text: { submit: { message: WORKBOOK_SUBMIT_NOTICE } },
    customer_email: i.email ?? undefined,
    client_reference_id: i.userId,
    metadata: { ...tenantSaleMetadata(i), workbook_id: i.workbookId, code: i.code },
    success_url: i.urls.successUrl,
    cancel_url: i.urls.cancelUrl,
    expires_at: i.expiresAt,
  };
}

export interface TenantMembershipSessionInput extends TenantSaleMeta {
  plan: TenantMembershipPlan;
  priceId: string;
  siteName: string;
  email: string | null;
  customerId: string | null;
  urls: TenantCheckoutUrls;
  trial: { days: number; notice: string } | null;
  yearlyTotal: string | null;
  /** Unix seconds: tenantSessionExpiresAt. */
  expiresAt: number;
}

/** The Checkout Session for an Akana membership bought on a tenant site. The Akana site's parameters, with the site named. */
export function tenantMembershipSessionParams(i: TenantMembershipSessionInput): Stripe.Checkout.SessionCreateParams {
  const base = membershipCheckoutParams({
    plan: i.plan,
    priceId: i.priceId,
    userId: i.userId,
    tenantId: i.entitlementTenantId,
    email: i.email,
    customerId: i.customerId,
    successUrl: i.urls.successUrl,
    cancelUrl: i.urls.cancelUrl,
    trial: i.trial,
    yearlyTotal: i.yearlyTotal,
  });
  const meta = { ...base.metadata, ...tenantSaleMetadata(i) };
  return {
    ...base,
    metadata: meta,
    subscription_data: { ...base.subscription_data, description: tenantMembershipDescription(i.siteName), metadata: meta },
    expires_at: i.expiresAt,
  };
}

const SHORT = /^[a-z0-9][a-z0-9._-]{0,59}$/;

function field(fd: { get(name: string): unknown }, name: string): string | null {
  const v = fd.get(name);
  return typeof v === "string" && SHORT.test(v) ? v : null;
}

/**
 * The fields the buy form may send, and nothing else. No tenant, price,
 * user or address is read from the form: those come from the request's
 * host, the database and the verified session.
 */
export function parseTenantBuyForm(fd: { get(name: string): unknown }): { slug: string; terms: string | null; consent: string | null } | null {
  const slug = fd.get("workbook");
  if (typeof slug !== "string" || !SLUG.test(slug) || slug.length > 120) return null;
  return { slug, terms: field(fd, "terms"), consent: field(fd, "consent") };
}

/** The fields the membership form may send, and nothing else. */
/** The form fields that carry the payment acknowledgement: the version and the exact words shown beside the box. */
export const TENANT_PAYMENT_VERSION_FIELD = "payment_version";
export const TENANT_PAYMENT_TEXT_FIELD = "payment_text";
/** The box itself. Ticked sends "yes"; the words travel in a hidden field so the server checks what was shown. */
export const TENANT_PAYMENT_ACK_FIELD = "payment_ack";

export interface TenantJoinForm {
  plan: TenantMembershipPlan;
  from: string | null;
  terms: string | null;
  consent: string | null;
  /** Null unless the box was ticked. */
  payment: { version: string; text: string } | null;
}

export function parseTenantJoinForm(fd: { get(name: string): unknown }): TenantJoinForm | null {
  const plan = fd.get("plan");
  if (!isTenantMembershipPlan(plan)) return null;
  const from = fd.get("from");
  const version = field(fd, TENANT_PAYMENT_VERSION_FIELD);
  const textRaw = fd.get(TENANT_PAYMENT_TEXT_FIELD);
  const text = typeof textRaw === "string" && textRaw.length > 0 && textRaw.length <= 300 ? textRaw : null;
  const payment = fd.get(TENANT_PAYMENT_ACK_FIELD) === "yes" && version && text ? { version, text } : null;
  return { plan, from: typeof from === "string" && SLUG.test(from) && from.length <= 120 ? from : null, terms: field(fd, "terms"), consent: field(fd, "consent"), payment };
}

/** Where a refused checkout sends the reader. Paths on this host only. */
export function tenantRefusalPath(reason: TenantCheckoutRefusal, back: string): string {
  if (reason === "signed_out") return `/sign-in?next=${encodeURIComponent(back)}`;
  if (reason === "gates") return `/welcome?next=${encodeURIComponent(back)}`;
  return `${back}${back.includes("?") ? "&" : "?"}error=${reason}`;
}
