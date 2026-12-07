/**
 * The payout run (F-103), weekly or monthly as royalty_config says, over small interfaces so it can be tested
 * with fakes and no network. Test mode only: the route and the console
 * refuse a live key until Crent lifts that lock.
 *
 * 1. start_payout_run decides, per organisation and currency, pay, approve
 *    or skip (migration 0021: holds, verification, tax details, country,
 *    minimum, first-payout hold, placeholder rates in live mode) and writes
 *    a pending or awaiting_approval payout row.
 * 2. Every pending payout gets one Stripe transfer to the organisation's
 *    Connect account. Before creating one, the run asks Stripe for a
 *    transfer already made for this payout (its transfer_group, or the
 *    akana_payout metadata) and records that one instead (MO-04). Stripe
 *    may forget an idempotency key after 24 hours, and the next run is a
 *    week later, so the key alone does not stop a second transfer. The key
 *    is still sent, for two runs racing within the day. When Stripe cannot
 *    be asked, the payout stays pending and nothing is sent.
 * 3. complete_payout marks it paid and posts the payout ledger line;
 *    fail_payout records a refusal with Stripe's code.
 */

export interface PendingPayout {
  id: string;
  org_id: string;
  currency: string;
  amount_minor: number;
  stripe_destination: string | null;
}

export interface PayoutStore {
  startRun(livemode: boolean, trigger: "cron" | "staff"): Promise<string>;
  /** Every payout with status pending, optionally only one. */
  pending(livemode: boolean, onlyId?: string): Promise<PendingPayout[]>;
  complete(payoutId: string, transferId: string): Promise<void>;
  fail(payoutId: string, code: string): Promise<void>;
  finish(runId: string, outcome: Record<string, number>): Promise<void>;
}

/** A transfer as the run reads it back from Stripe. */
export interface ExistingTransfer {
  id: string;
  transfer_group?: string | null;
  metadata?: Record<string, string> | null;
}

export interface TransferApi {
  /** Transfers already made in a transfer group (Stripe transfers.list). */
  list(params: { transfer_group: string; limit: number }): PromiseLike<{ data: ExistingTransfer[] }>;
  create(
    params: { amount: number; currency: string; destination: string; transfer_group: string; description: string; metadata: Record<string, string> },
    options: { idempotencyKey: string },
  ): Promise<{ id: string }>;
}

export interface PayoutOutcome {
  paid: number;
  failed: number;
  errors: number;
}

/** Stripe's error code when it has one, else a short fixed word. Never a message. */
export function stripeErrorCode(err: unknown): string {
  if (err && typeof err === "object") {
    const e = err as { code?: unknown; type?: unknown };
    if (typeof e.code === "string" && /^[a-z0-9_]{1,60}$/.test(e.code)) return e.code;
    if (typeof e.type === "string" && /^[A-Za-z]{1,60}$/.test(e.type)) return e.type;
  }
  return "transfer_failed";
}

/** Make the transfers for pending payouts. Returns counts; never throws on a Stripe refusal. */
export async function executePayouts(store: PayoutStore, transfers: TransferApi, livemode: boolean, onlyId?: string): Promise<PayoutOutcome> {
  const outcome: PayoutOutcome = { paid: 0, failed: 0, errors: 0 };
  for (const p of await store.pending(livemode, onlyId)) {
    if (!p.stripe_destination) {
      await store.fail(p.id, "no_destination");
      outcome.failed++;
      continue;
    }
    const group = `payout_${p.id}`;
    // MO-04: a transfer already made for this payout (the record failed last
    // time) is recorded, not made again.
    let earlier: ExistingTransfer | undefined;
    try {
      const found = await transfers.list({ transfer_group: group, limit: 10 });
      earlier = found.data.find((t) => t.transfer_group === group || t.metadata?.akana_payout === p.id);
    } catch {
      // Stripe cannot say whether this payout was paid: leave it pending for the next run.
      outcome.errors++;
      continue;
    }
    let transferId = earlier?.id ?? null;
    if (!transferId) {
      try {
        const t = await transfers.create(
          {
            amount: p.amount_minor,
            currency: p.currency.toLowerCase(),
            destination: p.stripe_destination,
            transfer_group: group,
            description: "Akana royalties",
            metadata: { akana_payout: p.id, akana_org: p.org_id },
          },
          { idempotencyKey: `akana-payout-${p.id}` },
        );
        transferId = t.id;
      } catch (err) {
        await store.fail(p.id, stripeErrorCode(err));
        outcome.failed++;
        continue;
      }
    }
    try {
      await store.complete(p.id, transferId);
      outcome.paid++;
    } catch {
      // The transfer exists; the payout stays pending and the next run
      // finds this transfer by its group and records it.
      outcome.errors++;
    }
  }
  return outcome;
}

/** Start a run and pay it. */
export async function runPayouts(store: PayoutStore, transfers: TransferApi, livemode: boolean, trigger: "cron" | "staff") {
  const runId = await store.startRun(livemode, trigger);
  const outcome = await executePayouts(store, transfers, livemode);
  await store.finish(runId, { ...outcome });
  return { runId, ...outcome };
}

/** The day of the month in London. */
export function londonDay(now: Date): number {
  return Number(new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", day: "numeric" }).format(now));
}

export function isPayoutDay(now: Date, payoutDay: number): boolean {
  return Number.isInteger(payoutDay) && londonDay(now) === payoutDay;
}

/** The ISO weekday in London, 1 Monday to 7 Sunday. */
export function londonIsoWeekday(now: Date): number {
  const name = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", weekday: "short" }).format(now);
  return ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].indexOf(name) + 1;
}

/** The part of royalty_config the schedule reads. */
export interface PayoutCalendar {
  payout_cadence: "weekly" | "monthly";
  payout_weekday: number;
  payout_day: number;
}

/**
 * True when the daily cron should run payouts today (London date). Weekly
 * acts on the configured weekday; monthly acts on payout_day, as before.
 * What each run pays is decided in the database: weekly pays money past the
 * refund window, monthly pays money in closed months (migration 0046).
 */
export function isPayoutDue(now: Date, calendar: PayoutCalendar): boolean {
  if (calendar.payout_cadence === "weekly") {
    return Number.isInteger(calendar.payout_weekday) && londonIsoWeekday(now) === calendar.payout_weekday;
  }
  return isPayoutDay(now, calendar.payout_day);
}
