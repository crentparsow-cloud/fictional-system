/**
 * Offers by email (build round 3, L2; migration 0088).
 *
 * Akana writes to past customers about membership under the PECR soft opt-in
 * (reg 22(3)): the win-back note (lib/winback.ts). The reader can refuse at
 * sign-up (/welcome), switch it in You, or use the unsubscribe link in any
 * such email. All three write public.marketing_optouts, which the win-back
 * list (public.due_winback) and the claim before each send
 * (public.winback_claim) both check.
 *
 * The newsletter is separate: it needs its own double opt-in and has its own
 * unsubscribe. Service emails (receipts, renewal reminders, sign-in) are not
 * offers and are not affected.
 */

/** True when the sign-up form's "Do not send me offers by email" box was ticked. */
export function wantsNoOffers(form: { get(name: string): FormDataEntryValue | null }): boolean {
  return form.get("offers") === "no";
}

/** The You page switch. "off" means do not send offers, "on" means offers are fine. Anything else is ignored. */
export function offersChoice(form: { get(name: string): FormDataEntryValue | null }): "off" | "on" | null {
  const v = form.get("offers");
  return v === "off" || v === "on" ? v : null;
}

export const OFFERS_NOTICES: Readonly<Record<string, string>> = {
  off: "Done. We will not send you offers by email.",
  on: "Done. We may email you about membership now and then. Every one has an unsubscribe link.",
  error: "That did not save. Please try again.",
};

export function offersNotice(value: string | string[] | undefined): string | null {
  return typeof value === "string" ? (OFFERS_NOTICES[value] ?? null) : null;
}
