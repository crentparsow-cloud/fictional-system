/**
 * Who runs Akana, and how to reach them. One place, so a change here is a
 * change everywhere (footer, legal pages, emails). A value that is not set
 * yet is null, and each page leaves it out or points to the contact page. No
 * page shows a square-bracket placeholder (review finding M12).
 *
 * The email footer cannot import this file, so packages/emails/src/layout.ts
 * keeps the same wording in DEFAULT_COMPANY. Change both together.
 */
import { SUPPORT_REPLY_TIME } from "@/lib/admin/support";
import { supportContact } from "@/lib/help";

export const company = {
  legalName: "Akana Holdings",
  address: ["128 City Road", "London", "EC1V 2NX"],
  /** The part of the UK where the company is registered (Trading Disclosures Regulations 2015, reg 25). */
  registeredIn: "England and Wales",
  /** Null until Akana Holdings is registered and NEXT_PUBLIC_COMPANY_NUMBER is set. */
  registrationNumber: (process.env.NEXT_PUBLIC_COMPANY_NUMBER?.trim() || null) as string | null,
  /** How quickly we aim to reply. One value, shared with the staff saved replies. */
  replyTime: SUPPORT_REPLY_TIME,
} as const;

/**
 * The identity line, as every page and email prints it: "Akana Holdings, a
 * company registered in England and Wales, registered office 128 City Road,
 * London EC1V 2NX". The company number is added separately, and only when it
 * is set.
 */
export function companyLine(): string {
  const [street, town, postcode] = company.address;
  return `${company.legalName}, a company registered in ${company.registeredIn}, registered office ${street}, ${town} ${postcode}`;
}

export function support() {
  return supportContact();
}
