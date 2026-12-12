import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  CHECKOUT_CONSENTS,
  CONSENT_CHANGED_MESSAGE,
  CONSENT_REQUIRED_MESSAGE,
  WORKBOOK_SUBMIT_NOTICE,
  checkoutConsentDecision,
  consentMetadata,
  PAYMENT_ACK,
  paymentAckDecision,
  paymentAckText,
} from "./checkout-consent";

const root = (p: string) => fileURLToPath(new URL(`../../../${p}`, import.meta.url));
const policy = readFileSync(root("docs/legal/refund-policy.md"), "utf8");
const migration = readFileSync(root("supabase/migrations/0019_checkout_consent.sql"), "utf8");

describe("checkout consent wordings", () => {
  it("quote the refund policy word for word", () => {
    for (const c of Object.values(CHECKOUT_CONSENTS)) expect(policy).toContain(`"${c.text}"`);
  });

  it("are seeded in migration 0019 with the same version and text", () => {
    for (const c of Object.values(CHECKOUT_CONSENTS)) {
      expect(migration).toContain(`('${c.kind}', '${c.version}',\n   '${c.text.replace(/'/g, "''")}'`);
    }
  });

  it("say the workbook consent ends the right to cancel and the membership one gives a pro rata refund", () => {
    expect(CHECKOUT_CONSENTS.workbook.text).toMatch(/lose my 14-day right to cancel/);
    expect(CHECKOUT_CONSENTS.membership.text).toMatch(/within 14 days.*refund minus a proportionate amount/);
  });

  it("use plain copy: no em dashes", () => {
    for (const t of [...Object.values(CHECKOUT_CONSENTS).map((c) => c.text), CONSENT_REQUIRED_MESSAGE, CONSENT_CHANGED_MESSAGE, WORKBOOK_SUBMIT_NOTICE]) {
      expect(t).not.toMatch(/—/);
    }
  });
});

describe("checkoutConsentDecision", () => {
  it("refuses a checkout with no consent", () => {
    expect(checkoutConsentDecision("workbook", undefined)).toEqual({ ok: false, status: 409, error: CONSENT_REQUIRED_MESSAGE, code: "consent_required" });
    expect(checkoutConsentDecision("membership", "")).toMatchObject({ ok: false, code: "consent_required" });
  });

  it("refuses an out of date or wrong-kind version", () => {
    expect(checkoutConsentDecision("workbook", "immediate-access-1999-01")).toEqual({
      ok: false,
      status: 409,
      error: CONSENT_CHANGED_MESSAGE,
      code: "consent_changed",
    });
    expect(checkoutConsentDecision("workbook", CHECKOUT_CONSENTS.membership.version)).toMatchObject({ ok: false, code: "consent_changed" });
    expect(checkoutConsentDecision("membership", CHECKOUT_CONSENTS.workbook.version)).toMatchObject({ ok: false, code: "consent_changed" });
  });

  it("lets the current version through", () => {
    expect(checkoutConsentDecision("workbook", CHECKOUT_CONSENTS.workbook.version)).toEqual({
      ok: true,
      kind: "workbook",
      version: CHECKOUT_CONSENTS.workbook.version,
    });
    expect(checkoutConsentDecision("membership", CHECKOUT_CONSENTS.membership.version)).toMatchObject({ ok: true, kind: "membership" });
  });

  it("puts ids and versions only in Stripe metadata", () => {
    expect(consentMetadata(42, "immediate-access-2026-10")).toEqual({ consent_id: "42", consent_version: "immediate-access-2026-10" });
  });
});

describe("the payment acknowledgement (DMCC regime, from 1 January 2027)", () => {
  const m0087 = readFileSync(root("supabase/migrations/0087_subscription_regime.sql"), "utf8");

  it("is seeded in migration 0087 with the same version and template", () => {
    expect(m0087).toContain(`'subscription_payment', '${PAYMENT_ACK.version}',\n   '${PAYMENT_ACK.template}'`);
  });

  it("fills the price and period in the words the brief gives", () => {
    expect(paymentAckText("£7.99", "month")).toBe("I understand I will pay £7.99 every month until I cancel.");
    expect(paymentAckText("£69.99", "year")).toBe("I understand I will pay £69.99 every year until I cancel.");
  });

  it("is quoted in the refund policy and the reader terms", () => {
    const terms = readFileSync(root("docs/legal/reader-terms.md"), "utf8");
    // The documents quote the words as they read for the monthly plan.
    for (const doc of [policy, terms]) expect(doc).toContain(`"${paymentAckText("£7.99", "month")}"`);
  });

  it("refuses a checkout with no box ticked, an old version or other words", () => {
    const expected = paymentAckText("£7.99", "month");
    expect(paymentAckDecision(undefined, expected)).toMatchObject({ ok: false, code: "payment_ack_required" });
    expect(paymentAckDecision({ version: PAYMENT_ACK.version, text: "" }, expected)).toMatchObject({ ok: false, code: "payment_ack_required" });
    expect(paymentAckDecision({ version: "old", text: expected }, expected)).toMatchObject({ ok: false, code: "payment_ack_changed", text: expected });
    expect(paymentAckDecision({ version: PAYMENT_ACK.version, text: paymentAckText("£6.99", "month") }, expected)).toMatchObject({ ok: false, code: "payment_ack_changed" });
    expect(paymentAckDecision({ version: PAYMENT_ACK.version, text: expected }, expected)).toEqual({ ok: true, version: PAYMENT_ACK.version, text: expected });
  });
});
