import "server-only";
import { createMailer } from "@akana/emails";
import { acknowledgeDataProtection } from "@/lib/data-protection-ack";
import { mailLog } from "@/lib/mail-ops";
import { isSuppressed } from "@/lib/mail-suppression";
import { mailerEnvFromProcess } from "@/lib/partner-mail";
import { createAdminClient } from "@/lib/supabase/admin";
import type { AcknowledgeDataProtection } from "@/lib/support";

/** The contact form's PO-07 step with the real effects (lib/data-protection-ack.ts). */
export const acknowledgeDataProtectionServer: AcknowledgeDataProtection = async ({ messageId, email }) => {
  let admin: ReturnType<typeof createAdminClient>;
  try {
    admin = createAdminClient();
  } catch {
    return null;
  }
  return acknowledgeDataProtection(
    { messageId, email },
    {
      async lookup(id) {
        const { data, error } = await admin.rpc("data_protection_request_for", { p_message: id });
        if (error) throw Object.assign(new Error("lookup_failed"), { code: error.code });
        const r = ((data ?? []) as { reference: string; received_at: string; respond_by: string }[])[0];
        return r ?? null;
      },
      async claim(key) {
        const { data, error } = await admin.rpc("claim_email", { p_key: key });
        if (error) throw Object.assign(new Error("claim_failed"), { code: error.code });
        return data === true;
      },
      async send(to, props) {
        const mailer = createMailer({ env: mailerEnvFromProcess(), isSuppressed, log: mailLog("contact", "data_protection_ack") });
        const r = await mailer.sendDataProtectionAck(props, { to });
        return r.status === "sent" || r.status === "sent_test";
      },
      async markAcknowledged(id) {
        const { error } = await admin.rpc("data_protection_acknowledged", { p_message: id });
        if (error) throw Object.assign(new Error("mark_failed"), { code: error.code });
      },
      log: (code, reason) => console.error(code, reason),
    },
  );
};
