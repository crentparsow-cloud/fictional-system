"use client";

import { useId, useRef, useState } from "react";
import { CHECKOUT_CONSENTS, CONSENT_REQUIRED_MESSAGE } from "@/lib/checkout-consent";
import { READER_TERMS_LINKS, READER_TERMS_VERSION } from "@/lib/terms";

export type PricingCheckoutPlan = "monthly" | "yearly" | "two_monthly" | "two_yearly";

/** Where a signed-out visitor goes to sign in, then back to the same card. */
export function pricingSignInHref(anchor: string): string {
  return `/sign-in?next=${encodeURIComponent(`/pricing#${anchor}`)}`;
}

/**
 * PR-03: a real Join button on a pricing card. It starts the same
 * membership checkout as the workbook page and the paywall
 * (/api/checkout/membership), after the same unticked immediate-access box.
 * The page itself does not read the session, so a visitor who is not signed
 * in learns it from the checkout's 401 and is taken to sign in, then back to
 * this card. Trials are decided by the checkout, as everywhere else.
 */
export function PricingJoin({ plan, label, anchor }: { plan: PricingCheckoutPlan; label: string; anchor: string }) {
  const id = useId();
  const box = useRef<HTMLInputElement>(null);
  const [agreed, setAgreed] = useState(false);
  const [missing, setMissing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  async function join() {
    if (!agreed) {
      setMessage(null);
      setMissing(true);
      box.current?.focus();
      return;
    }
    setBusy(true);
    setMessage(null);
    try {
      const res = await fetch("/api/checkout/membership", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ plan, terms: READER_TERMS_VERSION, consent: CHECKOUT_CONSENTS.membership.version }),
      });
      if (res.status === 401) {
        window.location.assign(pricingSignInHref(anchor));
        return;
      }
      const body = (await res.json().catch(() => ({}))) as { url?: string; error?: string };
      if (res.ok && body.url) {
        window.location.assign(body.url);
        return;
      }
      setMessage(body.error ?? "Checkout could not start just now. Please try again in a minute.");
    } catch {
      setMessage("Checkout could not start just now. Please try again in a minute.");
    }
    setBusy(false);
  }

  return (
    <div className="pricing-join">
      <label className="paywall-check">
        <input
          ref={box}
          type="checkbox"
          name={`consent-${plan}`}
          checked={agreed}
          disabled={busy}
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
      <button type="button" className="btn b-plan-btn" disabled={busy} onClick={() => void join()}>
        {label}
      </button>
      <p className="small muted">
        You sign in first if you have not already. By continuing to payment you agree to our{" "}
        {READER_TERMS_LINKS.map((l, i) => (
          <span key={l.href}>
            {i === 0 ? "" : i === READER_TERMS_LINKS.length - 1 ? " and " : ", "}
            <a href={l.href} target="_blank" rel="noopener">
              {l.label}
            </a>
          </span>
        ))}
        .
      </p>
      {message ? (
        <p className="small" role="status">
          {message}
        </p>
      ) : null}
    </div>
  );
}
