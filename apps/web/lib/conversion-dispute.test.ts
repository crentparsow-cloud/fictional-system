import { describe, expect, it } from "vitest";
import type Stripe from "stripe";
import { handleGiftEvent, type GiftMail, type GiftRepo } from "@/lib/gift-webhook";
import { handleBundleEvent, type BundleRepo } from "@/lib/bundle-webhook";

/**
 * MO-10 (fix plan 2). A dispute on a gift or a bundle ended it, but left no
 * row in payment_disputes and raised no alert. Now the handlers record the
 * dispute (public.dispute_record_conversion, 0079) before ending it; the
 * conversion webhook raises the same alert as other disputes.
 */

const dispute = (pi: string) => ({ id: "evt_d", type: "charge.dispute.created", data: { object: { id: "du_1", payment_intent: pi } } }) as unknown as Stripe.Event;
const mail: GiftMail = { received: async () => true, sent: async () => {} };

describe("MO-10 gift and bundle disputes are recorded", () => {
  it("a gift dispute is recorded, then the gift ends", async () => {
    const order: string[] = [];
    const repo = {
      findByPaymentIntent: async (pi: string) => (pi === "pi_g" ? { id: "g1" } : null),
      refund: async () => {
        order.push("refund");
        return { changed: true, wasClaimed: false };
      },
      recordDispute: async (d: string, pi: string) => {
        order.push(`dispute:${d}:${pi}`);
      },
    } as unknown as GiftRepo;
    expect((await handleGiftEvent(dispute("pi_g"), repo, mail))?.action).toBe("gift_disputed");
    expect(order).toEqual(["dispute:du_1:pi_g", "refund"]);
    // not a gift's payment: nothing recorded here
    order.length = 0;
    expect(await handleGiftEvent(dispute("pi_x"), repo, mail)).toBeNull();
    expect(order).toEqual([]);
  });

  it("a bundle dispute is recorded, then the bundle ends", async () => {
    const order: string[] = [];
    const repo = {
      findByPaymentIntent: async (pi: string) => (pi === "pi_b" ? { id: "b1" } : null),
      refund: async () => {
        order.push("refund");
        return { changed: true };
      },
      recordDispute: async (d: string, pi: string) => {
        order.push(`dispute:${d}:${pi}`);
      },
    } as unknown as BundleRepo;
    expect((await handleBundleEvent(dispute("pi_b"), repo))?.action).toBe("bundle_disputed");
    expect(order).toEqual(["dispute:du_1:pi_b", "refund"]);
  });

  it("a repeated dispute event records again safely (the SQL answers unchanged)", async () => {
    let calls = 0;
    const repo = {
      findByPaymentIntent: async () => ({ id: "b1" }),
      refund: async () => ({ changed: false }),
      recordDispute: async () => {
        calls += 1;
      },
    } as unknown as BundleRepo;
    expect((await handleBundleEvent(dispute("pi_b"), repo))?.action).toBe("bundle_refund_repeat");
    expect(calls).toBe(1);
  });
});
