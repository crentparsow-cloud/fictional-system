import "server-only";
import { localParts } from "@/lib/today/reminders";
import { createUserClient } from "@/lib/supabase/server";
import { ownEnrolmentIds } from "@/lib/own-enrolments";

/**
 * Has the signed-in reader finished a step today? Reads their own events,
 * filtered by their own enrolment ids (ST-01) with RLS on top.
 */
export async function finishedStepToday(userId: string, timeZone: string, now: Date = new Date()): Promise<boolean> {
  try {
    const supabase = await createUserClient();
    const since = new Date(now.getTime() - 36 * 3_600_000).toISOString();
    const own = await ownEnrolmentIds(supabase, userId);
    const { data } = await supabase.from("progress_events").select("at").in("enrolment_id", own).eq("kind", "step_done").gte("at", since).limit(200);
    const today = localParts(now, timeZone).date;
    return ((data ?? []) as { at: string }[]).some((e) => localParts(new Date(e.at), timeZone).date === today);
  } catch {
    return false;
  }
}
