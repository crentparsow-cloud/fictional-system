import { NextResponse, type NextRequest } from "next/server";
import { cronAuthorised } from "@/lib/cron-auth";
import { sendSubscriptionNotice, sendTermsReminder, type MembershipEmailDeps } from "@/lib/membership-email";
import { runSubscriptionNotices, type DueSubscriptionNotice, type NextInvoice, type SubscriptionNoticeKind } from "@/lib/membership-schedule";
import { runTermsReminders, type DueTermsReminder } from "@/lib/membership-reminders";
import { createAdminClient } from "@/lib/supabase/admin";
import { reportOps } from "@/lib/ops-alerts";
import { linkOrigin } from "@/lib/site-url";

/**
 * The subscription notices Akana sends from its own schedule (DMCC Act 2024
 * Part 4 Chapter 2, in force from 1 January 2027). Runs once a day.
 *
 *   GET or POST /api/membership/reminders
 *   Authorization: Bearer <CRON_SECRET>   (Vercel Cron sends this itself)
 *   -> { due, sent, already_sent, no_price, not_due, failed, stamp_failed,
 *        notices: { due, sent, already_sent, no_price, not_due, failed } }
 *
 * Two jobs. First the six-monthly reminder for monthly members, below.
 * Then public.due_subscription_notices() (migration 0087): the two yearly
 * renewal reminders (21 to 30 and 3 to 7 days before), the trial reminder
 * (2 to 3 days before the trial ends) and the renewal cooling-off notice (on
 * the day a trial converts or a yearly plan renews, or the next run). The
 * windows and keys are in lib/membership-schedule.ts. 0090 adds the
 * reminder before a lower price ends (discount_ending, 1 to 7 days before,
 * sent only when Stripe's next invoice has no discount) and the cooling-off
 * notice after the first full-price payment. Notices before a payment state
 * the amount of Stripe's next invoice when it can be read. Each notice is claimed
 * in public.email_claims before it is sent, which is the record that it went.
 *
 * public.due_terms_reminders() (migration 0011) lists the monthly members
 * whose last reminder, or start, was six months ago or more and whose next
 * renewal is 3 to 14 days away. Each one gets membership_terms_reminder: the
 * price, how often they pay, the next payment date and how to cancel, never
 * a title. The dedupe key is claimed in public.email_claims before the send
 * and released if the send fails; then public.mark_terms_reminder_sent()
 * stamps the subscription so it is not due again for six months. The rule
 * and the counts are in lib/membership-reminders.ts.
 *
 * With CRON_SECRET unset the route does nothing and says so. Addresses and
 * ids are never logged or returned, only counts.
 */
export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "no-store" } as const;

type NoticeRow = {
  notice: SubscriptionNoticeKind;
  stripe_subscription_id: string;
  email: string;
  plan: string;
  due_at: string;
  amount_minor: number | null;
  currency: string | null;
};

type DueRow = {
  stripe_subscription_id: string;
  email: string;
  current_period_end: string;
  reminder_anchor_at: string;
  amount_minor: number | null;
  currency: string | null;
};

/**
 * Stripe's next invoice for a membership (0090), or null when Stripe is not
 * set up or the preview fails. amount_due is what will be taken.
 */
async function nextInvoiceFromStripe(subscriptionId: string): Promise<NextInvoice | null> {
  try {
    // Loaded when needed, so the job still runs its other notices where Stripe is not set up.
    const { getStripe } = await import("@/lib/stripe");
    const inv = await getStripe().invoices.createPreview({ subscription: subscriptionId });
    const amountMinor = typeof inv.amount_due === "number" ? inv.amount_due : null;
    if (amountMinor === null || !inv.currency) return null;
    const discountMinor = (inv.total_discount_amounts ?? []).reduce((n, d) => n + (typeof d.amount === "number" && d.amount > 0 ? d.amount : 0), 0);
    return { amountMinor, currency: inv.currency.toUpperCase(), discountMinor };
  } catch {
    return null;
  }
}

async function run(request: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return NextResponse.json({ error: "not_configured" }, { status: 503, headers: NO_STORE });
  if (!cronAuthorised(request.headers, secret)) return NextResponse.json({ error: "unauthorised" }, { status: 401, headers: NO_STORE });

  let admin: ReturnType<typeof createAdminClient>;
  try {
    admin = createAdminClient();
  } catch {
    return NextResponse.json({ error: "not_configured" }, { status: 503, headers: NO_STORE });
  }

  const env = process.env;
  const origin = siteOrigin(request);
  const mailDeps = (template: string): MembershipEmailDeps => ({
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
      if (error) throw new SqlError(error.code);
      return data === true;
    },
    async release(key) {
      const { error } = await admin.rpc("release_email", { p_key: key });
      if (error) console.error(`${template}_release_failed`, error.code ?? "unknown");
    },
    log: (e) => console.info("membership_email", e.template, e.status, e.reason ?? ""),
  });
  try {
    const result = await runTermsReminders({
      now: new Date(),
      async due(now) {
        const { data, error } = await admin.rpc("due_terms_reminders", { p_now: now.toISOString() });
        if (error) throw new SqlError(error.code);
        return ((data ?? []) as DueRow[]).map(
          (r): DueTermsReminder => ({
            subscriptionId: r.stripe_subscription_id,
            email: r.email,
            currentPeriodEnd: r.current_period_end,
            reminderAnchorAt: r.reminder_anchor_at,
            amountMinor: r.amount_minor,
            currency: r.currency ? r.currency.trim() : null,
          }),
        );
      },
      send: (reminder) => sendTermsReminder(reminder, origin, mailDeps("terms_reminder")),
      async markSent(subscriptionId, at) {
        const { error } = await admin.rpc("mark_terms_reminder_sent", { p_subscription: subscriptionId, p_at: at.toISOString() });
        if (error) throw new SqlError(error.code);
      },
      log: (code, detail) => console.error(code, detail ?? ""),
    });
    if (result.failed || result.stamp_failed) console.error("terms_reminder_counts", result.failed, result.stamp_failed);

    const notices = await runSubscriptionNotices({
      now: new Date(),
      async due(now) {
        const { data, error } = await admin.rpc("due_subscription_notices", { p_now: now.toISOString() });
        if (error) throw new SqlError(error.code);
        return ((data ?? []) as NoticeRow[]).map(
          (r): DueSubscriptionNotice => ({
            notice: r.notice,
            subscriptionId: r.stripe_subscription_id,
            email: r.email,
            plan: r.plan,
            dueAt: r.due_at,
            amountMinor: r.amount_minor,
            currency: r.currency ? r.currency.trim() : null,
          }),
        );
      },
      send: (n) => sendSubscriptionNotice(n, origin, mailDeps("subscription_notice")),
      nextInvoice: nextInvoiceFromStripe,
      log: (code, detail) => console.error(code, detail ?? ""),
    });
    if (result.failed || notices.failed) await reportOps(admin, "email_failure", "api/membership/reminders", "send_failed");
    return NextResponse.json({ ...result, notices }, { headers: NO_STORE });
  } catch (err) {
    console.error("due_terms_reminders_failed", err instanceof SqlError ? err.code : "unknown");
    await reportOps(admin, "cron_failure", "api/membership/reminders", err instanceof SqlError ? err.code : "unknown");
    return NextResponse.json({ error: "sql_failed" }, { status: 500, headers: NO_STORE });
  }
}

class SqlError extends Error {
  constructor(public code: string | undefined) {
    super("sql_failed");
  }
}

/** The public origin for links in the email. Review L2. */
function siteOrigin(request: NextRequest): string {
  return linkOrigin(request.headers);
}

export const GET = run;
export const POST = run;
