import "server-only";
import { NextResponse } from "next/server";
import type Stripe from "stripe";
import { handleOrgBillingEvent, type OrgBillingRepo } from "@/lib/org-billing-events";
import { mailOrigin, sendOrgBillingMail } from "@/lib/org-billing-mail-server";
import { reportOps } from "@/lib/ops-alerts";
import { getStripe } from "@/lib/stripe";
import { createAdminClient } from "@/lib/supabase/admin";
import { countEventServer } from "@/lib/funnel";
import { MARKETPLACE_TENANT_ID } from "@/lib/tenant";
import { closeDuplicateSubscription } from "@/lib/duplicate-subscription";
import { ORG_REFUSED_ALERT_SOURCE, ORG_REFUSED_CLOSE, refundRefusedPack } from "@/lib/org-refusal";

export { isOrgBillingEvent } from "@/lib/org-billing";

/**
 * Organisation billing from the platform webhook (F-220, F-222, F-226).
 * app/api/stripe/webhook/route.ts verifies the signature and hands an
 * event here when isOrgBillingEvent says it is one, before the reader
 * membership code sees it. Refunds and disputes stay on the existing path:
 * the ledger finds the organisation's receipt by its payment intent.
 *
 * 200 once handled, 500 on a database or Stripe error so Stripe retries.
 * Logs carry ids only.
 */
export async function handleOrgBillingWebhook(event: Stripe.Event): Promise<NextResponse> {
  try {
    const admin = createAdminClient();
    const outcome = await handleOrgBillingEvent(event, orgBillingRepo(admin, getStripe()));
    console.info("stripe webhook org billing", outcome);
    // MO-07: a refused sign-up or group licence was refunded; staff are told. Never throws.
    if (outcome.action === "self_serve_closed") {
      try {
        await reportOps(admin, "webhook_failure", ORG_REFUSED_ALERT_SOURCE, `org_refused_${outcome.refused ?? "unknown"}`);
      } catch {
        console.error("stripe webhook org billing: ops report unavailable");
      }
    }
    // 0031: send the billing emails this event queued. Best effort: the
    // daily job (api/org/billing-mail) sends whatever fails here.
    try {
      await sendOrgBillingMail(admin, mailOrigin());
    } catch (e) {
      console.error("stripe webhook org billing mail failed", { reason: e instanceof Error ? e.message : "unknown" });
    }
    return NextResponse.json({ received: true, action: outcome.action });
  } catch (err) {
    console.error("stripe webhook org billing failed", { event: event.id, type: event.type, reason: err instanceof Error ? err.message : "unknown" });
    try {
      await reportOps(createAdminClient(), "webhook_failure", "api/stripe/webhook", "org_billing_failed");
    } catch {
      console.error("stripe webhook org billing: ops report unavailable");
    }
    return NextResponse.json({ error: "handler_failed" }, { status: 500 });
  }
}

type Admin = ReturnType<typeof createAdminClient>;

/** The repository over the service role client and the Stripe client. */
export function orgBillingRepo(admin: Admin, stripe: Stripe): OrgBillingRepo {
  async function paymentIntentOf(invoiceId: string): Promise<string | null> {
    try {
      const list = await stripe.invoicePayments.list({ invoice: invoiceId, limit: 5 });
      for (const p of list.data) {
        if (p.status !== "paid") continue;
        const ref = p.payment?.payment_intent;
        if (ref) return typeof ref === "string" ? ref : ref.id;
      }
    } catch {
      // paid out of band (bank transfer marked paid), or Stripe unreadable now
    }
    return null;
  }
  async function feeOf(pi: string): Promise<{ fee: number; txn: string } | null> {
    try {
      const intent = await stripe.paymentIntents.retrieve(pi, { expand: ["latest_charge.balance_transaction"] });
      const charge = intent.latest_charge && typeof intent.latest_charge === "object" ? intent.latest_charge : null;
      const txn = charge && charge.balance_transaction && typeof charge.balance_transaction === "object" ? charge.balance_transaction : null;
      return txn && txn.currency === intent.currency ? { fee: txn.fee, txn: txn.id } : null;
    } catch {
      return null;
    }
  }

  return {
    async retrieveSubscription(id) {
      try {
        return await stripe.subscriptions.retrieve(id);
      } catch {
        return null;
      }
    },
    async apply(args) {
      const { data, error } = await admin.rpc("org_billing_apply", { ...args });
      if (error) throw new Error(`org_billing_apply failed: ${error.code ?? "unknown"}`);
      return data as "applied" | "stale" | "unlinked";
    },
    async recordInvoice(args) {
      const { data, error } = await admin.rpc("org_billing_record_invoice", { ...args });
      if (error) throw new Error(`org_billing_record_invoice failed: ${error.code ?? "unknown"}`);
      return data as "recorded" | "updated" | "unchanged" | "stale" | "unlinked";
    },
    async recordReceipt(invoiceId, livemode) {
      const pi = await paymentIntentOf(invoiceId);
      const fee = pi ? await feeOf(pi) : null;
      const { data, error } = await admin.rpc("record_org_licence_receipt", {
        p_invoice: invoiceId,
        p_livemode: livemode,
        p_payment_intent: pi,
        p_balance_txn: fee?.txn ?? null,
        p_fee_minor: fee?.fee ?? null,
      });
      if (error) throw new Error(`record_org_licence_receipt failed: ${error.code ?? "unknown"}`);
      return String(data);
    },
    async provision(s) {
      const { data, error } = await admin.rpc("org_self_serve_provision", {
        p_user: s.userId,
        p_plan: s.plan,
        p_org_kind: s.orgKind,
        p_name: s.name,
        p_country: s.country,
        p_billing_email: s.billingEmail,
        p_subscription: s.subscriptionId,
        p_quantity: s.quantity,
      });
      // Flag off, a field the checkout route should have caught, or an account
      // set for deletion: retrying will not help. The handler refunds it and alerts staff (MO-07).
      if (error?.code === "AKO13" || error?.code === "AKO02" || error?.code === "AKO06") {
        console.error("org_self_serve_refused", { code: error.code, subscription: s.subscriptionId });
        return "closed";
      }
      if (error) throw new Error(`org_self_serve_provision failed: ${error.code ?? "unknown"}`);
      await countEventServer(admin, "org_plan_started", { tenantId: MARKETPLACE_TENANT_ID });
      return { licenceId: String(data) };
    },
    async provisionPack(s) {
      const fee = s.paymentIntent ? await feeOf(s.paymentIntent) : null;
      const { data, error } = await admin.rpc("org_pack_provision", {
        p_user: s.userId,
        p_workbook: s.workbookId,
        p_name: s.name,
        p_session: s.sessionId,
        p_payment_intent: s.paymentIntent,
        p_amount: s.amountMinor,
        p_tax: s.taxMinor,
        p_currency: s.currency,
        p_livemode: s.livemode,
        p_country: s.country,
        p_balance_txn: fee?.txn ?? null,
        p_fee_minor: fee?.fee ?? null,
      });
      // Sign-up closed, a title that can no longer be sold, or an account set for deletion:
      // retrying will not help. The handler refunds it and alerts staff (MO-07).
      if (error?.code === "AKO13" || error?.code === "AKO02" || error?.code === "AKO06") {
        console.error("org_pack_refused", { code: error.code, session: s.sessionId });
        return "closed";
      }
      if (error) throw new Error(`org_pack_provision failed: ${error.code ?? "unknown"}`);
      await countEventServer(admin, "pack_bought", { tenantId: MARKETPLACE_TENANT_ID });
      return { licenceId: String(data) };
    },
    async refuseSignup(subscriptionId) {
      const closed = await closeDuplicateSubscription(stripe, subscriptionId, ORG_REFUSED_CLOSE);
      return closed.refund;
    },
    async refusePack(paymentIntent, sessionId) {
      return refundRefusedPack(stripe, paymentIntent, sessionId);
    },
    async attachTerms(a) {
      try {
        const { data, error } = await admin.rpc("org_terms_attach", { p_id: a.acceptanceId, p_user: a.userId, p_session: a.sessionId, p_licence: a.licenceId });
        if (error || data !== true) {
          console.error("org_terms_attach_failed", { code: error?.code ?? "not_attached", licence: a.licenceId });
          return false;
        }
        return true;
      } catch {
        console.error("org_terms_attach_failed", { code: "threw", licence: a.licenceId });
        return false;
      }
    },
    async seatOrganiser(licenceId, userId) {
      const { data, error } = await admin.rpc("org_self_serve_seat_organiser", { p_licence: licenceId, p_user: userId });
      if (error) throw new Error(`org_self_serve_seat_organiser failed: ${error.code ?? "unknown"}`);
      return data ? String(data) : null;
    },
  };
}
