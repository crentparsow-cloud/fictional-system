"use client";

import Link from "next/link";
import { useActionState, useState } from "react";
import { KeyInformation } from "@/components/membership/KeyInformation";
import { startGroupLicence, startSignup, startSmallOrg } from "@/app/org/start/actions";
import { Check, ErrorSummary, FieldError, fieldProps } from "@/components/forms/FormBits";
import { fieldView, INITIAL_FORM_STATE, type FormState } from "@/lib/form-state";
import { EXPRESS_START_FIELD, EXPRESS_START_VERSION_FIELD, GROUP_LICENCE_CONSENT } from "@/lib/org-start-form";
import { groupPlanQuote, ORG_PAYMENT_ACK_FIELD, ORG_PAYMENT_TEXT_FIELD, ORG_PAYMENT_VERSION_FIELD, type GroupPlanPrice } from "@/lib/org-payment-ack";
import { ORG_DPA_PATH, ORG_DPA_VERSION_FIELD, ORG_TERMS_FIELD, ORG_TERMS_PATH, ORG_TERMS_VERSION_FIELD, type OrgTermsPair } from "@/lib/org-terms";

/**
 * The forms on /org/start and /for-groups (PR-06, MO-08). Each keeps what
 * was typed when something needs fixing, shows a summary at the top that
 * takes focus, and a message beside each field.
 *
 * 0089: each form shows the organisation terms and the data processing
 * agreement and asks for a separate tick before payment. The versions shown
 * travel with the form, so the server can refuse a tick for older wording.
 *
 * 0090: the Group plan is bought by a person for their own group, so the
 * subscription rules for consumers apply (lib/org-payment-ack.ts). When it
 * is chosen and the number of people is filled in, the form shows the key
 * information for that total and a separate unticked box: "I understand I
 * will pay [total] every month until I cancel." The words travel with the
 * form and the server checks them against the Stripe price.
 */

/** The organisation terms box. Links open the documents in a new tab so nothing typed is lost. */
function OrgTermsBox({ prefix, terms, error, checked }: { prefix: string; terms: OrgTermsPair; error?: string; checked: boolean }) {
  return (
    <fieldset className="paywall-consent">
      <legend>Terms for your organisation</legend>
      <input type="hidden" name={ORG_TERMS_VERSION_FIELD} value={terms.terms} />
      <input type="hidden" name={ORG_DPA_VERSION_FIELD} value={terms.dpa} />
      <p className="muted small">
        Please read the{" "}
        <Link href={ORG_TERMS_PATH} target="_blank" rel="noopener">
          organisation terms
        </Link>{" "}
        and the{" "}
        <Link href={ORG_DPA_PATH} target="_blank" rel="noopener">
          data processing agreement
        </Link>
        . They open in a new tab. Your order is made on these terms, and we keep a record of when you agreed and to which version.
      </p>
      <Check prefix={prefix} name={ORG_TERMS_FIELD} error={error} checked={checked}>
        I agree to the organisation terms and the data processing agreement, for myself and for the group or organisation I am ordering for
      </Check>
    </fieldset>
  );
}

function view(state: FormState) {
  return (name: string) => fieldView(state, name);
}

interface SignupProps {
  bounds: { group: { min: number; max: number }; teams: { min: number; max: number } };
  /** The Group plan price per place from Stripe, for the key information. Null hides the Group plan's last step. */
  groupPrice: GroupPlanPrice | null;
  plans: { group: boolean; teamsMonthly: boolean; teamsYearly: boolean };
  talkToUs: string;
  terms: OrgTermsPair;
}

const SIGNUP_LABELS: Record<string, string> = {
  plan: "Plan",
  org_kind: "What are you",
  name: "Name",
  quantity: "How many people",
  adult: "Age",
  renews: "Renewal",
  [ORG_TERMS_FIELD]: "Organisation terms",
  [ORG_PAYMENT_ACK_FIELD]: "Payment",
};

/** The Group plan's last step: the key information for the total and the payment box. */
function GroupPlanLastStep({ prefix, price, places, error, checked }: { prefix: string; price: GroupPlanPrice | null; places: number; error?: string; checked: boolean }) {
  const quote = groupPlanQuote(price, places);
  if (!quote) return <p className="muted small">Enter how many people to see what you will pay each month.</p>;
  return (
    <div className="join-last-step">
      <KeyInformation id={`${prefix}-key`} rows={quote.keyInformation} />
      <input type="hidden" name={ORG_PAYMENT_VERSION_FIELD} value={quote.payment.version} />
      <input type="hidden" name={ORG_PAYMENT_TEXT_FIELD} value={quote.payment.text} />
      <Check prefix={prefix} name={ORG_PAYMENT_ACK_FIELD} error={error} checked={checked}>
        {quote.payment.text}
      </Check>
    </div>
  );
}

export function SignupForm({ bounds, groupPrice, plans, talkToUs, terms }: SignupProps) {
  const [state, action, pending] = useActionState(startSignup, INITIAL_FORM_STATE);
  const f = view(state);
  const p = "os";
  const plan = f("plan");
  // What the Group plan's last step needs, kept in step with the fields as they change.
  const [chosen, setChosen] = useState<string>(plan.value ?? "");
  const [places, setPlaces] = useState<number>(Number(f("quantity").value ?? ""));
  const ack = f(ORG_PAYMENT_ACK_FIELD);
  return (
    <form
      className="admin-form"
      action={action}
      noValidate
      key={state.attempt}
      onChange={(e) => {
        const t = e.target as unknown as HTMLInputElement;
        if (t.name === "plan") setChosen(t.value);
        if (t.name === "quantity") setPlaces(Number(t.value));
      }}
    >
      <ErrorSummary state={state} prefix={p} labels={SIGNUP_LABELS} />
      <fieldset aria-describedby={plan.error ? `${p}-plan-error` : undefined}>
        <legend id={`${p}-plan`} tabIndex={-1}>
          Plan
        </legend>
        {plans.group ? (
          <div className="check">
            <input id="plan-group" name="plan" type="radio" value="group_member_month" defaultChecked={plan.value === "group_member_month"} />
            <label htmlFor="plan-group">
              Group: a book club or peer group, {bounds.group.min} to {bounds.group.max} people, paid monthly by you
            </label>
          </div>
        ) : (
          <p className="muted small">Groups: {talkToUs.toLowerCase()}.</p>
        )}
        {plans.teamsMonthly ? (
          <div className="check">
            <input id="plan-teams-m" name="plan" type="radio" value="teams_seat_month" defaultChecked={plan.value === "teams_seat_month"} />
            <label htmlFor="plan-teams-m">
              Small team, {bounds.teams.min} to {bounds.teams.max} seats, monthly
            </label>
          </div>
        ) : null}
        {plans.teamsYearly ? (
          <div className="check">
            <input id="plan-teams-y" name="plan" type="radio" value="teams_seat_year" defaultChecked={plan.value === "teams_seat_year"} />
            <label htmlFor="plan-teams-y">
              Small team, {bounds.teams.min} to {bounds.teams.max} seats, yearly
            </label>
          </div>
        ) : null}
        <FieldError prefix={p} name="plan" error={plan.error} />
      </fieldset>
      <label htmlFor={`${p}-org_kind`}>What are you?</label>
      <select {...fieldProps(p, "org_kind", f("org_kind").error)} defaultValue={f("org_kind").value ?? ""}>
        <option value="" disabled>
          Choose one
        </option>
        <option value="community_group">A group (for the Group plan)</option>
        <option value="business">A business (for a team)</option>
        <option value="charity">A charity (for a team)</option>
      </select>
      <FieldError prefix={p} name="org_kind" error={f("org_kind").error} />
      <label htmlFor={`${p}-name`}>Name of your group or organisation</label>
      <input {...fieldProps(p, "name", f("name").error)} maxLength={120} autoComplete="organization" defaultValue={f("name").value ?? ""} />
      <FieldError prefix={p} name="name" error={f("name").error} />
      <label htmlFor={`${p}-quantity`}>How many people, including you</label>
      <input {...fieldProps(p, "quantity", f("quantity").error)} type="number" inputMode="numeric" min={2} max={25} defaultValue={f("quantity").value ?? ""} />
      <FieldError prefix={p} name="quantity" error={f("quantity").error} />
      <Check prefix={p} name="adult" error={f("adult").error} checked={f("adult").value === "yes"}>
        Everyone taking part, including me, is 18 or over
      </Check>
      <Check prefix={p} name="auto_seat" checked={f("auto_seat").value === "yes"}>
        Give me one of the places too, so I can use the workbooks myself
      </Check>
      <p className="muted small">Leave this unticked if you are only organising. You can take a place later with a join link.</p>
      <Check prefix={p} name="renews" error={f("renews").error} checked={f("renews").value === "yes"}>
        I understand this renews each period until I cancel, and I can cancel from the Billing page
      </Check>
      <OrgTermsBox prefix={p} terms={terms} error={f(ORG_TERMS_FIELD).error} checked={f(ORG_TERMS_FIELD).value === "yes"} />
      {chosen === "group_member_month" ? (
        <GroupPlanLastStep prefix={p} price={groupPrice} places={places} error={ack.error} checked={ack.value === "yes" && !ack.error} />
      ) : (
        <p className="muted small">A team plan is bought for the business or charity you name, not for yourself.</p>
      )}
      <p className="muted small">You pay on the next page, run by Stripe. You become the owner of the account.</p>
      <p className="muted small">
        If you are paying for a group yourself, you can cancel within 14 days of your first payment and get back the days you have not used. We remind you of the
        price and how to cancel every six months, before a payment. Cancel any time from Billing.
      </p>
      <button type="submit" className="btn" disabled={pending}>
        {pending ? "Opening payment" : "Continue to payment"}
      </button>
    </form>
  );
}

interface SmallOrgProps {
  heading: string;
  primary: string;
  secondary: string | null;
  lines: string[];
  minSeats: number;
  maxSeats: number;
  refundText: string;
  terms: OrgTermsPair;
}

const SMALL_LABELS: Record<string, string> = { org_kind: "What are you", name: "Name", seats: "Seats", adult: "Age", renews: "Renewal", [ORG_TERMS_FIELD]: "Organisation terms" };

export function SmallOrgForm({ heading, primary, secondary, lines, minSeats, maxSeats, refundText, terms }: SmallOrgProps) {
  const [state, action, pending] = useActionState(startSmallOrg, INITIAL_FORM_STATE);
  const f = view(state);
  const p = "so";
  return (
    <form className="admin-form" action={action} aria-labelledby="small-h" noValidate key={state.attempt}>
      <h2 id="small-h">{heading}</h2>
      <ErrorSummary state={state} prefix={p} labels={SMALL_LABELS} />
      <p>
        {primary}.{secondary ? ` ${secondary}.` : ""}
      </p>
      <ul className="small">
        {lines.map((l) => (
          <li key={l}>{l}</li>
        ))}
      </ul>
      <label htmlFor={`${p}-org_kind`}>What are you?</label>
      <select {...fieldProps(p, "org_kind", f("org_kind").error)} defaultValue={f("org_kind").value ?? ""}>
        <option value="" disabled>
          Choose one
        </option>
        <option value="business">A business</option>
        <option value="charity">A charity, a church or a community group</option>
      </select>
      <FieldError prefix={p} name="org_kind" error={f("org_kind").error} />
      <label htmlFor={`${p}-name`}>Name of your organisation</label>
      <input {...fieldProps(p, "name", f("name").error)} maxLength={120} autoComplete="organization" defaultValue={f("name").value ?? ""} />
      <FieldError prefix={p} name="name" error={f("name").error} />
      <label htmlFor={`${p}-seats`}>Seats, including you</label>
      <input {...fieldProps(p, "seats", f("seats").error)} type="number" inputMode="numeric" min={minSeats} max={maxSeats} defaultValue={f("seats").value ?? ""} />
      <FieldError prefix={p} name="seats" error={f("seats").error} />
      <Check prefix={p} name="adult" error={f("adult").error} checked={f("adult").value === "yes"}>
        Everyone taking part, including me, is 18 or over
      </Check>
      <Check prefix={p} name="auto_seat" checked={f("auto_seat").value === "yes"}>
        Give me one of the seats too
      </Check>
      <Check prefix={p} name="renews" error={f("renews").error} checked={f("renews").value === "yes"}>
        I understand this renews each year until I cancel
      </Check>
      <p className="muted small">{refundText}</p>
      <OrgTermsBox prefix={p} terms={terms} error={f(ORG_TERMS_FIELD).error} checked={f(ORG_TERMS_FIELD).value === "yes"} />
      <button type="submit" className="btn" disabled={pending}>
        {pending ? "Opening payment" : "Continue to payment"}
      </button>
    </form>
  );
}

interface GroupLicenceProps {
  heading: string;
  primary: string;
  lines: string[];
  titles: { id: string; title: string }[];
  from: "org" | "groups";
  terms: OrgTermsPair;
}

const LICENCE_LABELS: Record<string, string> = { workbook: "Workbook", name: "Name", adult: "Age", [EXPRESS_START_FIELD]: "Access now", [ORG_TERMS_FIELD]: "Organisation terms" };

export function GroupLicenceForm({ heading, primary, lines, titles, from, terms }: GroupLicenceProps) {
  const [state, action, pending] = useActionState(startGroupLicence, INITIAL_FORM_STATE);
  const f = view(state);
  const p = from === "groups" ? "gg" : "gl";
  return (
    <form className="admin-form" action={action} aria-labelledby={`${p}-h`} noValidate key={state.attempt}>
      <h2 id={`${p}-h`}>{heading}</h2>
      <ErrorSummary state={state} prefix={p} labels={LICENCE_LABELS} />
      <p>{primary}.</p>
      <ul className="small">
        {lines.map((l) => (
          <li key={l}>{l}</li>
        ))}
      </ul>
      <input type="hidden" name="from" value={from} />
      <input type="hidden" name={EXPRESS_START_VERSION_FIELD} value={GROUP_LICENCE_CONSENT.version} />
      <label htmlFor={`${p}-workbook`}>Workbook</label>
      <select {...fieldProps(p, "workbook", f("workbook").error)} defaultValue={f("workbook").value ?? ""}>
        <option value="" disabled>
          Choose one
        </option>
        {titles.map((t) => (
          <option key={t.id} value={t.id}>
            {t.title}
          </option>
        ))}
      </select>
      <FieldError prefix={p} name="workbook" error={f("workbook").error} />
      <label htmlFor={`${p}-name`}>Name of your group (optional)</label>
      <input {...fieldProps(p, "name", f("name").error)} maxLength={120} autoComplete="organization" defaultValue={f("name").value ?? ""} />
      <FieldError prefix={p} name="name" error={f("name").error} />
      <Check prefix={p} name="adult" error={f("adult").error} checked={f("adult").value === "yes"}>
        Everyone taking part, including me, is 18 or over
      </Check>
      <fieldset className="paywall-consent">
        <legend>Before you pay</legend>
        <Check prefix={p} name={EXPRESS_START_FIELD} error={f(EXPRESS_START_FIELD).error} checked={f(EXPRESS_START_FIELD).value === "yes"}>
          {GROUP_LICENCE_CONSENT.text}
        </Check>
      </fieldset>
      <OrgTermsBox prefix={p} terms={terms} error={f(ORG_TERMS_FIELD).error} checked={f(ORG_TERMS_FIELD).value === "yes"} />
      <p className="muted small">You pay on the next page, run by Stripe. You see the price there before you pay. Then you hand out the six places from your console.</p>
      <button type="submit" className="btn" disabled={pending}>
        {pending ? "Opening payment" : "Continue to payment"}
      </button>
    </form>
  );
}
