"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { OFFBOARDING_DONE, offboardingNotice, parseOffboardingForm } from "@/lib/admin/tenant-offboarding";
import { getStaffSession } from "@/lib/staff";
import { createUserClient } from "@/lib/supabase/server";
import { clearTenantSignInCache } from "@/lib/tenant-resolve";

/**
 * Suspend, reinstate or remove a white-label tenant (AC-08). Platform owners
 * only, checked here and again in the database (0080 public.staff_tenant_*),
 * which also writes the audit rows. docs/TENANT_OFFBOARDING.md is the runbook.
 */
export async function offboardTenant(formData: FormData): Promise<void> {
  const form = parseOffboardingForm((k) => formData.get(k));
  if (!form.ok) {
    const id = formData.get("tenant_id");
    const back = typeof id === "string" && /^[0-9a-f-]{36}$/.test(id) ? `/admin/white-label/${id}` : "/admin/white-label";
    redirect(`${back}?notice=${form.notice}#offboarding`);
  }
  const back = `/admin/white-label/${form.tenantId}`;
  const staff = await getStaffSession(back);
  if (!staff.roles.includes("owner")) redirect(`${back}?notice=denied#offboarding`);

  const supabase = await createUserClient();
  const { error } =
    form.step === "suspend"
      ? await supabase.rpc("staff_tenant_suspend", { p_tenant: form.tenantId, p_reason: form.reason })
      : form.step === "reinstate"
        ? await supabase.rpc("staff_tenant_reinstate", { p_tenant: form.tenantId, p_reason: form.reason })
        : await supabase.rpc("staff_tenant_remove", { p_tenant: form.tenantId, p_slug: form.slug, p_reason: form.reason });
  if (error) {
    console.error("admin_tenant_offboarding_failed", form.step, error.code ?? "");
    redirect(`${back}?notice=${offboardingNotice(form.step, error.code)}#offboarding`);
  }
  clearTenantSignInCache();
  revalidatePath(back);
  revalidatePath("/admin/white-label");
  redirect(`${back}?notice=${OFFBOARDING_DONE[form.step]}#offboarding`);
}
