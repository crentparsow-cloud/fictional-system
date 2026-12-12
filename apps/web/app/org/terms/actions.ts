"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { requireRoleMfa } from "@/lib/mfa/role-mfa-server";
import { orgTermsDecision, orgTermsUpdateError, type OrgTermsUpdateNotice } from "@/lib/org-terms";
import { acceptOrgTermsUpdate, loadOrgTermsCurrent } from "@/lib/org-terms-server";
import { requireOrgConsole, withOrgParam } from "@/lib/org-pilot-server";

/**
 * An owner accepts a new version of the organisation terms and the data
 * processing agreement (0091). The box must be ticked and the versions shown
 * must be the pair in force. public.accept_org_terms_update checks the owner
 * role and the versions again, records the row against the organisation, and
 * audits it.
 */
function back(notice: OrgTermsUpdateNotice, orgId: string, multi: boolean): never {
  const p = withOrgParam("/org/terms", orgId, multi);
  redirect(`${p}${p.includes("?") ? "&" : "?"}notice=${notice}`);
}

export async function acceptOrgTerms(formData: FormData): Promise<void> {
  const ctx = await requireOrgConsole("/org/terms", String(formData.get("org") ?? ""));
  await requireRoleMfa(ctx.org.role, withOrgParam("/org/terms", ctx.org.id, ctx.multi));
  if (ctx.org.role !== "owner") back("denied", ctx.org.id, ctx.multi);
  const decision = orgTermsDecision((k) => formData.get(k), await loadOrgTermsCurrent());
  if (!decision.ok) back(formData.get("org_terms") === "yes" ? "changed" : "unticked", ctx.org.id, ctx.multi);
  const r = await acceptOrgTermsUpdate(ctx.org.id, decision.pair);
  if (!r.ok) back(orgTermsUpdateError(r.code), ctx.org.id, ctx.multi);
  revalidatePath("/org/terms");
  revalidatePath("/org");
  back("accepted", ctx.org.id, ctx.multi);
}
