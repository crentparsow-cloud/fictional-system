import type Stripe from "stripe";
import { describe, expect, it } from "vitest";
import { checkStripeEvent, stripeKeyMode, type Construct } from "@/lib/stripe-event-guard";

/** A fake constructEvent: the "signature" names the secret that signed the body. */
function fake(event: Partial<Stripe.Event>): Construct {
  return (_raw, signature, secret) => {
    if (signature !== secret) throw new Error("bad signature");
    return { id: "evt_1", livemode: false, ...event } as Stripe.Event;
  };
}
const base = { raw: "{}", platformSecret: "whsec_platform", connectSecret: "whsec_connect", secretKey: "sk_test_x" };

describe("checkStripeEvent (MO-12)", () => {
  it("accepts a platform event in the key's mode", () => {
    const r = checkStripeEvent({ ...base, signature: "whsec_platform", construct: fake({ type: "checkout.session.completed" }) });
    expect(r.ok && r.via).toBe("platform");
  });
  it("accepts a Connect event signed with the Connect secret", () => {
    const r = checkStripeEvent({ ...base, signature: "whsec_connect", construct: fake({ type: "account.updated", account: "acct_1" }) });
    expect(r.ok && r.via).toBe("connect");
  });
  it("refuses a payment event signed with the Connect secret", () => {
    const r = checkStripeEvent({ ...base, signature: "whsec_connect", construct: fake({ type: "charge.refunded" }) });
    expect(r).toEqual({ ok: false, reason: "connect_secret_wrong_event" });
  });
  it("refuses a live event on a test key, and a test event on a live key", () => {
    expect(checkStripeEvent({ ...base, signature: "whsec_platform", construct: fake({ type: "invoice.paid", livemode: true }) })).toEqual({ ok: false, reason: "mode_mismatch" });
    expect(checkStripeEvent({ ...base, secretKey: "rk_live_x", signature: "whsec_platform", construct: fake({ type: "invoice.paid", livemode: false }) })).toEqual({ ok: false, reason: "mode_mismatch" });
  });
  it("refuses everything when the key mode cannot be read, and a bad signature", () => {
    expect(checkStripeEvent({ ...base, secretKey: undefined, signature: "whsec_platform", construct: fake({ type: "invoice.paid" }) })).toEqual({ ok: false, reason: "mode_mismatch" });
    expect(checkStripeEvent({ ...base, signature: "nope", construct: fake({ type: "invoice.paid" }) })).toEqual({ ok: false, reason: "invalid_signature" });
  });
  it("reads the key mode", () => {
    expect(stripeKeyMode("sk_live_a")).toBe("live");
    expect(stripeKeyMode("rk_test_a")).toBe("test");
    expect(stripeKeyMode("pk_live_a")).toBeNull();
  });
});
