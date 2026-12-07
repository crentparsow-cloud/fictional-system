// The acknowledgement of a data protection request made through the contact
// form (second review, PO-07). Invariants, enforced here and in
// data-protection-ack.test.ts:
//  - Fixed words. Nothing the sender typed is in it, not even their name:
//    the form takes any address, so the email must be useless for spam.
//  - No link of any kind.
//  - The reference and the reply-by date, which is one calendar month from
//    receipt (UK GDPR Article 12(3)), and where to complain.

import { type Rendered, BRAND, footerText, render } from "./layout";

export type DataProtectionAckProps = {
  /** DP- and ten capital letters or digits, from the request log. */
  reference: string;
  /** The date a reply is due, already written out, for example "7 January 2027". */
  respondBy: string;
  /** The date received, written out the same way. */
  received: string;
};

const REF = /^DP-[0-9A-F]{10}$/;
const DATE = /^[0-9]{1,2} [A-Z][a-z]+ [0-9]{4}$/;

export function renderDataProtectionAck(props: DataProtectionAckProps, postal?: string | null, lang = "en-GB"): Rendered {
  if (!REF.test(props.reference)) throw new Error("data_protection_ack: bad reference");
  if (!DATE.test(props.respondBy) || !DATE.test(props.received)) throw new Error("data_protection_ack: bad date");
  const email = {
    subject: `We have your data protection request (${props.reference})`,
    preheader: `We will reply by ${props.respondBy}.`,
    hero: "brand" as const,
    eyebrow: "Data protection request",
    headline: props.reference,
    greeting: "Hello,",
    paragraphs: [
      `We received a request about personal data through the ${BRAND} contact form on ${props.received}, from this email address. Its reference is ${props.reference}.`,
      `We will reply by ${props.respondBy}. That is one calendar month from when we received it. If the request is complex and we need longer, we will tell you before then and say why.`,
      "We may ask you to confirm who you are before we share or change any personal data.",
    ],
    after: [
      "If you did not send this request, you can ignore this email, or reply to tell us.",
      "If you are unhappy with how we handle your request, you can complain to the Information Commissioner's Office at ico.org.uk.",
    ],
    buttons: [],
    footer: "service" as const,
  };
  const base = footerText("service", {}, postal);
  return render(email, { ...base, lines: [`Sent by ${BRAND} because a data protection request was made with this address.`], safety: false }, lang);
}
