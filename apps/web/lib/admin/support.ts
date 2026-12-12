/**
 * Support inbox helpers for /admin/support and the contact form (F-090).
 * Pure.
 */

export const SUPPORT_TOPICS = ["refund", "access", "deletion", "payout", "data_protection", "online_safety", "worried", "other"] as const;
export type SupportTopic = (typeof SUPPORT_TOPICS)[number];

export const SUPPORT_TOPIC_LABELS: Record<SupportTopic, string> = {
  refund: "A refund",
  access: "Getting into my account or a workbook",
  deletion: "Deleting my account or my answers",
  payout: "An author payment",
  data_protection: "My personal data (a data protection request or complaint)",
  online_safety: "Reporting a message or link someone sent",
  worried: "I am worried about someone",
  other: "Something else",
};

export const SUPPORT_STATUSES = ["new", "open", "closed"] as const;
export type SupportStatus = (typeof SUPPORT_STATUSES)[number];

export const SUPPORT_STATUS_LABELS: Record<SupportStatus, string> = {
  new: "New",
  open: "Open",
  closed: "Closed",
};

export function isSupportStatus(v: unknown): v is SupportStatus {
  return typeof v === "string" && (SUPPORT_STATUSES as readonly string[]).includes(v);
}

export function isSupportTopic(v: unknown): v is SupportTopic {
  return typeof v === "string" && (SUPPORT_TOPICS as readonly string[]).includes(v);
}

export function parseSupportFilter(raw: string | string[] | undefined): SupportStatus | null {
  const v = Array.isArray(raw) ? raw[0] : raw;
  return isSupportStatus(v) ? v : null;
}

/**
 * How quickly we aim to reply to a message. The one source for the contact
 * page, the contact form, the saved replies and company.replyTime in
 * lib/company.ts. It lives here because the contact form loads this file in
 * the browser, and lib/company.ts reads files on the server.
 */
export const SUPPORT_REPLY_TIME = "2 working days";

/**
 * Saved replies, for staff to copy into the team inbox. They never ask for
 * or quote a reader's answers.
 */
export const SAVED_REPLIES: Record<SupportTopic, { title: string; body: string }> = {
  refund: {
    title: "Refunds",
    body:
      "Thank you for getting in touch. I am sorry it did not work out. Please reply with the email address you used to pay and the date of the payment. " +
      `We will check it against our refund policy and reply within ${SUPPORT_REPLY_TIME}. You do not need to tell us anything you wrote in a workbook.`,
  },
  access: {
    title: "Access",
    body:
      "Thank you for getting in touch. Please try signing in with the link we email you, using the same address you used to buy. " +
      "If the link does not arrive, check your spam folder. If it still does not work, reply to this email and tell us which address you used.",
  },
  deletion: {
    title: "Deletion",
    body:
      "Thank you for getting in touch. You can delete your account and your answers yourself from the You page, under your account settings. " +
      "Deletion finishes after 7 days, and you can undo it until then. If you would like us to do it for you, reply from the address on the account.",
  },
  payout: {
    title: "Payouts",
    body:
      "Thank you for getting in touch. Payments go out monthly with a statement. Please reply with your author code and the month you are asking about, " +
      `and we will check it and reply within ${SUPPORT_REPLY_TIME}.`,
  },
  data_protection: {
    title: "Data protection",
    body:
      "Thank you for your request about your personal data. We received it on [date received], reference [DP reference]. We will reply by [reply-by date], " +
      "which is one calendar month from when we received it. If we need more time because the request is complex, we will tell you before then and say why. " +
      "If you are not happy with how we handle it, you can complain to the Information Commission (the ICO) at ico.org.uk.",
  },
  online_safety: {
    title: "A report about a message or link",
    body:
      "Thank you for telling us. We have read your report and will look at it within 2 working days, sooner if it may be illegal or someone may be at risk. " +
      "We do not tell the sender who reported it. If we remove the message or take other action, we tell the sender why. We will email you once we have decided. " +
      "If someone is in danger now, call 999 in the UK, or your local emergency number.",
  },
  worried: {
    title: "I am worried about someone",
    body:
      "Thank you for telling us. We are not a crisis service and cannot check on anyone. If someone is in danger now, call 999 in the UK, or your local emergency number. " +
      "Our Help now page lists free support lines by country, with their opening hours: [Help now link].",
  },
  other: {
    title: "General",
    body: `Thank you for getting in touch. We have your message and will reply within ${SUPPORT_REPLY_TIME}.`,
  },
};

/**
 * Inbox-only topic (F-216, migration 0028): a concern a member or leader
 * raised about an organisation's group. It never comes from the public
 * contact form, so it is not in SUPPORT_TOPICS.
 */
export const GROUP_CONCERN_TOPIC = "safeguarding" as const;
export const INBOX_TOPIC_LABELS: Record<string, string> = { ...SUPPORT_TOPIC_LABELS, [GROUP_CONCERN_TOPIC]: "A concern about a group" };
export const GROUP_CONCERN_REPLY = {
  title: "A concern about a group",
  body:
    "Thank you for telling us. We have read your report and it has not been shared with your group, its leader or your organisation. " +
    "We are not a crisis service or a safeguarding service. If someone is in danger now, call 999 in the UK, or your local emergency number. " +
    "If your group is run by a church, please also speak to the church's safeguarding lead. [What we will do next.]",
};
