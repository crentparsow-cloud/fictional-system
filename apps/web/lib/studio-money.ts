/**
 * PR-13: the Studio's money lives on one page. The old earnings and payments
 * addresses redirect to it, keeping the organisation and month range.
 */
export const STUDIO_MONEY_PATH = "/studio/money";

const KEEP = ["org", "from", "to"] as const;

export function moneyRedirect(sp: Record<string, string | string[] | undefined>, anchor: "payments" | null): string {
  const q = new URLSearchParams();
  for (const k of KEEP) {
    const v = sp[k];
    if (typeof v === "string" && v) q.set(k, v);
  }
  const qs = q.toString();
  return `${STUDIO_MONEY_PATH}${qs ? `?${qs}` : ""}${anchor ? `#${anchor}` : ""}`;
}
