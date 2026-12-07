import "server-only";

/**
 * Ids of the reader's own enrolments, read under their own client (ST-01).
 *
 * Queries over answers or progress_events across all of a reader's
 * enrolments must filter by these ids, not by row level security alone. With
 * RLS alone the planner scans the whole table and runs the policy once per
 * row (half a second per view on a 1 GB table). With an explicit
 * enrolment_id list it uses the (enrolment_id, ...) indexes. RLS still
 * applies on top, so the rows read are the same.
 */
type EnrolmentReader = {
  from: (table: "enrolments") => {
    select: (cols: "id") => { eq: (col: "user_id", v: string) => PromiseLike<{ data: unknown; error: unknown }> };
  };
};

export async function ownEnrolmentIds(supabase: unknown, userId: string): Promise<string[]> {
  const { data, error } = await (supabase as EnrolmentReader).from("enrolments").select("id").eq("user_id", userId);
  if (error) throw error;
  return ((data ?? []) as { id: string }[]).map((r) => r.id);
}
