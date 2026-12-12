import "server-only";
import { createMailer, type ModerationFeature, type ModerationProps, type ModerationReason, type ModerationSubject } from "@akana/emails";
import { mailLog } from "@/lib/mail-ops";
import { isSuppressed } from "@/lib/mail-suppression";
import { mailerEnvFromProcess } from "@/lib/partner-mail";
import { siteOrigin } from "@/lib/site-url";
import { createAdminClient } from "@/lib/supabase/admin";

/**
 * The server side of /admin/moderation that needs the service role (0091).
 *
 * notifyModeration emails the person a removal, stop, suspension or restore
 * applies to: the reader by their sign-in address, or a check-in partner by
 * the address the reader gave. The send is claimed as moderation:<action id>
 * in public.email_claims, so a retried action sends one email, and once sent
 * public.moderation_notified stamps the log row. Fixed words only
 * (packages/emails/src/moderation.ts); the staff note is never sent.
 *
 * setSignInBan blocks or unblocks sign-in in Supabase Auth for a suspended
 * account. The database has already ended the account's sessions; this
 * stops new ones. An access token already issued lasts until it expires
 * (an hour at most on Supabase's default).
 */

const BAN_DURATION = "876000h"; // about 100 years: until staff restore the account

function adminOrNull() {
  try {
    return createAdminClient();
  } catch {
    return null;
  }
}

export type NotifyStatus = "sent" | "skipped" | "no_address" | "failed";

type Notice =
  | { template: "message_removed"; subject: ModerationSubject; reason: ModerationReason }
  | { template: "feature_stopped"; feature: Exclude<ModerationFeature, "account">; reason: ModerationReason }
  | { template: "account_suspended"; reason: ModerationReason }
  | { template: "restored"; feature: ModerationFeature };

export async function notifyModeration(a: { actionId: number; userId: string | null; partnerId: string | null; notice: Notice }): Promise<NotifyStatus> {
  try {
    const admin = adminOrNull();
    if (!admin) return "no_address";
    let to: string | null = null;
    let name: string | null = null;
    if (a.userId) {
      const { data } = await admin.auth.admin.getUserById(a.userId);
      to = data?.user?.email ?? null;
      const { data: profile } = await admin.from("profiles").select("display_name").eq("user_id", a.userId).maybeSingle();
      name = ((profile as { display_name?: string | null } | null)?.display_name ?? "").split(/\s+/)[0] || null;
    } else if (a.partnerId) {
      const { data } = await admin.rpc("moderation_partner_contact", { p_partner: a.partnerId });
      const row = (Array.isArray(data) ? data[0] : data) as { partner_email?: string | null; partner_name?: string | null } | null;
      to = row?.partner_email ?? null;
      name = row?.partner_name ?? null;
    }
    if (!to) return "no_address";

    const mailer = createMailer({
      env: mailerEnvFromProcess(),
      isSuppressed,
      log: mailLog("admin/moderation", "moderation_mail"),
      async claim(key: string) {
        const { data, error } = await admin.rpc("claim_email", { p_key: key });
        if (error) throw new Error(`claim_email failed: ${error.code ?? "unknown"}`);
        return data === true;
      },
      async release(key: string) {
        const { error } = await admin.rpc("release_email", { p_key: key });
        if (error) console.error("moderation_mail_release_failed", error.code ?? "");
      },
    });
    const contactUrl = `${siteOrigin()}/contact`;
    const opts = { to, userId: a.userId, dedupeKey: `moderation:${a.actionId}` };
    const n = a.notice;
    const r =
      n.template === "message_removed"
        ? await mailer.sendModeration("message_removed", { name, subject: n.subject, reason: n.reason, contactUrl } satisfies ModerationProps["message_removed"], opts)
        : n.template === "feature_stopped"
          ? await mailer.sendModeration("feature_stopped", { name, feature: n.feature, reason: n.reason, contactUrl }, opts)
          : n.template === "account_suspended"
            ? await mailer.sendModeration("account_suspended", { name, reason: n.reason, contactUrl }, opts)
            : await mailer.sendModeration("restored", { name, feature: n.feature, contactUrl }, opts);
    if (r.status === "sent" || r.status === "sent_test") {
      const { error } = await admin.rpc("moderation_notified", { p_action: a.actionId });
      if (error) console.error("moderation_notified_failed", error.code ?? "");
      return "sent";
    }
    return r.status === "failed" ? "failed" : "skipped";
  } catch (e) {
    console.error("moderation_mail_failed", e instanceof Error ? e.name : "unknown");
    return "failed";
  }
}

/** Block (true) or unblock (false) sign-in for the account in Supabase Auth. */
export async function setSignInBan(userId: string, banned: boolean): Promise<boolean> {
  const admin = adminOrNull();
  if (!admin) return false;
  try {
    const { error } = await admin.auth.admin.updateUserById(userId, { ban_duration: banned ? BAN_DURATION : "none" });
    if (error) {
      console.error("moderation_ban_failed", error.name ?? "unknown");
      return false;
    }
    return true;
  } catch (e) {
    console.error("moderation_ban_failed", e instanceof Error ? e.name : "unknown");
    return false;
  }
}
