/**
 * MO-03 (fix plan 2). Two tabs could each open a Checkout Session for the
 * same title and both be paid. Before a new session is made, the reader's
 * earlier sessions for the title that are still pending are settled here:
 * an open one is expired, so it can no longer be paid; one already paid
 * means the purchase is on its way, and a new checkout is refused. The
 * webhook refunds any duplicate that still gets through (a race inside the
 * same second).
 */

export interface OpenCheckoutApi {
  retrieve(id: string): Promise<{ status: string | null }>;
  expire(id: string): Promise<unknown>;
}

export const ALREADY_PAID_MESSAGE = "You have already paid for this workbook. It will open in a moment.";

/** "paid" when an earlier session for this title has been paid, else "clear" once every open one is expired. */
export async function settleOpenCheckouts(api: OpenCheckoutApi, sessionIds: string[]): Promise<"clear" | "paid"> {
  for (const id of sessionIds) {
    const s = await api.retrieve(id);
    if (s.status === "complete") return "paid";
    if (s.status !== "open") continue;
    try {
      await api.expire(id);
    } catch {
      // Paid in the moment between the read and the expiry, or Stripe could not be reached.
      const again = await api.retrieve(id);
      if (again.status !== "expired") return "paid";
    }
  }
  return "clear";
}
