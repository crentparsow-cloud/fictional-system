"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { getReaderSession } from "@/lib/auth";
import { checkoutConsentDecision } from "@/lib/checkout-consent";
import { linkCheckoutConsent, recordCheckoutConsent } from "@/lib/checkout-consent-server";
import { formError, fieldProblems, type FormState } from "@/lib/form-state";
import { hitSelf } from "@/lib/limits";
import { billingNotice, parseSignupForm } from "@/lib/org-billing";
import { startSelfServeCheckout } from "@/lib/org-billing-server";
import { SMALL_ORG_PLAN, parseGroupLicenceForm, parseSmallOrgForm, priceOf } from "@/lib/org-plans";
import { loadPackTitles, loadPlanPrices, startGroupLicenceCheckout, startSmallOrgCheckout } from "@/lib/org-plans-server";
import { EXPRESS_START_FIELD, EXPRESS_START_VERSION_FIELD, GROUP_LICENCE_CONSENT, groupLicenceProblems, signupProblems, smallOrgProblems } from "@/lib/org-start-form";
import { originFrom } from "@/lib/partner";
import { createUserClient } from "@/lib/supabase/server";
import { MARKETPLACE_TENANT_ID } from "@/lib/tenant";

/**
 * Self-serve sign-up for the Group and small Teams plans (F-226), the small
 * organisation plan and the six-place group licence. Behind the
 * org_self_serve flag, which 0030 seeds off (the group licence on
 * /for-groups is behind group_self_serve, 0082): while it is off, or while
 * the plan has no price, nothing reaches Stripe.
 *
 * PR-06: each action is used with useActionState. A problem comes back as
 * a summary, a message beside each field and the values sent, so nothing
 * typed is lost. Success redirects to Stripe. Church bands are withdrawn
 * from sale (PR-16), so there is no church action.
 */

const LIMITED = "Too many tries. Please wait an hour, then try again.";
const SIGN_IN_FIRST = "Please sign in first. Your answers are kept on this page.";

type Gate = { ok: true; userId: string; email: string | null; origin: string } | { ok: false; message: string };

async function gate(): Promise<Gate> {
  const session = await getReaderSession();
  if (!session) return { ok: false, message: SIGN_IN_FIRST };
  const supabase = await createUserClient();
  if (!(await hitSelf(supabase, "checkout_user"))) return { ok: false, message: LIMITED };
  return { ok: true, userId: session.userId, email: session.email ?? null, origin: originFrom(await headers()) };
}

function noticeText(code: string): string {
  return billingNotice(code)?.text ?? "Checkout could not start just now. Nothing was charged. Please try again in a minute.";
}

export async function startSignup(prev: FormState, formData: FormData): Promise<FormState> {
  const get = (k: string) => formData.get(k);
  const problems = fieldProblems(prev, formData, signupProblems(get));
  if (problems) return problems;
  const input = parseSignupForm(get);
  if (!input) return formError(prev, formData, noticeText("invalid"));
  const who = await gate();
  if (!who.ok) return formError(prev, formData, who.message);
  const out = await startSelfServeCheckout({ userId: who.userId, email: who.email, origin: who.origin, input });
  if (typeof out === "string") return formError(prev, formData, noticeText(out));
  redirect(out.url);
}

/** Small organisation: 5 to 50 seats, one annual payment, seat bounds from the price table. */
export async function startSmallOrg(prev: FormState, formData: FormData): Promise<FormState> {
  const get = (k: string) => formData.get(k);
  const price = priceOf(await loadPlanPrices(), SMALL_ORG_PLAN);
  if (!price) return formError(prev, formData, noticeText("not_priced"));
  const problems = fieldProblems(prev, formData, smallOrgProblems(get, price));
  if (problems) return problems;
  const parsed = parseSmallOrgForm(get, price);
  if (!parsed.ok) return formError(prev, formData, noticeText("invalid"));
  const who = await gate();
  if (!who.ok) return formError(prev, formData, who.message);
  const out = await startSmallOrgCheckout({ userId: who.userId, email: who.email, origin: who.origin, input: parsed.value });
  if (typeof out === "string") return formError(prev, formData, noticeText(out));
  redirect(out.url);
}

/**
 * Six-place group licence for one workbook, paid once, from /org/start or
 * /for-groups (the hidden field "from"). MO-08: the buyer asks for access to
 * start now and acknowledges that this ends the 14-day right to cancel, in
 * the same words as a single workbook. The consent is recorded in
 * public.checkout_consents before Stripe is called and linked to the
 * Checkout Session after.
 */
export async function startGroupLicence(prev: FormState, formData: FormData): Promise<FormState> {
  const get = (k: string) => formData.get(k);
  const from = get("from") === "groups" ? "groups" : "org";
  const titles = await loadPackTitles();
  const allowed = titles.map((t) => t.id);
  const problems = fieldProblems(prev, formData, groupLicenceProblems(get, allowed));
  if (problems) return problems;
  const consent = checkoutConsentDecision("workbook", String(get(EXPRESS_START_VERSION_FIELD) ?? ""));
  if (!consent.ok) return formError(prev, formData, consent.error, { [EXPRESS_START_FIELD]: consent.error });
  const parsed = parseGroupLicenceForm(get, allowed);
  if (!parsed.ok) return formError(prev, formData, noticeText("invalid"));
  const who = await gate();
  if (!who.ok) return formError(prev, formData, who.message);
  const consentId = await recordCheckoutConsent({ kind: "workbook", version: GROUP_LICENCE_CONSENT.version, tenantId: MARKETPLACE_TENANT_ID, workbookId: parsed.value.workbookId });
  if (consentId === null) return formError(prev, formData, "We could not save your choice just now. Nothing was charged. Please try again in a minute.");
  const out = await startGroupLicenceCheckout({ userId: who.userId, email: who.email, origin: who.origin, input: parsed.value, consent: { id: consentId, version: consent.version }, from });
  if (typeof out === "string") return formError(prev, formData, noticeText(out));
  if (out.id) await linkCheckoutConsent(consentId, out.id);
  redirect(out.url);
}
