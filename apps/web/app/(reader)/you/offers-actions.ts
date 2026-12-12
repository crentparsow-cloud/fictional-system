"use server";

import { redirect } from "next/navigation";
import { offersChoice } from "@/lib/marketing-optout";
import { requireReaderFactor } from "@/lib/mfa/reader-gate-server";
import { createUserClient } from "@/lib/supabase/server";

/**
 * The "Offers by email" switch in You (0088). Runs as the signed-in reader
 * through the user client, so public.marketing_optout_set acts on that reader
 * only. Returns to /you with a notice.
 */
export async function setOffers(formData: FormData): Promise<void> {
  const choice = offersChoice(formData);
  if (!choice) redirect("/you?offers=error#offers");
  const supabase = await createUserClient();
  const { data } = await supabase.auth.getUser();
  if (!data.user) redirect("/sign-in?next=/you");
  await requireReaderFactor(data.user, "/you");
  const { error } = await supabase.rpc("marketing_optout_set", { p_opt_out: choice === "off", p_source: "settings" });
  if (error) {
    console.error("marketing_optout_failed", error.code);
    redirect("/you?offers=error#offers");
  }
  redirect(`/you?offers=${choice}#offers`);
}
