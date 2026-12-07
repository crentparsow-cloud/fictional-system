import { after, NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { getReaderSession } from "@/lib/auth";
import { NO_STORE, requireOwnedEnrolment } from "@/lib/enrolment";
import { readBoundedJson } from "@/lib/request-body";
import { originFrom } from "@/lib/partner";
import { sendStageUpdate } from "@/lib/partner-flow";
import { createPartnerMail, mailerEnvFromProcess } from "@/lib/partner-mail";
import { createAdminClient } from "@/lib/supabase/admin";
import { countFunnelEvent } from "@/lib/funnel";
import { announceFinish } from "@/lib/friends/server";

/**
 * Progress events (F-020): ids and timestamps only, never an answer or a
 * feeling. POST /api/progress { enrolment, kind, ref? } -> { ok }
 *
 * ref by kind: unit_opened and checkin_done carry the unit number,
 * step_done the exercise id, daily_check_done nothing (ref is stored null,
 * so no date or score is ever written there). The pattern matches the 0003
 * check on progress_events.ref.
 *
 * A repeat of a one-off fact (unit_opened, step_done, checkin_done,
 * finished) hits the unique index from 0071 and answers 200 with
 * { ok: true, duplicate: true }. toolkit_used and daily_check_done repeat.
 *
 * The insert goes through the reader's own client, so RLS checks ownership
 * a second time and the row is refused if the enrolment is not theirs. No
 * admin client here; there is nothing to seal. Nothing in this table is ever
 * turned into a streak or a missed-day count (F-018).
 *
 * Check-in partner (F-030): after a step_done or checkin_done is stored,
 * and once the response has gone, public.partner_stage_update decides
 * whether the reader has reached a new stage and whether their partner
 * should hear about it (accepted partner, share level, the wellbeing choice,
 * one a week). The stage is worked out in the database from the pinned
 * version and the stored events, never from anything the client claims. The
 * email carries the stage as a number only. Best effort: a failure here
 * never fails the progress write.
 */
export const dynamic = "force-dynamic";

/** An enrolment id, a kind, a short ref and a unit: well under this. */
const BODY_MAX_BYTES = 4096;

const Body = z
  .object({
    enrolment: z.string().uuid(),
    kind: z.enum(["unit_opened", "step_done", "checkin_done", "daily_check_done", "toolkit_used", "finished"]),
    ref: z
      .string()
      .regex(/^[a-z0-9][a-z0-9_:~.-]{0,79}$/)
      .optional(),
    /** The unit the step was done in. Used only for the daily count (0036); never stored with the event. */
    unit: z.number().int().min(1).max(999).optional(),
  })
  .strict();

export async function POST(request: NextRequest) {
  // Review AS-01: the session first, then a body read with a hard cap.
  const session = await getReaderSession();
  if (!session) return NextResponse.json({ error: "sign_in_required" }, { status: 401, headers: NO_STORE });
  const body = await readBoundedJson(request, BODY_MAX_BYTES);
  if (!body.ok) return NextResponse.json({ error: body.error }, { status: body.status, headers: NO_STORE });
  const parsed = Body.safeParse(body.value);
  if (!parsed.success) return NextResponse.json({ error: "invalid_body" }, { status: 400, headers: NO_STORE });

  const check = await requireOwnedEnrolment(parsed.data.enrolment, session);
  if (!check.ok) return check.response;

  const { error } = await check.supabase
    .from("progress_events")
    .insert({ enrolment_id: check.enrolment.id, kind: parsed.data.kind, ref: parsed.data.ref ?? null });
  // 0026 refuses progress while an account deletion is pending (F-025).
  if (error?.code === "AKR01") return NextResponse.json({ error: "read_only" }, { status: 403, headers: NO_STORE });
  // 0071: a one-off fact already stored is a success, not an error. A retry
  // from the device queue or a second tab lands here. Nothing else runs, so
  // the side effects below happen once.
  if (error?.code === "23505") return NextResponse.json({ ok: true, duplicate: true }, { headers: NO_STORE });
  if (error) return NextResponse.json({ error: "write_failed" }, { status: 500, headers: NO_STORE });

  // F-133: on a tenant host the event is stored and that is all. Funnel
  // counts, marks, friends and the check-in partner belong to the Akana site;
  // a tenant-scoped session has no access to any of them.
  if (check.session.scope === "tenant") return NextResponse.json({ ok: true }, { headers: NO_STORE });

  // F-141: daily counts with ids only. The first opening of unit 1 starts the
  // free week; the first check-in on a unit completes a week; the first time
  // a step is done it is a step finished, counted against its unit (0036, the
  // drop-off signal beside fields answered). Skipped when the reader has
  // opted out. The reader's id goes in as a daily hash only (lib/visitor-id.ts).
  try {
    const funnelEvent =
      parsed.data.kind === "checkin_done"
        ? "week_completed"
        : parsed.data.kind === "unit_opened" && parsed.data.ref === "1"
          ? "free_week_started"
          : parsed.data.kind === "step_done"
            ? "step_finished"
            : null;
    const firstTime =
      funnelEvent &&
      parsed.data.ref &&
      (
        await check.supabase
          .from("progress_events")
          .select("id", { count: "exact", head: true })
          .eq("enrolment_id", check.enrolment.id)
          .eq("kind", parsed.data.kind)
          .eq("ref", parsed.data.ref)
      ).count === 1;
    if (funnelEvent && firstTime) {
      await countFunnelEvent(check.supabase, funnelEvent, {
        tenantId: check.enrolment.tenant_id,
        workbookId: check.enrolment.workbook_id,
        unit: funnelEvent === "step_finished" ? (parsed.data.unit ?? null) : null,
        headers: request.headers,
        cookies: request.cookies,
        userId: check.enrolment.user_id,
      });
    }
  } catch {
    console.error("funnel_progress_failed");
  }

  // 4.5: marks are worked out in the database from the reader's own progress.
  // Best effort: a failure here never fails the progress write.
  if (parsed.data.kind === "step_done" || parsed.data.kind === "checkin_done" || parsed.data.kind === "finished") {
    try {
      await check.supabase.rpc("award_milestones");
    } catch {
      console.error("milestones_after_progress_failed");
    }
  }

  // 6.2: a friend doing this workbook hears "something happened" over Realtime, with no payload.
  // The finish itself was marked by the database trigger (0066). Best effort, after the response.
  if (parsed.data.kind === "step_done") {
    const userId = check.enrolment.user_id;
    const workbookId = check.enrolment.workbook_id;
    after(() => announceFinish(userId, workbookId));
  }

  if (parsed.data.kind === "step_done" || parsed.data.kind === "checkin_done") {
    const enrolmentId = check.enrolment.id;
    const origin = originFrom(request.headers);
    after(async () => {
      try {
        const admin = createAdminClient();
        const mail = createPartnerMail({ env: mailerEnvFromProcess(), origin });
        await sendStageUpdate(enrolmentId, { rpc: (fn, args) => admin.rpc(fn, args), mail });
      } catch (e) {
        console.error("partner_after_progress", e instanceof Error ? e.name : "unknown");
      }
    });
  }

  return NextResponse.json({ ok: true }, { headers: NO_STORE });
}
