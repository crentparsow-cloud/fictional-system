"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { isUuid } from "@/lib/admin/leads";
import { adminAbilities } from "@/lib/admin/permissions";
import { isSupportStatus } from "@/lib/admin/support";
import { getStaffSession } from "@/lib/staff";
import { createUserClient } from "@/lib/supabase/server";

/** Change a support message's status (F-090). RLS allows the status column only; a trigger writes the audit row. */
export async function setSupportStatus(fd: FormData): Promise<void> {
  const staff = await getStaffSession("/admin/support");
  const id = fd.get("id");
  const status = fd.get("status");
  if (!isUuid(id) || !isSupportStatus(status)) redirect("/admin/support?notice=invalid");
  if (!adminAbilities(staff.roles).updateSupport) redirect(`/admin/support/${id}?notice=denied`);
  const supabase = await createUserClient();
  const { data, error } = await supabase.from("support_messages").update({ status }).eq("id", id).select("id");
  if (error || !data?.length) {
    console.error("admin_support_status_failed", error?.code ?? "no_row");
    redirect(`/admin/support/${id}?notice=failed`);
  }
  revalidatePath("/admin/support");
  revalidatePath("/admin");
  redirect(`/admin/support/${id}?notice=status`);
}

const DP_OUTCOMES = ["answered", "refused", "withdrawn", "not_data_protection"] as const;

/** Close a data protection request with its outcome (PO-07, 0080 public.data_protection_close checks the role and audits). */
export async function closeDataProtectionRequest(fd: FormData): Promise<void> {
  await getStaffSession("/admin/support");
  const id = fd.get("id");
  const outcome = fd.get("outcome");
  if (!isUuid(id) || typeof outcome !== "string" || !(DP_OUTCOMES as readonly string[]).includes(outcome)) redirect("/admin/support?notice=invalid");
  const supabase = await createUserClient();
  const { data, error } = await supabase.rpc("data_protection_close", { p_id: id, p_outcome: outcome });
  if (error || data !== true) {
    console.error("admin_dp_close_failed", error?.code ?? "no_row");
    redirect(`/admin/support?notice=${error?.code === "42501" ? "denied" : "failed"}`);
  }
  revalidatePath("/admin/support");
  redirect("/admin/support?notice=status");
}
