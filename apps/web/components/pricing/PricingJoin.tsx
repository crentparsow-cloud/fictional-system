"use client";

import { useId, useRef, useState } from "react";
import { CHECKOUT_CONSENTS, CONSENT_REQUIRED_MESSAGE } from "@/lib/checkout-consent";
import { JoinLastStep } from "@/components/membership/JoinLastStep";

export type PricingCheckoutPlan = "monthly" | "yearly" | "two_monthly" | "two_yearly";

/** Where a signed-out visitor goes to sign in, then back to the same card. */
export function pricingSignInHref(anchor: string): string {
  return `/sign-in?next=${encodeURIComponent(`/pricing#${anchor}`)}`;
}

/**
 * PR-03: a real Join button on a pricing card. It starts the same
 * membership checkout as the workbook page and the paywall
 * (/api/checkout/membership), after the same unticked immediate-access box
 * and the last step with the key information and the payment box
 * (components/membership/JoinLastStep.tsx).
 * The page itself does not read the session, so a visitor who is not signed
 * in learns it from the checkout's 401 and is taken to sign in, then back to
 * this card. Trials are decided by the checkout, as everywhere else.
 */
export function PricingJoin({ plan, label, anchor }: { plan: PricingCheckoutPlan; label: string; anchor: string }) {
  const id = useId();
  const box = useRef<HTMLInputElement>(null);
  const [agreed, setAgreed] = useState(false);
  const [missing, setMissing] = useState(false);
  const [step, setStep] = useState(false);

  function join() {
    if (!agreed) {
      setMissing(true);
      box.current?.focus();
      return;
    }
    setStep(true);
  }

  if (step) {
    return (
      <div className="pricing-join">
        <JoinLastStep plan={plan} consent={CHECKOUT_CONSENTS.membership.version} onSignedOut={() => window.location.assign(pricingSignInHref(anchor))} onBack={() => setStep(false)} />
      </div>
    );
  }

  return (
    <div className="pricing-join">
      <label className="paywall-check">
        <input
          ref={box}
          type="checkbox"
          name={`consent-${plan}`}
          checked={agreed}
          onChange={(e) => {
            setAgreed(e.currentTarget.checked);
            if (e.currentTarget.checked) setMissing(false);
          }}
          aria-describedby={missing ? `${id}-error` : undefined}
          aria-invalid={missing ? true : undefined}
        />
        <span className="small">{CHECKOUT_CONSENTS.membership.text}</span>
      </label>
      {missing ? (
        <p id={`${id}-error`} className="small form-error" role="alert">
          {CONSENT_REQUIRED_MESSAGE}
        </p>
      ) : null}
      <button type="button" className="btn b-plan-btn" onClick={join}>
        {label}
      </button>
      <p className="small muted">You sign in first if you have not already. The next step shows the key information and the price before you pay.</p>
    </div>
  );
}
