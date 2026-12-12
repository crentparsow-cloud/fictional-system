import { NextResponse, type NextRequest } from "next/server";
import { cronAuthorised } from "@/lib/cron-auth";
import { reportOps } from "@/lib/ops-alerts";
import { createAdminClient } from "@/lib/supabase/admin";
import { endedLicences } from "@/lib/licence-end";
import { sendLicenceEndNotices, type LicenceEndNotice } from "@/lib/licence-end-mail";
import { mailLog } from "@/lib/mail-ops";
import { mailerEnvFromProcess } from "@/lib/partner-mail";
import { siteOrigin } from "@/lib/site-url";

/**
 * Daily retention sweep (F-141, F-142).
 *
 *   GET or POST /api/ops/sweep
 *   Authorization: Bearer <CRON_SECRET>   (Vercel Cron sends this itself)
 *   -> { funnel_pruned, visitors_pruned, ops_pruned, rate_pruned, orgs_offboarded, retention, rollup_rows }
 *
 * Deletes funnel counts older than 13 months (public.prune_funnel_counts),
 * daily visitor hashes older than yesterday (public.prune_funnel_visitors, 0036),
 * ops events older than 90 days (public.prune_ops_events) and rate limit
 * counts older than a day (public.prune_rate_hits, 0027), and offboards
 * organisations whose licences all ended 30 days ago (public.org_offboard_sweep,
 * 0030: roster and admin details deleted, members keep their work). Then the
 * retention prune (public.prune_retention, 0076, review finding M21) applies
 * the periods held as rows in public.retention_periods to sales enquiries,
 * contact messages, the archived roster, unsubscribed newsletter addresses,
 * consent records of deleted accounts and, once a period is set for them,
 * the audit log and takedown notices. A null period switches a prune off.
 * The audit period covers ordinary entries only: money, consent, deletion and
 * staff-privilege entries are never pruned. While a legal hold is in place
 * (public.legal_hold_set, platform owner only) the retention prune removes
 * nothing and every count is nought.
 * Then it rebuilds the publisher roll-up's closed months
 * (public.refresh_publisher_rollup, 0081, ST-08), so the console reads them
 * from a small table instead of every progress event.
 * Last, the licence end sweep (public.licence_end_sweep, 0089): every author
 * licence whose end date has passed, by its term or because either side
 * ended it, is marked ended, and the book's live and paused workbooks come
 * off sale and out of the membership, with an audit row. Buyers keep what
 * they bought. Each licence ended opens a staff alert (kind licence_ended,
 * source licence/<ref>), so staff can check payouts. Then (0091) the
 * owners of the licensee organisation are emailed, once each, for every
 * licence ended in the last 14 days (public.licence_end_notices), each send
 * claimed in public.email_claims; a failed send goes again the next night.
 * "licences_ended" and "licence_emails" in the answer are counts.
 * It never touches answers, purchases or any ledger. "retention" in the
 * answer holds counts only. A failure is
 * itself reported as a cron failure, which opens an alert and sends one
 * email. With CRON_SECRET unset the route does nothing and says so.
 */
export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "no-store" } as const;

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

  const funnel = await admin.rpc("prune_funnel_counts");
  const visitors = await admin.rpc("prune_funnel_visitors");
  const ops = await admin.rpc("prune_ops_events");
  const rate = await admin.rpc("prune_rate_hits");
  // F-228 (0030): roster and admin details of organisations 30 days after their last licence ended.
  const offboard = await admin.rpc("org_offboard_sweep");
  // M21 (0076): the periods are rows in public.retention_periods.
  const retention = await admin.rpc("prune_retention");
  // ST-08 (0081): closed months of the publisher roll-up.
  const rollup = await admin.rpc("refresh_publisher_rollup");
  // 0089: author licences past their end date; their workbooks come off sale.
  const licences = await admin.rpc("licence_end_sweep");
  const failed = funnel.error ?? visitors.error ?? ops.error ?? rate.error ?? offboard.error ?? retention.error ?? rollup.error ?? licences.error;
  if (failed) {
    console.error("ops_sweep_failed", failed.code ?? "unknown");
    await reportOps(admin, "cron_failure", "api/ops/sweep", failed.code ?? "unknown");
    return NextResponse.json({ error: "sql_failed" }, { status: 500, headers: NO_STORE });
  }
  const ended = endedLicences(licences.data);
  for (const l of ended) await reportOps(admin, "licence_ended", `licence/${l.ref.toLowerCase()}`, l.ref);
  const mail = await sendLicenceEndNotices(
    {
      async notices() {
        const { data, error } = await admin.rpc("licence_end_notices");
        if (error) throw new Error(error.code ?? "rpc");
        return (Array.isArray(data) ? data : []) as LicenceEndNotice[];
      },
      async claim(key: string) {
        const { data, error } = await admin.rpc("claim_email", { p_key: key });
        if (error) throw new Error(`claim_email failed: ${error.code ?? "unknown"}`);
        return data === true;
      },
      async release(key: string) {
        const { error } = await admin.rpc("release_email", { p_key: key });
        if (error) console.error("licence_end_mail_release_failed", error.code ?? "");
      },
    },
    { env: mailerEnvFromProcess(), log: mailLog("api/ops/sweep", "licence_end_mail"), origin: siteOrigin() },
  );
  return NextResponse.json({ funnel_pruned: Number(funnel.data ?? 0), visitors_pruned: Number(visitors.data ?? 0), ops_pruned: Number(ops.data ?? 0), rate_pruned: Number(rate.data ?? 0), orgs_offboarded: Number(offboard.data ?? 0), retention: retentionCounts(retention.data), rollup_rows: Number(rollup.data ?? 0), licences_ended: ended.length, licence_emails: mail.sent }, { headers: NO_STORE });
}


/** Counts only: anything that is not a whole number is dropped. */
function retentionCounts(data: unknown): Record<string, number> {
  const out: Record<string, number> = {};
  if (!data || typeof data !== "object" || Array.isArray(data)) return out;
  for (const [k, v] of Object.entries(data as Record<string, unknown>)) {
    if (typeof v === "number" && Number.isInteger(v) && v >= 0) out[k] = v;
  }
  return out;
}

export const GET = run;
export const POST = run;
