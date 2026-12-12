"use client";

import { useEffect, useId, useRef, useState } from "react";
import { KeyInformation } from "@/components/membership/KeyInformation";
import { PAYMENT_ACK_REQUIRED_MESSAGE } from "@/lib/checkout-consent";
import type { MembershipPlan } from "@/lib/membership";
import { READER_TERMS_LINKS, READER_TERMS_VERSION } from "@/lib/terms";

/** Where every join path sends the reader: the membership checkout route. */
export const MEMBERSHIP_CHECKOUT_ROUTE = "/api/checkout/membership";

interface Quote {
  price: string;
  interval: "month" | "year";
  trialDays: number;
  keyInformation: { label: string; value: string }[];
  payment: { version: string; text: string };
}

export interface JoinLastStepProps {
  plan: MembershipPlan;
  /** The membership consent version the reader ticked on the card before this step. */
  consent: string;
  workbook?: string | null;
  code?: string | null;
  student?: boolean;
  /** Called on a 401: the caller sends a signed-out visitor to sign in. Without it a message is shown. */
  onSignedOut?: () => void;
  /** Back to the plans. */
  onBack: () => void;
}

/**
 * The last step before Stripe for every membership join path (DMCC Act 2024
 * subscription regime, from 1 January 2027).
 *
 * It asks the checkout route (GET) what this reader would pay and shows the
 * key information together, in one block apart from other text: the plan,
 * the price and how often, the first payment, that it renews with no minimum
 * term, price changes, how to cancel, when reminders come, and the
 * cooling-off rights (lib/membership-schedule.ts). Under it is a separate,
 * unticked box with the words the route gave: "I understand I will pay
 * [price] every [period] until I cancel." Continue sends those exact words;
 * the route records them (migration 0087) and refuses without them. If the
 * price changed in between, the route sends the new words, the box is
 * cleared and the reader is asked to tick it again.
 */
export function JoinLastStep({ plan, consent, workbook, code, student, onSignedOut, onBack }: JoinLastStepProps) {
  const id = useId();
  const box = useRef<HTMLInputElement>(null);
  const [quote, setQuote] = useState<Quote | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [ticked, setTicked] = useState(false);
  const [missing, setMissing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  // Kept in a ref so a caller's inline function does not load the details again on every render.
  const signedOut = useRef(onSignedOut);
  useEffect(() => {
    signedOut.current = onSignedOut;
  }, [onSignedOut]);

  useEffect(() => {
    let live = true;
    const q = new URLSearchParams({ plan, ...(student ? { student: "1" } : {}) });
    fetch(`${MEMBERSHIP_CHECKOUT_ROUTE}?${q.toString()}`, { headers: { accept: "application/json" } })
      .then(async (res) => {
        if (!live) return;
        if (res.status === 401 && signedOut.current) return signedOut.current();
        const body = (await res.json().catch(() => ({}))) as Partial<Quote> & { error?: string };
        if (res.ok && body.payment && body.keyInformation && body.price) setQuote(body as Quote);
        else setLoadError(body.error ?? "The membership details could not load just now. Please try again later.");
      })
      .catch(() => live && setLoadError("The membership details could not load just now. Please try again later."));
    return () => {
      live = false;
    };
  }, [plan, student]);

  async function pay() {
    if (!quote) return;
    if (!ticked) {
      setMessage(null);
      setMissing(true);
      box.current?.focus();
      return;
    }
    setBusy(true);
    setMessage(null);
    try {
      const res = await fetch(MEMBERSHIP_CHECKOUT_ROUTE, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          plan,
          ...(workbook ? { workbook } : {}),
          ...(code ? { code } : {}),
          ...(student ? { student: true } : {}),
          terms: READER_TERMS_VERSION,
          consent,
          payment: quote.payment,
        }),
      });
      if (res.status === 401 && signedOut.current) return signedOut.current();
      const body = (await res.json().catch(() => ({}))) as { url?: string; error?: string; code?: string; text?: string };
      if (res.ok && body.url) {
        window.location.assign(body.url);
        return;
      }
      if (body.code === "payment_ack_changed" && body.text) {
        setQuote({ ...quote, payment: { ...quote.payment, text: body.text } });
        setTicked(false);
      }
      setMessage(body.error ?? "Checkout could not start just now. Please try again later.");
    } catch {
      setMessage("Checkout could not start just now. Please try again later.");
    }
    setBusy(false);
  }

  if (loadError) {
    return (
      <div className="join-last-step" role="region" aria-labelledby={`${id}-title`}>
        <h3 id={`${id}-title`}>Before you pay</h3>
        <p role="status">{loadError}</p>
        <button type="button" className="btn secondary" onClick={onBack}>
          Back
        </button>
      </div>
    );
  }
  if (!quote) {
    return (
      <div className="join-last-step" role="region" aria-busy="true" aria-labelledby={`${id}-title`}>
        <h3 id={`${id}-title`}>Before you pay</h3>
        <p className="muted">Loading the membership details.</p>
      </div>
    );
  }

  return (
    <div className="join-last-step" role="region" aria-labelledby={`${id}-title`}>
      <h3 id={`${id}-title`}>Before you pay</h3>
      <KeyInformation id={`${id}-key`} rows={quote.keyInformation} />

      <label className="paywall-check payment-ack">
        <input
          ref={box}
          type="checkbox"
          name="payment-ack"
          checked={ticked}
          disabled={busy}
          onChange={(e) => {
            setTicked(e.currentTarget.checked);
            if (e.currentTarget.checked) setMissing(false);
          }}
          aria-describedby={missing ? `${id}-error` : undefined}
          aria-invalid={missing ? true : undefined}
        />
        <span>{quote.payment.text}</span>
      </label>
      {missing ? (
        <p id={`${id}-error`} className="small form-error" role="alert">
          {PAYMENT_ACK_REQUIRED_MESSAGE}
        </p>
      ) : null}

      <div className="offer-actions">
        <button type="button" className="btn" disabled={busy} onClick={() => void pay()}>
          Continue to payment
        </button>
        <button type="button" className="btn secondary" disabled={busy} onClick={onBack}>
          Back
        </button>
      </div>
      <p className="small muted">
        By continuing to payment you agree to our{" "}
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
