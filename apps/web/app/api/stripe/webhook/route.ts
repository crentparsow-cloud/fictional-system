import { NextResponse, type NextRequest } from "next/server";
import type Stripe from "stripe";
import { CANCEL_EMAIL_FAILED, confirmationNotSent } from "@/lib/cancellation-confirm";
import { sendMembershipNotice } from "@/lib/membership-email";
import { sendPurchaseEmail, type TrialExtras } from "@/lib/purchase-email";
import { loadFirstWeekPlan } from "@/lib/first-week-plan-server";
import { PRICE_LADDER } from "@/lib/pricing";
import { cancelInCoolingOff } from "@/lib/membership-refund";
import { closeDuplicateSubscription, TENANT_SALE_CLOSE } from "@/lib/duplicate-subscription";
import { getStripe, getWebhookSecret } from "@/lib/stripe";
import { checkStripeEvent } from "@/lib/stripe-event-guard";
import { readBoundedText, WEBHOOK_BODY_MAX_BYTES } from "@/lib/request-body";
import {
  DuplicateLiveSubscriptionError,
  handleStripeEvent,
  SubscriptionInsertRaceError,
  type DisputeResult,
  type MoneyRepo,
  type OpsNotice,
  type GrantDetails,
  type MembershipConfirmedNotice,
  type MembershipNotice,
  type MembershipRepo,
  type PurchaseRef,
  type PurchaseRepo,
  type ReaderMailNotice,
} from "@/lib/stripe-webhook";
import { createAdminClient } from "@/lib/supabase/admin";
import { countFunnelEvent, membershipFunnelEvent } from "@/lib/funnel";
import { mailLog } from "@/lib/mail-ops";
import { reportOps } from "@/lib/ops-alerts";
import { handleConnectWebhook, isConnectEvent } from "@/lib/payouts/connect-route";
import { ledgerRepo } from "@/lib/money/ledger-repo";
import { handleOrgBillingWebhook, isOrgBillingEvent } from "@/lib/org-billing-webhook";
import { growthAfterStripeEvent } from "@/lib/growth-webhook";
import { growthContext } from "@/lib/referral-stripe";
import { handleConversionEvent } from "@/lib/conversion-webhook";
import { linkOrigin } from "@/lib/site-url";

/**
 * Stripe platform webhook (F-096). POST /api/stripe/webhook
 *
 * The signature is checked against STRIPE_WEBHOOK_SECRET over the raw body.
 * In the App Router there is no body parser to switch off: request.text()
 * returns the bytes as sent, which is what constructEvent needs. The Node
 * runtime is required because the stripe package uses Node crypto.
 *
 * Handled: checkout.session.completed and async_payment_succeeded grant the
 * entitlement through app.grant_purchase_entitlement (rpc, admin client);
 * async_payment_failed marks the purchase failed; charge.refunded marks it
 * refunded and revokes through app.revoke_purchase_entitlement. Everything
 * else is acknowledged and ignored.
 *
 * Membership (F-097): customer.subscription.created, .updated and .deleted
 * upsert public.subscriptions through app.upsert_subscription, which keeps
 * the membership entitlement in step; invoice.paid and
 * invoice.payment_failed record the invoice through
 * app.record_subscription_invoice. A failed renewal sends the payment_failed
 * email, best effort, with no title in it (F-098). invoice.upcoming for an
 * annual membership sends the renewal_notice reminder (DMCC subscription
 * regime), once per subscription and renewal date: the dedupe key is claimed
 * in public.email_claims (migration 0010) before the send.
 *
 * A portal cancel within 14 days of the membership starting ends it now and
 * refunds the unused days pro rata (refund policy section 2,
 * lib/membership-refund.ts). A Stripe error there is a 500, so Stripe
 * retries; the refund is guarded once per invoice. The cancellation email
 * follows, with the refund, once per subscription. An ordinary cancel at
 * period end sends the cancellation email with the end date, once. A cancel
 * made by account deletion sends none: account_deleted covers it.
 *
 * Royalty ledger (F-100, migration 0021): paid purchases and invoices,
 * refunds and disputes (charge.dispute.created and .closed) write ledger
 * rows through lib/money/ledger-repo.ts.
 *
 * Confirmation emails (0031 mail gaps): purchase_lifetime when a single
 * purchase is paid, purchase_membership on the first paid membership
 * invoice, and refund_confirmed on charge.refunded for a single purchase
 * (a dashboard refund included), each once through public.email_claims.
 * The refund key is refund:<re_ id>, the one the refund console claims, so
 * the two never both send. Best effort, like the membership emails.
 *
 * Review of 21 November 2026 (migration 0075). A second live membership for
 * one reader is cancelled and refunded in Stripe (M9). A dispute suspends
 * what the payment gave, a win gives it back, and staff are alerted (M10).
 * A failed refund reopens a workbook the refund had closed and alerts staff
 * (L7). These need charge.dispute.created, charge.dispute.closed and
 * refund.failed (or charge.refund.updated) on the platform endpoint; until
 * they are added Stripe does not send them and nothing here changes.
 *
 * Always 200 once the signature is good,
 * so Stripe does not retry what we have already handled; a database error
 * is a 500 so Stripe does retry.
 *
 * Logs carry ids only: event id, type, action, purchase id.
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  const signature = request.headers.get("stripe-signature");
  if (!signature) return NextResponse.json({ error: "missing_signature" }, { status: 400 });

  // Review AS-01: read with a hard cap before the signature is checked.
  const read = await readBoundedText(request, WEBHOOK_BODY_MAX_BYTES);
  if (!read.ok) return NextResponse.json({ error: read.error }, { status: read.status });
  const raw = read.value;
  // Connect events (F-099) may come from a Connect endpoint with its own
  // secret. Review MO-12: that secret is good for Connect events only, and
  // every event must match the mode of the secret key (lib/stripe-event-guard.ts).
  const checked = checkStripeEvent({
    raw,
    signature,
    platformSecret: getWebhookSecret(),
    connectSecret: process.env.STRIPE_CONNECT_WEBHOOK_SECRET,
    secretKey: process.env.STRIPE_SECRET_KEY,
    construct: (body, sig, secret) => getStripe().webhooks.constructEvent(body, sig, secret),
  });
  if (!checked.ok) {
    console.warn("stripe webhook: event refused", { reason: checked.reason });
    return NextResponse.json({ error: checked.reason }, { status: 400 });
  }
  const event: Stripe.Event = checked.event;

  // Connected account events (account.updated, payout bank changes) go to lib/payouts.
  if (isConnectEvent(event)) return handleConnectWebhook(event, siteOrigin(request));
  // Organisation billing (F-220, migration 0030): lib/org-billing-webhook.ts.
  if (isOrgBillingEvent(event)) return handleOrgBillingWebhook(event);
  // Gifts (5.6, 5.7) and Theme bundles (5.8): lib/conversion-webhook.ts. Null means the event is neither.
  const conversion = await handleConversionEvent(event, siteOrigin(request));
  if (conversion) return conversion;

  try {
    const admin = createAdminClient();
    const outcome = await handleStripeEvent(event, supabaseRepo(admin), membershipRepo(admin), ledgerRepo(admin, getStripe()), moneyRepo(admin));
    const { notify, mail, alerts, ...logged } = outcome;
    console.info("stripe webhook", logged);
    // 0075: a dispute, a failed refund or a closed duplicate is raised with staff. Never throws.
    for (const a of alerts ?? []) await raise(admin, a);
    if (notify) await sendNotice(admin, notify, siteOrigin(request));
    for (const n of mail ?? []) await sendMail(admin, n, siteOrigin(request));
    if (outcome.action === "granted") await countPurchase(admin, event);
    if (outcome.action === "subscription_applied" || outcome.action === "cooling_off_cancelled") await countMembership(admin, event);
    // Growth (6.3, 13.11, 14.13): the author share, referral rewards and credit. Throws on a failure so Stripe retries.
    const growth = await growthAfterStripeEvent(event, growthContext(admin, getStripe()), { action: outcome.action, subscriptionId: outcome.subscriptionId ?? null });
    if (growth.length > 0) console.info("stripe webhook growth", { event: event.id, done: growth });
    return NextResponse.json({ received: true, action: outcome.action });
  } catch (err) {
    console.error("stripe webhook: handler failed", { event: event.id, type: event.type, reason: err instanceof Error ? err.message : "unknown" });
    // F-142: one alert email when this opens an alert. Never throws.
    try {
      await reportOps(createAdminClient(), "webhook_failure", "api/stripe/webhook", "handler_failed");
    } catch {
      console.error("stripe webhook: ops report unavailable");
    }
    return NextResponse.json({ error: "handler_failed" }, { status: 500 });
  }
}

/**
 * The repository over the service role client. Readers have no write grant
 * on purchases or entitlements; the SQL functions check that the caller is
 * the service role before they change anything.
 */
type Admin = ReturnType<typeof createAdminClient>;

function supabaseRepo(admin: Admin): PurchaseRepo {
  const find = async (column: string, value: string): Promise<PurchaseRef | null> => {
    const { data, error } = await admin.from("purchases").select("id, status, user_id, sale_tenant_id").eq(column, value).maybeSingle();
    if (error) throw new Error(`purchases lookup failed: ${error.code ?? error.message}`);
    const row = data as { id: string; status: PurchaseRef["status"]; user_id: string | null; sale_tenant_id: string | null } | null;
    // sale_tenant_id (0083): the webhook checks it against the session metadata before granting.
    return row ? { id: row.id, status: row.status, userId: row.user_id, saleTenantId: row.sale_tenant_id ?? null } : null;
  };
  return {
    findBySessionId: (id) => find("stripe_checkout_session_id", id),
    findByPaymentIntentId: (id) => find("stripe_payment_intent_id", id),
    async grant(purchaseId: string, d: GrantDetails) {
      const { error } = await admin.rpc("grant_purchase_entitlement", {
        p_purchase: purchaseId,
        p_payment_intent: d.paymentIntentId,
        p_subscription: d.subscriptionId,
        p_amount_minor: d.amountMinor,
        p_tax_minor: d.taxMinor,
        p_currency: d.currency,
      });
      if (error) throw new Error(`grant failed: ${error.code ?? error.message}`);
    },
    async revoke(purchaseId: string, reason: string) {
      const { error } = await admin.rpc("revoke_purchase_entitlement", { p_purchase: purchaseId, p_reason: reason });
      if (error) throw new Error(`revoke failed: ${error.code ?? error.message}`);
    },
    async markFailed(purchaseId: string) {
      const { error } = await admin.from("purchases").update({ status: "failed" }).eq("id", purchaseId).eq("status", "pending");
      if (error) throw new Error(`mark failed failed: ${error.code ?? error.message}`);
    },
    // Email lookups never fail the webhook: no address means no email.
    async readerContact(userId: string) {
      try {
        const { data, error } = await admin.auth.admin.getUserById(userId);
        if (error || !data?.user?.email) return null;
        const { data: profile } = await admin.from("profiles").select("display_name").eq("user_id", userId).maybeSingle();
        return { email: data.user.email, name: (profile as { display_name?: string | null } | null)?.display_name ?? null };
      } catch {
        return null;
      }
    },
    // MO-03 (0079): the later of two paid purchases of one title is marked and refunded in full.
    async markDuplicate(purchaseId: string) {
      const { data, error } = await admin.rpc("purchase_mark_duplicate", { p_purchase: purchaseId });
      if (error) throw new Error(`purchase_mark_duplicate failed: ${error.code ?? error.message}`);
      return typeof data === "string" && data ? data : null;
    },
    async refundDuplicate(purchaseId: string, paymentIntentId: string) {
      const stripe = getStripe();
      const existing = await stripe.refunds.list({ payment_intent: paymentIntentId, limit: 100 });
      if (existing.data.some((r) => r.status !== "failed" && r.status !== "canceled" && r.metadata?.akana_reason === "duplicate_purchase")) return "already_refunded";
      await stripe.refunds.create(
        { payment_intent: paymentIntentId, reason: "duplicate", metadata: { akana_reason: "duplicate_purchase", akana_purchase: purchaseId } },
        { idempotencyKey: `akana-duplicate-purchase-${purchaseId}` },
      );
      return "refunded";
    },
    // RX2-5 (0084): checkout on the sale's site, read when the payment completes.
    async tenantSaleOpen(saleTenantId: string) {
      const { data, error } = await admin.rpc("tenant_sale_open", { p_tenant: saleTenantId });
      if (error) throw new Error(`tenant_sale_open failed: ${error.code ?? error.message}`);
      return data === true;
    },
    async refuseTenantSale(purchaseId, s) {
      const stripe = getStripe();
      if (s.mode === "subscription" && s.subscriptionId) {
        await closeDuplicateSubscription(stripe, s.subscriptionId, TENANT_SALE_CLOSE);
      } else if (s.paymentIntentId) {
        const existing = await stripe.refunds.list({ payment_intent: s.paymentIntentId, limit: 100 });
        if (!existing.data.some((r) => r.status !== "failed" && r.status !== "canceled" && r.metadata?.akana_reason === "tenant_sale_refused")) {
          await stripe.refunds.create(
            { payment_intent: s.paymentIntentId, reason: "requested_by_customer", metadata: { akana_reason: "tenant_sale_refused", akana_purchase: purchaseId } },
            { idempotencyKey: `akana-tenant-sale-refused-${purchaseId}` },
          );
        }
      }
      const { error } = await admin.rpc("purchase_refuse_tenant_sale", { p_purchase: purchaseId, p_payment_intent: s.paymentIntentId });
      if (error) throw new Error(`purchase_refuse_tenant_sale failed: ${error.code ?? error.message}`);
    },
    async listRefunds(paymentIntentId: string) {
      try {
        const refunds = await getStripe().refunds.list({ payment_intent: paymentIntentId, limit: 100 });
        return refunds.data.map((r) => ({ id: r.id, amountMinor: r.amount, currency: r.currency, status: r.status ?? null }));
      } catch {
        return [];
      }
    },
  };
}

/** The membership side over the same service role client (migration 0009). */
function membershipRepo(admin: Admin): MembershipRepo {
  return {
    async upsertSubscription(st) {
      const { data, error } = await admin.rpc("upsert_subscription", {
        p_subscription: st.subscriptionId,
        p_customer: st.customerId,
        p_user: st.userId,
        p_tenant: st.tenantId,
        p_status: st.status,
        p_plan: st.plan,
        p_price: st.priceId,
        p_current_period_end: st.currentPeriodEnd,
        p_cancel_at_period_end: st.cancelAtPeriodEnd,
        p_cancel_at: st.cancelAt,
        p_canceled_at: st.canceledAt,
        p_ended_at: st.endedAt,
        p_observed_at: st.observedAt,
      });
      if (error) {
        // M9 (0075): the reader already has a live membership. The handler settles which one is the duplicate.
        if (error.code === "23505" && /subscriptions_one_live_idx/.test(`${error.message ?? ""} ${error.details ?? ""}`)) throw new DuplicateLiveSubscriptionError();
        // 23505: a concurrent delivery inserted the same new subscription first. The handler retries once.
        if (error.code === "23505") throw new SubscriptionInsertRaceError();
        throw new Error(`upsert_subscription failed: ${error.code ?? error.message}`);
      }
      const result = data as "applied" | "unchanged" | "stale" | "unlinked";
      // 14.25: the pause window (migration 0045). Recorded after the row exists; a stale or unlinked event leaves it alone.
      if (result === "applied" || result === "unchanged") {
        const { error: pauseError } = await admin.rpc("record_subscription_pause", {
          p_subscription: st.subscriptionId,
          p_from: st.pausedFrom,
          p_until: st.pausedUntil,
        });
        if (pauseError) throw new Error(`record_subscription_pause failed: ${pauseError.code ?? pauseError.message}`);
        // M11 (0075): the dates the cooling-off period is counted from, for the cancel page.
        const { error: windowError } = await admin.rpc("record_subscription_window", {
          p_subscription: st.subscriptionId,
          p_started_at: st.startedAt,
          p_trial_end: st.trialEnd,
        });
        // Until 0075 is applied the function is not there: the dates are picked up by a later event.
        if (windowError && !notInstalled(windowError)) throw new Error(`record_subscription_window failed: ${windowError.code ?? windowError.message}`);
      }
      return result;
    },
    async syncMembership(userId, tenantId) {
      const { error } = await admin.rpc("sync_membership_entitlement", { p_user: userId, p_tenant: tenantId });
      if (error) throw new Error(`sync_membership_entitlement failed: ${error.code ?? error.message}`);
    },
    async recordInvoice(r) {
      const { data, error } = await admin.rpc("record_subscription_invoice", {
        p_invoice: r.invoiceId,
        p_subscription: r.subscriptionId,
        p_status: r.status,
        p_currency: r.currency,
        p_amount_minor: r.amountMinor,
        p_tax_minor: r.taxMinor,
        p_billing_reason: r.billingReason,
        p_period_start: r.periodStart,
        p_period_end: r.periodEnd,
        p_at: r.at,
      });
      if (error) throw new Error(`record_subscription_invoice failed: ${error.code ?? error.message}`);
      // 0090: what the discounts took off, so the end of a lower price is seen. Until 0090 is applied it is picked up by a later event.
      if (data !== "unlinked" && r.status === "paid") {
        const { error: discountError } = await admin.rpc("record_invoice_discount", { p_invoice: r.invoiceId, p_discount_minor: r.discountMinor ?? 0 });
        if (discountError && !notInstalled(discountError)) throw new Error(`record_invoice_discount failed: ${discountError.code ?? discountError.message}`);
      }
      return data as "recorded" | "unchanged" | "unlinked";
    },
    async retrieveSubscription(id) {
      try {
        return await getStripe().subscriptions.retrieve(id);
      } catch {
        // fall back to the event's own copy
        return null;
      }
    },
    async cancelInCoolingOff(id, requestedAt, fullPriceFrom) {
      return cancelInCoolingOff(getStripe(), id, { now: new Date(), requestedAt, fullPriceFrom: fullPriceFrom ?? null });
    },
    async fullPriceFrom(id) {
      // 0090. Until it is applied the column is not there: no full-price window, as before.
      const { data, error } = await admin.from("subscriptions").select("full_price_from").eq("stripe_subscription_id", id).maybeSingle();
      const at = !error && data ? (data as { full_price_from: string | null }).full_price_from : null;
      return at && Number.isFinite(Date.parse(at)) ? new Date(at) : null;
    },
    async customerEmail(id) {
      try {
        const c = await getStripe().customers.retrieve(id);
        return "deleted" in c && c.deleted ? null : (c.email ?? null);
      } catch {
        return null;
      }
    },
    async otherLiveSubscriptions(st) {
      let userId = st.userId;
      let tenantId = st.tenantId;
      if (!userId || !tenantId) {
        // As upsert_subscription does: the reader is the one the customer's earlier subscription belongs to.
        const { data, error } = await admin.from("subscriptions").select("user_id, tenant_id").eq("stripe_customer_id", st.customerId).order("created_at", { ascending: false }).limit(1);
        if (error) throw new Error(`subscriptions lookup failed: ${error.code ?? error.message}`);
        const row = (data ?? [])[0] as { user_id: string; tenant_id: string } | undefined;
        if (!row) return [];
        userId = row.user_id;
        tenantId = row.tenant_id;
      }
      const { data, error } = await admin
        .from("subscriptions")
        .select("stripe_subscription_id")
        .eq("user_id", userId)
        .eq("tenant_id", tenantId)
        .in("status", ["trialing", "active", "past_due"]);
      if (error) throw new Error(`subscriptions lookup failed: ${error.code ?? error.message}`);
      return ((data ?? []) as { stripe_subscription_id: string }[]).map((r) => r.stripe_subscription_id);
    },
    async closeDuplicate(id) {
      return closeDuplicateSubscription(getStripe(), id);
    },
  };
}

/** PostgREST's answer for a function that does not exist yet: migration 0075 has not been applied. */
function notInstalled(error: { code?: string }): boolean {
  return error.code === "PGRST202";
}

const NOT_MATCHED: DisputeResult = { kind: "unmatched", status: "open", changed: false, subscriptionId: null };

/** Disputes and failed refunds over the service role client (migration 0075). */
function moneyRepo(admin: Admin): MoneyRepo {
  const result = (fn: string, data: unknown): DisputeResult => {
    const j = (data ?? {}) as { kind?: DisputeResult["kind"]; status?: DisputeResult["status"]; changed?: boolean; subscription?: string | null };
    if (!j.kind || !j.status) throw new Error(`${fn} failed: no result`);
    return { kind: j.kind, status: j.status, changed: j.changed === true, subscriptionId: j.subscription ?? null };
  };
  return {
    async openDispute(disputeId, paymentIntentId) {
      const { data, error } = await admin.rpc("dispute_open", { p_dispute: disputeId, p_payment_intent: paymentIntentId, p_invoice: null });
      if (error && notInstalled(error)) return NOT_MATCHED;
      if (error) throw new Error(`dispute_open failed: ${error.code ?? error.message}`);
      return result("dispute_open", data);
    },
    async closeDispute(disputeId, paymentIntentId, outcome) {
      const { data, error } = await admin.rpc("dispute_close", { p_dispute: disputeId, p_payment_intent: paymentIntentId, p_outcome: outcome, p_invoice: null });
      if (error && notInstalled(error)) return { ...NOT_MATCHED, status: outcome };
      if (error) throw new Error(`dispute_close failed: ${error.code ?? error.message}`);
      return result("dispute_close", data);
    },
    async endMembership(subscriptionId) {
      const stripe = getStripe();
      const sub = await stripe.subscriptions.retrieve(subscriptionId);
      if (sub.status === "canceled" || sub.status === "incomplete_expired") return;
      await stripe.subscriptions.cancel(subscriptionId, { invoice_now: false, prorate: false });
    },
    async refundedMinor(paymentIntentId) {
      const refunds = await getStripe().refunds.list({ payment_intent: paymentIntentId, limit: 100 });
      return refunds.data.filter((r) => r.status === "succeeded" || r.status === "pending").reduce((sum, r) => sum + r.amount, 0);
    },
    async restoreAfterFailedRefund(paymentIntentId, refundId, stillRefundedMinor) {
      const { data, error } = await admin.rpc("restore_after_failed_refund", { p_payment_intent: paymentIntentId, p_refund: refundId, p_still_refunded_minor: stillRefundedMinor });
      if (error && notInstalled(error)) return "none";
      if (error) throw new Error(`restore_after_failed_refund failed: ${error.code ?? error.message}`);
      return data as Awaited<ReturnType<MoneyRepo["restoreAfterFailedRefund"]>>;
    },
  };
}

/** One staff alert through lib/ops-alerts.ts. Best effort: reportOps never throws. */
async function raise(admin: Admin, a: OpsNotice): Promise<void> {
  await reportOps(admin, a.kind, a.source, a.code);
}

/**
 * The membership emails (F-097): payment_failed, renewal_notice and
 * cancellation. Best
 * effort: a send failure is logged and never turns into a webhook retry.
 * The templates carry the amount and the account link only, never a title
 * (F-098). The dedupe key is claimed in public.email_claims before the send
 * and released if it fails. Without RESEND_API_KEY the mailer records the
 * send in its dev transport and nothing leaves.
 */
async function sendNotice(admin: Admin, n: MembershipNotice, origin: string): Promise<void> {
  try {
    const env = process.env;
    const result = await sendMembershipNotice(n, origin, {
      env: {
        RESEND_API_KEY: env.RESEND_API_KEY,
        EMAIL_FROM: env.EMAIL_FROM,
        EMAIL_REPLY_TO: env.EMAIL_REPLY_TO,
        POSTAL_ADDRESS: env.POSTAL_ADDRESS,
        EMAIL_MODE: env.EMAIL_MODE,
        TEST_RECIPIENT: env.TEST_RECIPIENT,
      },
      async claim(key) {
        const { data, error } = await admin.rpc("claim_email", { p_key: key });
        if (error) throw new Error(`claim_email failed: ${error.code ?? error.message}`);
        return data === true;
      },
      async release(key) {
        const { error } = await admin.rpc("release_email", { p_key: key });
        if (error) console.error("membership_email_release_failed", { code: error.code ?? "unknown" });
      },
      log: mailLog("api/stripe/webhook", "membership_email"),
    });
    // R9: a cancellation the reader was not told about is raised at once; the daily run tries again.
    if (n.template === "cancellation" && confirmationNotSent(result)) await reportOps(admin, "webhook_failure", "api/stripe/webhook", CANCEL_EMAIL_FAILED);
  } catch (err) {
    console.error("membership_email_failed", { template: n.template, reason: err instanceof Error ? err.name : "unknown" });
    if (n.template === "cancellation") await reportOps(admin, "webhook_failure", "api/stripe/webhook", CANCEL_EMAIL_FAILED);
  }
}

/**
 * The confirmation emails (purchase, membership, refund). Best effort, like
 * sendNotice: claimed in public.email_claims before the send, released if
 * it fails, failures reported through lib/mail-ops.ts. Never a title.
 */
async function sendMail(admin: Admin, n: ReaderMailNotice, origin: string): Promise<void> {
  try {
    const env = process.env;
    // 14.20: the day-zero email of a trial carries the first week's plan and the renewal price.
    const extras = n.template === "purchase_membership" && n.trial ? await trialExtras(admin, n) : {};
    const status = await sendPurchaseEmail(n, origin, {
      env: {
        RESEND_API_KEY: env.RESEND_API_KEY,
        EMAIL_FROM: env.EMAIL_FROM,
        EMAIL_REPLY_TO: env.EMAIL_REPLY_TO,
        POSTAL_ADDRESS: env.POSTAL_ADDRESS,
        EMAIL_MODE: env.EMAIL_MODE,
        TEST_RECIPIENT: env.TEST_RECIPIENT,
      },
      async claim(key) {
        const { data, error } = await admin.rpc("claim_email", { p_key: key });
        if (error) throw new Error(`claim_email failed: ${error.code ?? error.message}`);
        return data === true;
      },
      async release(key) {
        const { error } = await admin.rpc("release_email", { p_key: key });
        if (error) console.error("purchase_email_release_failed", { code: error.code ?? "unknown" });
      },
      log: mailLog("api/stripe/webhook", "purchase_email"),
    }, extras);
    if (status === "no_figures") console.warn("purchase_email_no_figures", { template: n.template });
  } catch (err) {
    console.error("purchase_email_failed", { template: n.template, reason: err instanceof Error ? err.name : "unknown" });
  }
}

/** The first week's plan and the price the trial renews at, for the day-zero email. Best effort. */
async function trialExtras(admin: Admin, n: MembershipConfirmedNotice): Promise<TrialExtras> {
  const firstWeek = await loadFirstWeekPlan(admin, n.userId);
  const point = n.plan;
  const { data } = await admin.from("price_points").select("amounts").eq("id", point).maybeSingle();
  const amounts = (data?.amounts ?? PRICE_LADDER[point].amounts) as Record<string, number | undefined>;
  const renewalMinor = amounts[n.currency] ?? null;
  return { firstWeek, renewalMinor };
}

/** The public origin for links in the email: the configured site address (lib/site-url.ts). Review L2. */
function siteOrigin(request: NextRequest): string {
  return linkOrigin(request.headers);
}

/**
 * F-141: count a completed purchase. Server to server, so there is no
 * visitor opt-out to read; the count carries the tenant and workbook ids
 * from the session metadata and nothing about the buyer beyond the daily
 * hash of their id (0036), so one buyer is one unique. Best effort.
 */
async function countPurchase(admin: Admin, event: Stripe.Event): Promise<void> {
  const obj = event.data.object as { metadata?: Record<string, string> | null };
  const tenantId = obj.metadata?.tenant_id;
  if (!tenantId) return;
  await countFunnelEvent(admin, "purchase", { tenantId, workbookId: obj.metadata?.workbook_id ?? null, headers: null, userId: obj.metadata?.user_id ?? null });
}

/**
 * 0036: trial_started, trial_cancelled or membership_cancelled from a
 * subscription event that changed our row. Counts only, the same way.
 */
async function countMembership(admin: Admin, event: Stripe.Event): Promise<void> {
  const kind = membershipFunnelEvent(event as unknown as Parameters<typeof membershipFunnelEvent>[0]);
  if (!kind) return;
  const obj = event.data.object as { metadata?: Record<string, string> | null };
  const tenantId = obj.metadata?.tenant_id;
  if (!tenantId) return;
  await countFunnelEvent(admin, kind, { tenantId, workbookId: null, headers: null, userId: obj.metadata?.user_id ?? null });
}
