import { describe, expect, it } from "vitest";
import { executePayouts, type PayoutStore, type TransferApi } from "@/lib/money/payout-run";

/**
 * MO-04 (fix plan 2), ported from syr2/money/proofs/vitest/MO-payout-retry.test.ts.
 * A transfer is made, recording it fails, and the payout stays pending. Stripe
 * may forget the idempotency key after 24 hours; the weekly run comes back
 * seven days later. The run must find the first transfer and record it.
 */

function fakeStripe(clock: () => number) {
  const keys = new Map<string, { id: string; at: number }>();
  const made: { id: string; transfer_group: string; metadata: Record<string, string> }[] = [];
  const api: TransferApi = {
    async list({ transfer_group }) {
      return { data: made.filter((t) => t.transfer_group === transfer_group) };
    },
    async create(params, { idempotencyKey }) {
      const k = keys.get(idempotencyKey);
      if (k && clock() - k.at < 24 * 3600 * 1000) return { id: k.id };
      const id = `tr_${made.length + 1}`;
      made.push({ id, transfer_group: params.transfer_group, metadata: params.metadata });
      keys.set(idempotencyKey, { id, at: clock() });
      return { id };
    },
  };
  return { api, made };
}

function store(state: { status: string; failComplete: boolean; recorded: string | null }): PayoutStore {
  return {
    async startRun() {
      return "run";
    },
    async pending() {
      return state.status === "pending" ? [{ id: "po_1", org_id: "org_1", currency: "GBP", amount_minor: 5000, stripe_destination: "acct_1" }] : [];
    },
    async complete(_id, transferId) {
      if (state.failComplete) throw new Error("database unavailable");
      state.status = "paid";
      state.recorded = transferId;
    },
    async fail() {
      state.status = "failed";
    },
    async finish() {},
  };
}

describe("MO-04 a stuck payout retried after the idempotency key has expired", () => {
  it("pays the author once and records the first transfer", async () => {
    let now = Date.parse("2026-12-04T09:47:00Z");
    const stripe = fakeStripe(() => now);
    const state = { status: "pending", failComplete: true, recorded: null as string | null };
    const first = await executePayouts(store(state), stripe.api, false);
    expect(first.errors).toBe(1);
    now += 7 * 24 * 3600 * 1000;
    state.failComplete = false;
    const second = await executePayouts(store(state), stripe.api, false);
    expect(second.paid).toBe(1);
    expect(stripe.made).toHaveLength(1);
    expect(state.recorded).toBe("tr_1");
  });

  it("finds a transfer by its metadata too", async () => {
    const state = { status: "pending", failComplete: false, recorded: null as string | null };
    const created: string[] = [];
    const api: TransferApi = {
      list: async () => ({ data: [{ id: "tr_old", transfer_group: null, metadata: { akana_payout: "po_1" } }] }),
      create: async () => {
        created.push("x");
        return { id: "tr_new" };
      },
    };
    await executePayouts(store(state), api, false);
    expect(created).toHaveLength(0);
    expect(state.recorded).toBe("tr_old");
  });

  it("sends nothing when Stripe cannot be asked, and leaves the payout pending", async () => {
    const state = { status: "pending", failComplete: false, recorded: null as string | null };
    const created: string[] = [];
    const api: TransferApi = {
      list: async () => {
        throw new Error("Stripe unavailable");
      },
      create: async () => {
        created.push("x");
        return { id: "tr_new" };
      },
    };
    const out = await executePayouts(store(state), api, false);
    expect(out).toEqual({ paid: 0, failed: 0, errors: 1 });
    expect(created).toHaveLength(0);
    expect(state.status).toBe("pending");
  });
});
