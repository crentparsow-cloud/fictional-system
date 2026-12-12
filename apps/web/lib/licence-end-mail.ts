import { createMailer, type MailerOptions } from "@akana/emails";
import { isSuppressed } from "@/lib/mail-suppression";

/**
 * The email to the author when a licence ends (0091, gap from BUILT-L3).
 *
 * The nightly ops sweep (app/api/ops/sweep) ends licences whose date has
 * passed (public.licence_end_sweep, 0089). Then it reads
 * public.licence_end_notices: every licence ended in the last 14 days, once
 * per owner of the licensee organisation. Each send claims
 * licence_ended:<licence>:<user> in public.email_claims first, so an owner
 * gets one email per licence, and a failed send is released and tried again
 * the next night. The 14 days also catch a licence staff ended at once from
 * admin, which does not go through the sweep.
 *
 * Over small interfaces so it runs with fakes in tests. The result holds
 * counts only.
 */

export interface LicenceEndNotice {
  licence_id: string;
  licence_ref: string;
  book_title: string;
  ended_at: string;
  end_party: string;
  workbooks_off: number | string;
  user_id: string;
  email: string;
  display_name: string | null;
}

export interface LicenceEndStore {
  notices(): Promise<LicenceEndNotice[]>;
  claim: NonNullable<MailerOptions["claim"]>;
  release: NonNullable<MailerOptions["release"]>;
}

export interface LicenceEndDeps {
  env: MailerOptions["env"];
  log: MailerOptions["log"];
  transport?: MailerOptions["transport"];
  origin: string;
}

export interface LicenceEndOutcome {
  sent: number;
  skipped: number;
  failed: number;
}

const LICENCE_REF = /^LIC-[0-9A-HJKMNP-TV-Z]{5}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function licenceEndKey(licenceId: string, userId: string): string {
  return `licence_ended:${licenceId}:${userId}`;
}

/** "12 December 2026" in London time. */
export function londonDate(iso: string): string | null {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "Europe/London" }).format(d);
}

/** A first name for the greeting, or undefined. */
function firstName(v: string | null): string | undefined {
  const n = (v ?? "").trim().split(/\s+/)[0] ?? "";
  return n && n.length <= 40 && !/[<>@:/]/.test(n) ? n : undefined;
}

function endedBy(v: string): "term" | "author" | "akana" {
  return v === "author" || v === "akana" ? v : "term";
}

export async function sendLicenceEndNotices(store: LicenceEndStore, deps: LicenceEndDeps): Promise<LicenceEndOutcome> {
  const outcome: LicenceEndOutcome = { sent: 0, skipped: 0, failed: 0 };
  const mailer = createMailer({
    env: deps.env,
    isSuppressed,
    log: deps.log,
    claim: store.claim,
    release: store.release,
    ...(deps.transport ? { transport: deps.transport } : {}),
  });
  let rows: LicenceEndNotice[];
  try {
    rows = await store.notices();
  } catch {
    outcome.failed++;
    return outcome;
  }
  for (const n of rows) {
    const endedOn = londonDate(n.ended_at);
    const title = String(n.book_title ?? "").replace(/[\u0000-\u001f<>]/g, " ").replace(/\s+/g, " ").trim().slice(0, 200);
    if (!LICENCE_REF.test(n.licence_ref) || !UUID.test(n.licence_id) || !UUID.test(n.user_id) || !n.email || !endedOn || !title) {
      outcome.skipped++;
      continue;
    }
    const off = Number(n.workbooks_off);
    try {
      const r = await mailer.sendAuthor(
        "licence_ended",
        {
          name: firstName(n.display_name),
          studioUrl: `${deps.origin}/studio`,
          supportEmail: deps.env.EMAIL_REPLY_TO ?? "",
          bookTitle: title,
          licenceRef: n.licence_ref,
          endedOn,
          endedBy: endedBy(n.end_party),
          workbooksOff: Number.isInteger(off) && off >= 0 ? off : 0,
        },
        { to: n.email, userId: n.user_id, dedupeKey: licenceEndKey(n.licence_id, n.user_id) },
      );
      if (r.status === "sent" || r.status === "sent_test") outcome.sent++;
      else if (r.status === "failed") outcome.failed++;
      else outcome.skipped++;
    } catch {
      outcome.failed++;
    }
  }
  return outcome;
}
