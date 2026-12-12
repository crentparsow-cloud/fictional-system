/**
 * Report links (Online Safety Act measures, 0091). The gift claim page, the
 * shared certificate page and each partner reply on the You page link to
 * /report with a reference to the row: gift:, certificate: or reply: and its
 * id. The reference is only a row id; it opens nothing. Staff paste it into
 * /admin/moderation to find the message. Pure.
 */

const REF = /^(gift|reply|certificate):[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export type ReportKind = "gift" | "reply" | "certificate";

/** A valid reference from the query string, or null. Anything else is dropped, never echoed. */
export function parseReportRef(v: string | string[] | undefined): string | null {
  const s = ((Array.isArray(v) ? v[0] : v) ?? "").trim().toLowerCase();
  return REF.test(s) ? s : null;
}

export function reportHref(ref: string): string {
  return `/report?ref=${encodeURIComponent(ref)}`;
}

const WHAT: Record<ReportKind, string> = {
  gift: "the message with a gift",
  reply: "a reply from a check-in partner",
  certificate: "a shared certificate",
};

/** What the page says it is about. */
export function reportWhat(ref: string | null): string {
  if (!ref) return "a message or link someone sent you";
  return WHAT[ref.split(":")[0] as ReportKind] ?? "a message or link someone sent you";
}

/** The message the contact form starts with. The reporter adds what is wrong. */
export function reportMessage(ref: string | null): string {
  const head = ref ? `Reference: ${ref}\n` : "";
  return `${head}I am reporting ${reportWhat(ref)}. What is wrong with it:\n`;
}
