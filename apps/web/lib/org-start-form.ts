import { CHECKOUT_CONSENTS } from "@/lib/checkout-consent";
import { SELF_SERVE_BOUNDS } from "@/lib/org-billing";
import type { PlanPrice } from "@/lib/org-plans";
import { ORG_TERMS_FIELD, orgTermsProblem } from "@/lib/org-terms";

/**
 * PR-06 and MO-08: the field messages for the organisation start forms and
 * the group licence form. Each check names the field and says what to do,
 * so the form can show the message beside it and keep everything else the
 * person typed. The parsers in lib/org-billing.ts and lib/org-plans.ts still
 * decide what is accepted; these only explain a refusal.
 */
type Get = (k: string) => unknown;

const text = (get: Get, k: string) => String(get(k) ?? "").trim();
const ticked = (get: Get, k: string) => get(k) === "yes";

function nameProblem(get: Get, required: boolean, what: string): string | null {
  const name = text(get, "name");
  if (!name) return required ? `Enter the name of your ${what}.` : null;
  if (name.length > 120) return "Use 120 characters or fewer.";
  if (/[<>]/.test(name)) return "Leave out the < and > signs.";
  return null;
}

function wholeNumber(raw: string): number | null {
  const n = Number(raw);
  return raw !== "" && Number.isInteger(n) ? n : null;
}

/** 0089: every order form asks for the organisation terms and the DPA before payment. */
function termsProblem(get: Get, e: Record<string, string>): void {
  const p = orgTermsProblem(get);
  if (p) e[ORG_TERMS_FIELD] = p;
}

/** The Group or small Teams subscription form on /org/start. */
export function signupProblems(get: Get): Record<string, string> {
  const e: Record<string, string> = {};
  const plan = text(get, "plan");
  const kind = text(get, "org_kind");
  if (plan !== "group_member_month" && plan !== "teams_seat_month" && plan !== "teams_seat_year") e.plan = "Choose a plan.";
  if (!kind) e.org_kind = "Choose what you are.";
  else if (plan === "group_member_month" && kind !== "community_group") e.org_kind = "The Group plan is for groups. Choose a group, or pick a team plan.";
  else if (plan && plan !== "group_member_month" && kind !== "business" && kind !== "charity") e.org_kind = "A team plan is for a business or a charity.";
  const name = nameProblem(get, true, "group or organisation");
  if (name) e.name = name;
  const bounds = plan === "group_member_month" ? SELF_SERVE_BOUNDS.group : SELF_SERVE_BOUNDS.teams;
  const qty = wholeNumber(text(get, "quantity"));
  if (qty === null || qty < bounds.min || qty > bounds.max) e.quantity = `Enter a whole number from ${bounds.min} to ${bounds.max}.`;
  if (!ticked(get, "adult")) e.adult = "Everyone taking part must be 18 or over. Tick to confirm.";
  if (!ticked(get, "renews")) e.renews = "Tick to confirm you understand it renews until you cancel.";
  termsProblem(get, e);
  return e;
}

/** The small organisation form on /org/start. */
export function smallOrgProblems(get: Get, price: Pick<PlanPrice, "minSeats" | "maxSeats">): Record<string, string> {
  const e: Record<string, string> = {};
  const kind = text(get, "org_kind");
  if (kind !== "business" && kind !== "charity") e.org_kind = "Choose a business or a charity.";
  const name = nameProblem(get, true, "organisation");
  if (name) e.name = name;
  const lo = price.minSeats ?? 5;
  const hi = price.maxSeats ?? 50;
  const seats = wholeNumber(text(get, "seats"));
  if (seats === null || seats < lo || seats > hi) e.seats = `Enter a whole number of seats from ${lo} to ${hi}.`;
  if (!ticked(get, "adult")) e.adult = "Everyone taking part must be 18 or over. Tick to confirm.";
  if (!ticked(get, "renews")) e.renews = "Tick to confirm you understand it renews each year until you cancel.";
  termsProblem(get, e);
  return e;
}

/** The field the express-start box uses, and the version of the words it showed. */
export const EXPRESS_START_FIELD = "express_start";
export const EXPRESS_START_VERSION_FIELD = "consent_version";
/** The group licence is one workbook, paid once: the same immediate-access words as a single workbook (MO-08). */
export const GROUP_LICENCE_CONSENT = CHECKOUT_CONSENTS.workbook;

/** The six-place group licence form, on /org/start and /for-groups. */
export function groupLicenceProblems(get: Get, allowed: readonly string[]): Record<string, string> {
  const e: Record<string, string> = {};
  if (!allowed.includes(text(get, "workbook"))) e.workbook = "Choose a workbook from the list.";
  const name = nameProblem(get, false, "group");
  if (name) e.name = name;
  if (!ticked(get, "adult")) e.adult = "Everyone taking part must be 18 or over. Tick to confirm.";
  if (!ticked(get, EXPRESS_START_FIELD)) e[EXPRESS_START_FIELD] = "Tick the box to ask for access to start now. Without it we cannot start the licence straight away.";
  termsProblem(get, e);
  return e;
}
