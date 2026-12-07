import { createHash } from "node:crypto";

/**
 * PO-07 (second review). A message sent through the contact form under
 * "My personal data" is a data protection request. Migration 0080 logs it in
 * data_protection_requests with a reference and the date a reply is due:
 * one calendar month from receipt (UK GDPR Article 12(3)). This step reads
 * that back for the page, and sends the fixed acknowledgement email
 * (@akana/emails, data-protection-ack.ts): at most one a calendar month per
 * address, claimed in email_claims under a hash of the address, so the open
 * form cannot be used to flood anyone. Never throws: the message is stored
 * whatever happens here, and staff see the request in the log.
 */

export interface AckDeps {
  /** public.data_protection_request_for() */
  lookup(messageId: string): Promise<{ reference: string; received_at: string; respond_by: string } | null>;
  /** public.claim_email(): true when this key had not been claimed. */
  claim(key: string): Promise<boolean>;
  /** Send the email. True when it went (or was recorded in test mode). */
  send(to: string, props: { reference: string; respondBy: string; received: string }): Promise<boolean>;
  /** public.data_protection_acknowledged() */
  markAcknowledged(messageId: string): Promise<void>;
  now?: () => Date;
  log?(code: string, reason: string): void;
}

/** "7 January 2027", in UK time. */
export function longDate(iso: string): string {
  return new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "Europe/London" }).format(new Date(iso));
}

/** One acknowledgement per address per calendar month. No address in the key: email_claims refuses one. */
export function ackClaimKey(email: string, at: Date): string {
  const hash = createHash("sha256").update(email.trim().toLowerCase()).digest("hex");
  return `dp-ack:${hash}:${at.toISOString().slice(0, 7)}`;
}

export async function acknowledgeDataProtection(
  a: { messageId: string; email: string },
  deps: AckDeps,
): Promise<{ reference: string; respondBy: string } | null> {
  let row: { reference: string; received_at: string; respond_by: string } | null;
  try {
    row = await deps.lookup(a.messageId);
  } catch (err) {
    deps.log?.("dp_ack_lookup_failed", err instanceof Error ? err.name : "unknown");
    return null;
  }
  if (!row) return null;
  const out = { reference: row.reference, respondBy: longDate(row.respond_by) };
  try {
    if (await deps.claim(ackClaimKey(a.email, (deps.now ?? (() => new Date()))()))) {
      const sent = await deps.send(a.email, { reference: row.reference, respondBy: out.respondBy, received: longDate(row.received_at) });
      if (sent) await deps.markAcknowledged(a.messageId);
    }
  } catch (err) {
    deps.log?.("dp_ack_send_failed", err instanceof Error ? err.name : "unknown");
  }
  return out;
}
