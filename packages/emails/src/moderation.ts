// Online safety notices (migration 0091, docs/compliance/moderation-procedure.md).
// Sent when Akana staff remove a message or a link, stop one feature for a
// sender, or suspend or restore an account. Invariants, enforced here and in
// moderation.test.ts:
//  - Fixed words. The removed message is never quoted, and the staff note is
//    never sent. The only variable text is the recipient's first name, which
//    is cleaned, and a link to the contact page.
//  - The reason is one of the categories in reader terms sections 12 and 13.
//  - Every notice says how to ask us to look again, and by when we reply.
//  - No workbook title, theme or topic.

import { type Rendered, BRAND, footerText, render } from "./layout";

export type ModerationReason = "unlawful" | "sexual_hateful" | "private_info" | "spam" | "acceptable_use";
export type ModerationSubject = "gift_message" | "partner_note" | "partner_reply" | "certificate_link";
export type ModerationFeature = "gift_message" | "partner_note" | "partner_reply" | "account";

export type ModerationProps = {
  message_removed: { name?: string | null; subject: ModerationSubject; reason: ModerationReason; contactUrl: string };
  feature_stopped: { name?: string | null; feature: Exclude<ModerationFeature, "account">; reason: ModerationReason; contactUrl: string };
  account_suspended: { name?: string | null; reason: ModerationReason; contactUrl: string };
  restored: { name?: string | null; feature: ModerationFeature; contactUrl: string };
};
export type ModerationTemplateName = keyof ModerationProps;

/** One line per template: when it goes. Kept here so the catalogue stays complete by type. */
export const MODERATION_TEMPLATE_CATALOGUE: { [K in ModerationTemplateName]: string } = {
  message_removed: "Staff removed a gift message, check-in note, reply or certificate link the person sent. Reason category and how to ask for a review. Never quotes it.",
  feature_stopped: "Staff stopped one feature for the sender (gift messages, check-in notes, or replies from a partner). Reason and how to ask for a review.",
  account_suspended: "Staff suspended the account. Reason, what it means, and how to ask for a review.",
  restored: "Staff lifted a suspension or a stopped feature.",
};

/** How quickly we look again at a request for a review (moderation-procedure.md). */
export const MODERATION_REVIEW_DAYS = 14;

export const MODERATION_REASON_WORDS: Record<ModerationReason, string> = {
  unlawful: "it appeared to be unlawful, threatening, abusive or harassing",
  sexual_hateful: "it was sexual or hateful, or encouraged self-harm or violence",
  private_info: "it shared someone else's private information",
  spam: "it was spam or tried to sell something",
  acceptable_use: "it broke our acceptable use rules",
};

const SUBJECT_WORDS: Record<ModerationSubject, string> = {
  gift_message: "the message you wrote with a gift",
  partner_note: "the note you wrote for your check-in partner",
  partner_reply: "a reply you sent to the person you check in with",
  certificate_link: "the shared link to a certificate",
};

const FEATURE_WORDS: Record<ModerationFeature, string> = {
  gift_message: "adding a message to a gift",
  partner_note: "writing a note for your check-in partner",
  partner_reply: "replying to the person you check in with",
  account: "your account",
};

const REASONS = new Set<string>(Object.keys(MODERATION_REASON_WORDS));
const SUBJECTS = new Set<string>(Object.keys(SUBJECT_WORDS));
const FEATURES = new Set<string>(Object.keys(FEATURE_WORDS));

/** A first name only: letters, spaces, apostrophes and hyphens, 30 characters. Anything else gives "Hello,". */
function greeting(name?: string | null): string {
  const n = (name ?? "").normalize("NFKC").trim();
  return n && n.length <= 30 && /^[\p{L}][\p{L} '\-]*$/u.test(n) ? `Hello ${n},` : "Hello,";
}

function checkUrl(u: string): string {
  if (!/^https:\/\/[^\s<>"]+\/contact$/.test(u) && !/^http:\/\/localhost(:\d+)?\/contact$/.test(u)) throw new Error("moderation: bad contact url");
  return u;
}

function review(contactUrl: string): string[] {
  return [
    `If you think we got this wrong, reply to this email or write to us through ${contactUrl} and say why. We will look at it again, where we can with someone who did not make the first decision, and tell you the outcome within ${MODERATION_REVIEW_DAYS} days.`,
  ];
}

export function renderModeration<K extends ModerationTemplateName>(name: K, props: ModerationProps[K], postal?: string | null, lang = "en-GB"): Rendered {
  const p = props as ModerationProps[ModerationTemplateName] & { reason?: string; subject?: string; feature?: string };
  const contactUrl = checkUrl(p.contactUrl);
  if (name !== "restored" && !REASONS.has(String(p.reason))) throw new Error("moderation: bad reason");
  const why = p.reason ? MODERATION_REASON_WORDS[p.reason as ModerationReason] : "";
  let email;
  if (name === "message_removed") {
    if (!SUBJECTS.has(String(p.subject))) throw new Error("moderation: bad subject");
    const what = SUBJECT_WORDS[p.subject as ModerationSubject];
    email = {
      subject: `We removed something you sent on ${BRAND}`,
      preheader: "Why we removed it, and how to ask us to look again.",
      eyebrow: "A message from our team",
      headline: "We removed something you sent",
      paragraphs: [
        `We have removed ${what}, because ${why}. This is under sections 12 and 13 of our reader terms.`,
        "Nobody else can see it on our site now. If it was already sent by email, we cannot recall that email.",
      ],
      after: review(contactUrl),
    };
  } else if (name === "feature_stopped") {
    if (!FEATURES.has(String(p.feature)) || p.feature === "account") throw new Error("moderation: bad feature");
    const what = FEATURE_WORDS[p.feature as ModerationFeature];
    email = {
      subject: `We have switched off one feature for you on ${BRAND}`,
      preheader: "What has changed, why, and how to ask us to look again.",
      eyebrow: "A message from our team",
      headline: "One feature is switched off",
      paragraphs: [
        `We have switched off ${what}, because something you sent ${why.replace(/^it /, "")}. This is under sections 12 and 13 of our reader terms.`,
        p.feature === "partner_reply"
          ? "The other person can still use their account. You will not be able to reply to their updates until we switch it back on."
          : "Everything else in your account works as before, including your workbooks and your own work.",
      ],
      after: review(contactUrl),
    };
  } else if (name === "account_suspended") {
    email = {
      subject: `Your ${BRAND} account is suspended`,
      preheader: "What it means, why, and how to ask us to look again.",
      eyebrow: "A message from our team",
      headline: "Your account is suspended",
      paragraphs: [
        `We have suspended your ${BRAND} account, because something sent from it ${why.replace(/^it /, "")}. This is under sections 12 and 13 of our reader terms.`,
        `While it is suspended you cannot sign in. Nothing in your account has been deleted. Your own work stays sealed, as it always is, and nobody at ${BRAND} can read it.`,
        "If you have a membership, it is not cancelled by this. Write to us and we will cancel it for you and refund the time you could not use.",
      ],
      after: review(contactUrl),
    };
  } else {
    if (!FEATURES.has(String(p.feature))) throw new Error("moderation: bad feature");
    email = {
      subject: p.feature === "account" ? `Your ${BRAND} account is open again` : `A feature is back on in ${BRAND}`,
      preheader: "Nothing more for you to do.",
      eyebrow: "A message from our team",
      headline: p.feature === "account" ? "Your account is open again" : "A feature is back on",
      paragraphs: [
        p.feature === "account"
          ? "We have lifted the suspension on your account. You can sign in again as before."
          : `We have switched ${FEATURE_WORDS[p.feature as ModerationFeature]} back on for you.`,
      ],
      after: [`If you have any questions, write to us through ${contactUrl}.`],
    };
  }
  const full = { ...email, hero: "service" as const, greeting: greeting(p.name), buttons: [], footer: "service" as const };
  const base = footerText("service", {}, postal);
  return render(full, { ...base, lines: [`Sent by ${BRAND} about action our team took on content or an account.`], safety: false }, lang);
}
