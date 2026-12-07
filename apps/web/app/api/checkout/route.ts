import { NextResponse, type NextRequest } from "next/server";
import { readBoundedJson, SMALL_BODY_MAX_BYTES } from "@/lib/request-body";
import type Stripe from "stripe";
import { z } from "zod";
import { getReaderSession } from "@/lib/auth";
import { NO_STORE } from "@/lib/enrolment";
import { marketFor } from "@/lib/markets";
import { marketPriceFor, pricePointFromRow } from "@/lib/pricing";
import { getStripe } from "@/lib/stripe";
import { createAdminClient } from "@/lib/supabase/admin";
import { createUserClient } from "@/lib/supabase/server";
import { countFunnelEvent } from "@/lib/funnel";
import { tenantIdForRequest } from "@/lib/tenant-id";
import { checkoutTermsDecision } from "@/lib/terms";
import { acceptReaderTerms } from "@/lib/terms-server";
import { CHECKOUT_BUSY_MESSAGE, hitSelf } from "@/lib/limits";
import { WORKBOOK_SUBMIT_NOTICE, checkoutConsentDecision, consentMetadata } from "@/lib/checkout-consent";
import { linkCheckoutConsent, recordCheckoutConsent } from "@/lib/checkout-consent-server";
import { PROMO_MESSAGES, discountedMinor } from "@/lib/promo-code";
import { lookupPromoCode } from "@/lib/promo-code-server";
import { ownOrigin } from "@/lib/site-url";
import { checkoutIdempotencyKey } from "@/lib/checkout-idempotency";
import { ALREADY_PAID_MESSAGE, settleOpenCheckouts } from "@/lib/checkout-open";

/**
 * Single workbook checkout (F-096). POST /api/checkout { workbook: slug }
 * -> { url } for Stripe's hosted Checkout page.
 *
 * Refuses (409, plain message) a demo title (F-114), a workbook with no
 * price point or a placeholder price (D1 to D4 open), and a title the reader
 * already holds. 401 without a session, 404 for an unknown slug or tenant.
 *
 * The body carries the reader terms version shown by the pay button. A
 * missing or out of date version is refused (409, code terms_required or
 * terms_changed), and the acceptance is recorded before Stripe is called
 * (F-122).
 *
 * The body also carries the version of the immediate-access consent the
 * reader ticked (docs/legal/refund-policy.md, section 1). Missing or out of
 * date is refused (409, code consent_required or consent_changed). The
 * consent is recorded in public.checkout_consents (0019) before Stripe is
 * called, its id goes into the session metadata, and the row is linked to
 * the Checkout Session once it exists. No record, no checkout.
 *
 * The price is marketPriceFor(), the same function the paywall uses (F-094):
 * the market's own currency where price_points has a figure, otherwise GBP.
 *
 * Stripe never sees a title. The line item is "Akana workbook" with the AK
 * code as its description, so statements and receipts carry the code only
 * (F-092, F-098). Stripe Tax, promotion codes and the tax id field are on.
 *
 * The body may carry a promotion code from the /code page (item 5.9). It is
 * looked up in Stripe again here, never trusted from the page, and pinned to
 * the session as its discount, so the total the page showed is the total
 * charged. Stripe does not allow a pinned discount and the code box
 * together, so the box is off for that session. An unknown code is refused
 * (409, code promo_invalid) rather than quietly charging full price.
 *
 * Why the admin client: readers have no insert grant on public.purchases
 * (0004). The pending row is written here with the service role after the
 * session and tenant checks above have passed under RLS, so the webhook can
 * find the purchase by Checkout Session id and grant the entitlement. The
 * workbook and price lookups stay on the reader's own client so RLS decides
 * what they can buy.
 */
export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// terms: the reader terms version shown next to the pay button (F-122).
// consent: the immediate-access wording version the reader ticked (0019).
const Body = z
  .object({
    workbook: z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/),
    terms: z.string().max(40).optional(),
    consent: z.string().max(60).optional(),
    // A promotion code from the /code page (item 5.9), checked again against Stripe.
    code: z.string().max(40).optional(),
  })
  .strict();

interface WorkbookRow {
  id: string;
  code: string;
  slug: string;
  tenant_id: string;
  is_demo: boolean;
  status: string;
  price_point_id: string | null;
  in_membership: boolean;
}

interface PricePointRow {
  id: string;
  kind: string;
  amounts: unknown;
  stripe_price_id: string | null;
  active: boolean;
}

function refuse(message: string, status = 409) {
  return NextResponse.json({ error: message }, { status, headers: NO_STORE });
}

export async function POST(request: NextRequest) {
  const session = await getReaderSession();
  if (!session) return refuse("Sign in to buy a workbook.", 401);

  const tenantId = await tenantIdForRequest();
  if (!tenantId) return refuse("Unknown storefront.", 404);

  // Review AS-01: a small JSON body, read with a hard cap.
  const body = await readBoundedJson(request, SMALL_BODY_MAX_BYTES);
  if (!body.ok) return refuse("Invalid request.", body.status);
  const parsed = Body.safeParse(body.value);
  if (!parsed.success) return refuse("Invalid request.", 400);
  const terms = checkoutTermsDecision(parsed.data.terms);
  if (!terms.ok) return NextResponse.json({ error: terms.error, code: terms.code }, { status: terms.status, headers: NO_STORE });
  const consent = checkoutConsentDecision("workbook", parsed.data.consent);
  if (!consent.ok) return NextResponse.json({ error: consent.error, code: consent.code }, { status: consent.status, headers: NO_STORE });

  const supabase = await createUserClient();
  const { data: wb, error: wbErr } = await supabase
    .from("workbooks")
    .select("id, code, slug, tenant_id, is_demo, status, price_point_id, in_membership")
    .eq("slug", parsed.data.workbook)
    .maybeSingle();
  if (wbErr) return refuse("Could not load the workbook.", 500);
  if (!wb) return refuse("Workbook not found.", 404);
  const workbook = wb as WorkbookRow;

  if (workbook.is_demo) return refuse("Demo workbooks cannot be bought.");
  if (workbook.status !== "live") return refuse("This workbook is not on sale.");
  // The entitlement check reads the workbook's own tenant (0004), so a
  // purchase on another storefront would not open the content. White-label
  // listings arrive in week 2 with their own rule.
  if (workbook.tenant_id !== tenantId) return refuse("This workbook is not sold on this storefront.");
  if (!workbook.price_point_id) return refuse("Price to be confirmed.");

  const { data: pp, error: ppErr } = await supabase
    .from("price_points")
    .select("id, kind, amounts, stripe_price_id, active")
    .eq("id", workbook.price_point_id)
    .maybeSingle();
  if (ppErr) return refuse("Could not load the price.", 500);
  const point = pp ? pricePointFromRow(pp as PricePointRow) : null;
  if (!point || !point.active) return refuse("Price to be confirmed.");

  const { data: profile } = await supabase.from("profiles").select("country").eq("user_id", session.userId).maybeSingle();
  const market = marketFor((profile?.country as string | null | undefined) ?? null);
  const price = marketPriceFor({ pricePointId: point.id, isDemo: false }, market, { [point.id]: point });
  if (!price) return refuse("Price to be confirmed.");

  const { data: owned } = await supabase
    .from("entitlements")
    .select("id, source, ends_at")
    .eq("user_id", session.userId)
    .eq("tenant_id", tenantId)
    .eq("status", "active")
    .or(`workbook_id.eq.${workbook.id},workbook_id.is.null`);
  // A membership row covers only titles in the membership (migration 0009),
  // so a member may still buy a title outside it. An organisation seat
  // (team_seat, 0024) never counts: it is scoped to a licence and ends with
  // it, so the reader may buy a title to keep.
  const now = Date.now();
  const covers = ((owned ?? []) as { source: string; ends_at: string | null }[]).some(
    (e) => e.source !== "team_seat" && (!e.ends_at || Date.parse(e.ends_at) > now) && ((e.source !== "membership" && e.source !== "gift") || workbook.in_membership),
  );
  if (covers) return refuse("You already have this workbook.");

  // MO-03: an earlier session for this title in another tab is expired before a new one is made; a paid one stops this checkout.
  if ((await openCheckouts(session.userId, tenantId, workbook.id)) === "paid") {
    return NextResponse.json({ error: ALREADY_PAID_MESSAGE, code: "already_paid" }, { status: 409, headers: NO_STORE });
  }

  // Item 5.9: the code the page showed, looked up again so the page cannot name a discount Stripe would not give.
  let promotionCodeId: string | null = null;
  if (parsed.data.code) {
    const promo = await lookupPromoCode(parsed.data.code, `checkout:${session.userId}`);
    if (!promo.ok) {
      return NextResponse.json({ error: PROMO_MESSAGES[promo.reason], code: "promo_invalid" }, { status: 409, headers: NO_STORE });
    }
    if (discountedMinor(price, promo.offer) === null) {
      return NextResponse.json({ error: PROMO_MESSAGES.notForThis, code: "promo_invalid" }, { status: 409, headers: NO_STORE });
    }
    promotionCodeId = promo.offer.id;
  }

  // F-143: at most 10 Checkout Sessions an hour per reader (0027), counted before anything is recorded.
  if (!(await hitSelf(supabase, "checkout_user"))) {
    return NextResponse.json({ error: CHECKOUT_BUSY_MESSAGE, code: "rate_limited" }, { status: 429, headers: NO_STORE });
  }
  // F-122: the acceptance is recorded before payment starts. No record, no checkout.
  if (!(await acceptReaderTerms("checkout", tenantId))) return refuse("Could not start checkout.", 500);
  // The immediate-access consent, recorded the same way before payment starts.
  const consentId = await recordCheckoutConsent({ kind: "workbook", version: consent.version, tenantId, workbookId: workbook.id });
  if (consentId === null) return refuse("Could not start checkout.", 500);

  const origin = siteOrigin(request);
  let stripe;
  try {
    stripe = getStripe();
  } catch {
    return refuse("Payments are not configured.", 503);
  }

  let checkout;
  try {
    const params: Stripe.Checkout.SessionCreateParams = {
    mode: "payment",
    line_items: [
      {
        quantity: 1,
        price_data: {
          currency: price.currency.toLowerCase(),
          unit_amount: price.amountMinor,
          tax_behavior: "inclusive",
          product_data: { name: "Akana workbook", description: workbook.code },
        },
      },
    ],
    automatic_tax: { enabled: true },
    ...(promotionCodeId ? { discounts: [{ promotion_code: promotionCodeId }] } : { allow_promotion_codes: true }),
    tax_id_collection: { enabled: true },
    custom_text: { submit: { message: WORKBOOK_SUBMIT_NOTICE } },
    customer_email: session.email ?? undefined,
    client_reference_id: session.userId,
    metadata: {
      user_id: session.userId,
      tenant_id: tenantId,
      workbook_id: workbook.id,
      code: workbook.code,
      ...consentMetadata(consentId, consent.version),
    },
    success_url: `${origin}/read/${workbook.slug}?paid=1&session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: `${origin}/w/${workbook.slug}`,
  };
    // L6: one session for one attempt, however often the request is sent.
    checkout = await stripe.checkout.sessions.create(params, { idempotencyKey: checkoutIdempotencyKey("workbook", session.userId, params) });
  } catch (err) {
    // A Stripe refusal (for example Stripe Tax not set up) is logged by code, not
    // message, and the reader gets the same plain line as the other refusals.
    const code = err instanceof Error && "code" in err ? String((err as { code?: unknown }).code ?? "") : "";
    console.error("checkout: stripe refused", { code, type: err instanceof Error ? err.name : typeof err });
    return refuse("Could not start checkout.", 502);
  }

  // Tie the consent to this session. If that fails, do not leave a payable session behind.
  if (!(await linkCheckoutConsent(consentId, checkout.id))) {
    await expireQuietly(stripe, checkout.id);
    return refuse("Could not start checkout.", 500);
  }

  const admin = createAdminClient();
  // 6.4: a buyer who came through the author's own link is a sale on the author_link channel (0039, 0052).
  const channel = await authorLinkChannel(admin, session.userId, workbook.id);
  const { error: insErr } = await admin.from("purchases").insert({
    user_id: session.userId,
    tenant_id: tenantId,
    workbook_id: workbook.id,
    kind: "workbook",
    price_point_id: point.id,
    stripe_checkout_session_id: checkout.id,
    currency: price.currency,
    amount_minor: price.amountMinor,
    status: "pending",
    ...(channel ? { channel: "author_link" } : {}),
  });
  if (insErr) {
    // Do not leave a payable session with no purchase row behind it.
    await expireQuietly(stripe, checkout.id);
    console.error("checkout: purchase insert failed", { session: checkout.id, code: insErr.code });
    return refuse("Could not start checkout.", 500);
  }

  if (!checkout.url) return refuse("Could not start checkout.", 500);
  // F-141: a daily count, ids only, unless the visitor has opted out.
  await countFunnelEvent(supabase, "checkout_started", { tenantId, workbookId: workbook.id, headers: request.headers, cookies: request.cookies, userId: session.userId });
  return NextResponse.json({ url: checkout.url }, { headers: NO_STORE });
}

/** True when this buyer used the link of the organisation that publishes the workbook. Never blocks checkout. */
async function authorLinkChannel(admin: ReturnType<typeof createAdminClient>, userId: string, workbookId: string): Promise<boolean> {
  try {
    const { data: wb } = await admin.from("workbooks").select("org_id").eq("id", workbookId).maybeSingle();
    const orgId = (wb as { org_id?: string } | null)?.org_id;
    if (!orgId) return false;
    const { data } = await admin.rpc("author_link_channel", { p_user: userId, p_org: orgId });
    return data === true;
  } catch {
    return false;
  }
}

/** MO-03: settle the reader's pending sessions for this title from the last day. Never blocks checkout on a lookup failure: the webhook refunds a duplicate. */
async function openCheckouts(userId: string, tenantId: string, workbookId: string): Promise<"clear" | "paid"> {
  try {
    const since = new Date(Date.now() - 25 * 3600 * 1000).toISOString();
    const { data, error } = await createAdminClient()
      .from("purchases")
      .select("stripe_checkout_session_id")
      .eq("user_id", userId)
      .eq("tenant_id", tenantId)
      .eq("workbook_id", workbookId)
      .eq("kind", "workbook")
      .eq("status", "pending")
      .gte("created_at", since);
    if (error) throw new Error(error.code ?? "unknown");
    const ids = ((data ?? []) as { stripe_checkout_session_id: string | null }[]).map((r) => r.stripe_checkout_session_id).filter((x): x is string => Boolean(x));
    if (!ids.length) return "clear";
    const stripe = getStripe();
    return await settleOpenCheckouts({ retrieve: (id) => stripe.checkout.sessions.retrieve(id), expire: (id) => stripe.checkout.sessions.expire(id) }, ids);
  } catch (err) {
    console.error("checkout: open session check failed", err instanceof Error ? err.message : "unknown");
    return "clear";
  }
}

async function expireQuietly(stripe: ReturnType<typeof getStripe>, id: string): Promise<void> {
  try {
    await stripe.checkout.sessions.expire(id);
  } catch {
    // the session expires on its own within 24 hours
  }
}

/** The public origin for the redirect URLs: one of this deployment's own configured addresses (lib/site-url.ts). Review L2. */
function siteOrigin(request: NextRequest): string {
  return ownOrigin(request.headers);
}
