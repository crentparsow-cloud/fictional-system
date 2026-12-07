"use server";

import { redirect } from "next/navigation";
import { parseTenantBuyForm, tenantRefusalPath } from "@/lib/tenant-checkout";
import { startTenantWorkbookCheckout } from "@/lib/tenant-checkout-flow";
import { tenantCheckoutDeps } from "@/lib/tenant-checkout-server";

/**
 * Buy one workbook on a tenant site (fix plan 2, batch 6). Akana is the
 * seller of record. The order and every refusal are in
 * lib/tenant-checkout-flow.ts: the central scope check, the two switches,
 * two-step accounts, the gates, demo and faith titles, the consent, and
 * the database's own checks behind each write. The form names the workbook
 * and the two versions the reader agreed to; nothing else is read from it.
 */
export async function buyOnTenantSite(formData: FormData): Promise<void> {
  const input = parseTenantBuyForm(formData);
  if (!input) redirect("/");
  const back = `/buy/${input.slug}`;
  const result = await startTenantWorkbookCheckout(input, tenantCheckoutDeps());
  if (!result.ok) redirect(tenantRefusalPath(result.reason, back));
  // Stripe's hosted page. The address comes from Stripe's answer, never from the request.
  redirect(result.url);
}
