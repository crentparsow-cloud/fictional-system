import "server-only";
import { holdBilling, releaseBilling, type MirrorSubscription } from "@/lib/deletion-billing";
import { getStripe } from "@/lib/stripe";
import { createAdminClient } from "@/lib/supabase/admin";
import { createUserClient } from "@/lib/supabase/server";

type UserClient = Awaited<ReturnType<typeof createUserClient>>;

/**
 * The request and cancel actions' Stripe side (PO-04, lib/deletion-billing.ts).
 * Neither ever throws or changes what the reader is told: the deletion is
 * scheduled either way, and the job cancels any membership still live when
 * it completes. Only Stripe error codes are logged.
 */
const log = (code: string, reason: string) => console.error(code, reason);

/** The row public.request_account_deletion() returns. */
type RequestRow = { id?: unknown; requested_at?: unknown } | null | undefined;

export async function holdBillingForDeletion(supabase: UserClient, userId: string, row: RequestRow): Promise<void> {
  try {
    const { data, error } = await supabase
      .from("subscriptions")
      .select("stripe_subscription_id, status, cancel_at_period_end")
      .eq("user_id", userId);
    if (error) {
      log("deletion_hold_lookup_failed", error.code ?? "unknown");
      return;
    }
    const rows = (data ?? []) as MirrorSubscription[];
    if (rows.length === 0) return;
    const one = Array.isArray(row) ? row[0] : row;
    const request = {
      // Without the row, the key still holds for the day, so a double submit makes one change.
      id: typeof one?.id === "string" ? one.id : userId,
      requestedAt: typeof one?.requested_at === "string" ? one.requested_at : new Date().toISOString().slice(0, 10),
    };
    const admin = createAdminClient();
    await holdBilling(rows, request, {
      stripe: getStripe().subscriptions,
      async record(subscriptionId) {
        const { error: e } = await admin.rpc("deletion_billing_hold_record", { p_user: userId, p_subscription: subscriptionId });
        if (e) throw Object.assign(new Error("record_failed"), { code: e.code });
      },
      log,
    });
  } catch (err) {
    log("deletion_hold_failed", err instanceof Error ? err.name : "unknown");
  }
}

export async function releaseBillingAfterCancel(userId: string): Promise<void> {
  try {
    const admin = createAdminClient();
    await releaseBilling({
      stripe: getStripe().subscriptions,
      async holds() {
        const { data, error } = await admin.rpc("deletion_billing_holds_to_release", { p_user: userId });
        if (error) throw Object.assign(new Error("lookup_failed"), { code: error.code });
        return (data ?? []) as { stripe_subscription_id: string; requested_at: string }[];
      },
      async release(subscriptionId) {
        const { error } = await admin.rpc("deletion_billing_hold_release", { p_user: userId, p_subscription: subscriptionId });
        if (error) throw Object.assign(new Error("release_failed"), { code: error.code });
      },
      log,
    });
  } catch (err) {
    log("deletion_release_failed", err instanceof Error ? err.name : "unknown");
  }
}
