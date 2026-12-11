"use server";

import { redirect } from "next/navigation";
import { isDeleteConfirmed, type YouNotice } from "@/lib/account";
import { holdBillingForDeletion, releaseBillingAfterCancel } from "@/lib/deletion-billing-server";
import { requireReaderFactor } from "@/lib/mfa/reader-gate-server";
import { createUserClient } from "@/lib/supabase/server";

/**
 * You tab actions (F-025). Each runs as the signed-in reader through the
 * user client, so the security definer functions in 0006 and 0007 see
 * app.uid() and act on that reader only. They return to /you with a notice.
 *
 * Review M3: a reader with two-step sign-in must have given the code on this
 * session before any of these runs. The layout asks on the page; this holds
 * when the action is posted directly.
 */

const back = (notice: YouNotice): never => redirect(`/you?notice=${notice}#your-data`);

export async function requestDeletion(formData: FormData): Promise<void> {
  if (!isDeleteConfirmed(formData.get("confirm"))) back("deletion-confirm");
  const supabase = await createUserClient();
  const { data } = await supabase.auth.getUser();
  if (!data.user) redirect("/sign-in?next=/you");
  await requireReaderFactor(data.user, "/you");
  const { data: row, error } = await supabase.rpc("request_account_deletion");
  if (error) back("deletion-failed");
  // PO-04: billing stops now. Every live membership is set to end at the
  // period end in Stripe, so nothing renews in the 7 days (lib/deletion-billing.ts).
  await holdBillingForDeletion(supabase, data.user.id, row as { id?: unknown; requested_at?: unknown } | null);
  back("deletion-requested");
}

export async function cancelDeletion(): Promise<void> {
  const supabase = await createUserClient();
  const { data } = await supabase.auth.getUser();
  if (!data.user) redirect("/sign-in?next=/you");
  await requireReaderFactor(data.user, "/you");
  const { error } = await supabase.rpc("cancel_account_deletion");
  if (error) back("cancel-failed");
  // PO-04: the memberships the request set to end renew again.
  await releaseBillingAfterCancel(data.user.id);
  back("deletion-cancelled");
}

/** Calls app.clear_health_consent() through its public wrapper (0006). */
export async function withdrawHealthConsent(): Promise<void> {
  const supabase = await createUserClient();
  const { data } = await supabase.auth.getUser();
  if (!data.user) redirect("/sign-in?next=/you");
  await requireReaderFactor(data.user, "/you");
  const { error } = await supabase.rpc("clear_health_consent");
  if (error) back("consent-failed");
  back("consent-withdrawn");
}

/** Calls app.clear_faith_consent() through its public wrapper (0015, F-150). */
export async function withdrawFaithConsent(): Promise<void> {
  const supabase = await createUserClient();
  const { data } = await supabase.auth.getUser();
  if (!data.user) redirect("/sign-in?next=/you");
  await requireReaderFactor(data.user, "/you");
  const { error } = await supabase.rpc("clear_faith_consent");
  if (error) back("faith-consent-failed");
  back("faith-consent-withdrawn");
}

const sharedBack = (code: "left" | "removed" | "withdrawn" | "failed"): never => redirect(`/you?shared=${code}#membership`);

/**
 * The buyer removes the person on the second place, or withdraws an unused
 * invitation (migration 0041, app.seat_remove). Access ends at once for the
 * person removed. Their answers stay theirs.
 */
export async function removeSharedMember(): Promise<void> {
  const supabase = await createUserClient();
  const { data } = await supabase.auth.getUser();
  if (!data.user) redirect("/sign-in?next=/you");
  await requireReaderFactor(data.user, "/you");
  const { data: result, error } = await supabase.rpc("seat_remove", {});
  if (error) sharedBack("failed");
  sharedBack(result === "removed" ? "removed" : "withdrawn");
}

/** The member leaves a shared membership (app.seat_leave). */
export async function leaveSharedMembership(): Promise<void> {
  const supabase = await createUserClient();
  const { data } = await supabase.auth.getUser();
  if (!data.user) redirect("/sign-in?next=/you");
  await requireReaderFactor(data.user, "/you");
  const { data: result, error } = await supabase.rpc("seat_leave");
  if (error || result !== "left") sharedBack("failed");
  sharedBack("left");
}
