import type Stripe from "stripe";
import { isConnectEvent } from "@/lib/payouts/connect-webhook";

/**
 * Which Stripe events the platform webhook accepts (review MO-12).
 *
 * The signature is checked against the platform endpoint's secret first.
 * The Connect endpoint's secret is a second key to the same door, so it is
 * held to what that endpoint sends: an event for a connected account. Any
 * other event signed with it is refused, so a leak of the Connect secret
 * cannot be used to forge a payment, a refund or a membership change.
 *
 * Mode: an event must be from the same mode as the secret key the server
 * runs with. A test-mode event never reaches a live deployment's ledger,
 * and a live event never reaches a test deployment. A key whose mode cannot
 * be read refuses everything.
 *
 * Pure apart from the construct function, so it can be tested without Stripe.
 */
export type Construct = (raw: string, signature: string, secret: string) => Stripe.Event;

export type StripeEventCheck =
  | { ok: true; event: Stripe.Event; via: "platform" | "connect" }
  | { ok: false; reason: "invalid_signature" | "connect_secret_wrong_event" | "mode_mismatch" };

/** "live", "test", or null when the key is neither (or missing). */
export function stripeKeyMode(key: string | undefined | null): "live" | "test" | null {
  if (typeof key !== "string") return null;
  if (/^(sk|rk)_live_/.test(key)) return "live";
  if (/^(sk|rk)_test_/.test(key)) return "test";
  return null;
}

export function checkStripeEvent(input: {
  raw: string;
  signature: string;
  platformSecret: string;
  connectSecret: string | undefined;
  secretKey: string | undefined;
  construct: Construct;
}): StripeEventCheck {
  let event: Stripe.Event;
  let via: "platform" | "connect";
  try {
    event = input.construct(input.raw, input.signature, input.platformSecret);
    via = "platform";
  } catch {
    if (!input.connectSecret) return { ok: false, reason: "invalid_signature" };
    try {
      event = input.construct(input.raw, input.signature, input.connectSecret);
      via = "connect";
    } catch {
      return { ok: false, reason: "invalid_signature" };
    }
  }
  if (via === "connect" && !isConnectEvent(event)) return { ok: false, reason: "connect_secret_wrong_event" };
  const mode = stripeKeyMode(input.secretKey);
  if (mode === null || event.livemode !== (mode === "live")) return { ok: false, reason: "mode_mismatch" };
  return { ok: true, event, via };
}
