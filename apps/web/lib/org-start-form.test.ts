import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { CHECKOUT_CONSENTS } from "@/lib/checkout-consent";
import { fieldProblems, formValues, INITIAL_FORM_STATE } from "@/lib/form-state";
import { EXPRESS_START_FIELD, GROUP_LICENCE_CONSENT, groupLicenceProblems, signupProblems, smallOrgProblems } from "@/lib/org-start-form";

const web = join(__dirname, "..");
const read = (p: string) => readFileSync(join(web, p), "utf8");
const form = (o: Record<string, string>) => {
  const fd = new FormData();
  for (const [k, v] of Object.entries(o)) fd.set(k, v);
  return fd;
};
const getter = (o: Record<string, string>) => (k: string) => o[k];
const WB = "11111111-2222-3333-4444-555555555555";

/** Second Syracuse review, PR-06: org start and Studio forms lost input and showed one vague line. */
describe("organisation start forms keep input and say what to fix (PR-06)", () => {
  it("a problem keeps every answer typed and names each field", () => {
    const sent = { plan: "group_member_month", org_kind: "business", name: "Thursday readers", quantity: "40", adult: "yes" };
    const state = fieldProblems(INITIAL_FORM_STATE, form(sent), signupProblems(getter(sent)));
    expect(state?.status).toBe("error");
    if (state?.status !== "error") return;
    expect(state.values).toMatchObject(sent);
    expect(Object.keys(state.fieldErrors).sort()).toEqual(["org_kind", "quantity", "renews"]);
    expect(state.fieldErrors.quantity).toBe("Enter a whole number from 4 to 15.");
    expect(state.attempt).toBe(1);
  });

  it("a good form has no problems", () => {
    const ok = { plan: "teams_seat_year", org_kind: "charity", name: "Help", quantity: "10", adult: "yes", renews: "yes" };
    expect(signupProblems(getter(ok))).toEqual({});
    expect(smallOrgProblems(getter({ org_kind: "business", name: "Co", seats: "12", adult: "yes", renews: "yes" }), { minSeats: 5, maxSeats: 50 })).toEqual({});
    expect(smallOrgProblems(getter({ org_kind: "business", name: "Co", seats: "4", adult: "yes", renews: "yes" }), { minSeats: 5, maxSeats: 50 }).seats).toMatch(/5 to 50/);
  });

  it("never echoes Next's action ids or a password back", () => {
    expect(formValues(form({ $ACTION_ID_abc: "x", password: "p", name: "n" }))).toEqual({ name: "n" });
  });

  it("the page uses the stateful forms and the actions return state, never ?e= codes", () => {
    const page = read("app/org/start/page.tsx");
    expect(page).toContain("<SignupForm");
    expect(page).toContain("<SmallOrgForm");
    expect(page).not.toContain("Check the form. Something is missing or does not fit.");
    const actions = read("app/org/start/actions.ts");
    expect(actions).not.toContain("?e=");
    expect(actions).toMatch(/export async function startSignup\(prev: FormState, formData: FormData\): Promise<FormState>/);
    const forms = read("components/org/StartForms.tsx");
    expect(forms).toContain("useActionState(startSignup");
    expect(forms).toContain("<ErrorSummary");
    const bits = read("components/forms/FormBits.tsx");
    expect(bits).toMatch(/ref\.current\?\.focus\(\)/);
  });
});

/** Second Syracuse review, MO-08: the group licence was sold to individuals without express-start consent. */
describe("group licence asks for access to start now (MO-08)", () => {
  it("uses the single workbook's immediate-access words and version", () => {
    expect(GROUP_LICENCE_CONSENT).toEqual(CHECKOUT_CONSENTS.workbook);
  });

  it("refuses without the tick, and says why beside it", () => {
    const sent = { workbook: WB, adult: "yes" };
    expect(groupLicenceProblems(getter(sent), [WB])[EXPRESS_START_FIELD]).toMatch(/Tick the box/);
    expect(groupLicenceProblems(getter({ ...sent, [EXPRESS_START_FIELD]: "yes" }), [WB])).toEqual({});
  });

  it("records the consent as a checkout consent row before Stripe, and links it after", () => {
    const actions = read("app/org/start/actions.ts");
    const rec = actions.indexOf('recordCheckoutConsent({ kind: "workbook"');
    const stripe = actions.indexOf("startGroupLicenceCheckout({");
    const link = actions.indexOf("linkCheckoutConsent(consentId, out.id)");
    expect(rec).toBeGreaterThan(-1);
    expect(stripe).toBeGreaterThan(rec);
    expect(link).toBeGreaterThan(stripe);
    expect(read("lib/org-plans-server.ts")).toContain("consentMetadata(a.consent.id, a.consent.version)");
  });

  it("both group licence forms carry the box: /org/start and /for-groups", () => {
    expect(read("app/org/start/page.tsx")).toContain('<GroupLicenceForm');
    expect(read("app/for-groups/page.tsx")).toContain('from="groups"');
    expect(read("components/org/StartForms.tsx")).toContain("{GROUP_LICENCE_CONSENT.text}");
  });
});
