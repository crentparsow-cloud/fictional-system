"use server";

import { redirect } from "next/navigation";
import { parseTenantJoinForm, tenantRefusalPath } from "@/lib/tenant-checkout";
import { startTenantMembershipCheckout } from "@/lib/tenant-checkout-flow";
import { tenantCheckoutDeps } from "@/lib/tenant-checkout-server";

/**
 * Join the Akana membership from a tenant site (fix plan 2, batch 6). It is
 * an Akana membership, sold by Akana, managed on the Akana site. The same
 * checks as a workbook (lib/tenant-checkout-flow.ts), with the membership
 * consent and the Akana site's trial rule.
 */
export async function joinOnTenantSite(formData: FormData): Promise<void> {
  const input = parseTenantJoinForm(formData);
  if (!input) redirect("/join?error=failed");
  const back = input.from ? `/join?w=${input.from}` : "/join";
  const result = await startTenantMembershipCheckout(input, tenantCheckoutDeps());
  if (!result.ok) redirect(tenantRefusalPath(result.reason, back));
  redirect(result.url);
}
