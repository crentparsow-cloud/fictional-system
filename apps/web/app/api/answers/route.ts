import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { getReaderSession } from "@/lib/auth";
import { FIELD_PATTERN } from "@/lib/answer-fields";
import { MAX_ANSWER_BYTES, seal, unseal } from "@/lib/answers";
import { answerWriteDecision, faithAnswerWriteDecision } from "@/lib/consent";
import { readerDeletion } from "@/lib/account-server";
import { NO_STORE, requireOwnedEnrolment } from "@/lib/enrolment";
import { createAdminClient } from "@/lib/supabase/admin";
import { countFunnelEvent } from "@/lib/funnel";
import { tenantAnswerFacts } from "@/lib/tenant-reader";
import { isBoundedJson, readBoundedJson } from "@/lib/request-body";

/**
 * Reader answers, sealed (F-134).
 *
 *   GET /api/answers?enrolment=<id>  -> { answers: { [field]: value } }
 *   PUT /api/answers { enrolment, field, value } -> { updated_at }
 *       403 { error: "consent_required", message } for a wellbeing
 *       workbook when the reader has no health data consent (F-026),
 *       and for a faith workbook with no faith consent (F-150)
 *       403 { error: "read_only", message } while an account deletion
 *       is pending (F-025): the work can be read, not added to
 *
 * Why the admin client is acceptable on the write path. Clients have no
 * insert or update grant on public.answers at all, so a write has to come
 * from the server. Before the service role touches anything, the route has
 * already (1) confirmed the session, (2) read the enrolment through the
 * reader's own client, so RLS proved they own it, and (3) checked the
 * request tenant matches the enrolment. The value is then sealed with AAD
 * of user | tenant | field. A row written this way cannot be replayed to
 * another reader, tenant or field: the ciphertext simply will not open
 * there. The service role never reads answers back; GET uses the user client.
 *
 * On a tenant host (F-133) the same route serves a tenant-scoped session.
 * requireOwnedEnrolment has already applied the session scope check and the
 * tenant match, so the service role write sits behind both. A tenant session
 * cannot read profiles, workbooks or deletion requests, so the facts the
 * decisions need come from lib/tenant-reader.ts instead; if they cannot be
 * read the write is refused. Nothing is counted for the funnel there.
 *
 * Review AS-01: a PUT is checked for a session before its body is read, the
 * body is read with a hard cap (the answer limit plus room for the envelope),
 * and the value is checked without recursion (lib/request-body.ts). Too big
 * is a 413, malformed is a 400, and neither can throw.
 */
export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** The body: the answer value at most MAX_ANSWER_BYTES, plus the enrolment id, field path and unit. */
const BODY_MAX_BYTES = MAX_ANSWER_BYTES + 1024;
/**
 * The deepest answer shape is a decision matrix (an object of arrays of
 * arrays, depth 3) and the largest a full table (20 rows of 6 cells, about
 * 150 values). These bounds leave room above both and stop a hostile value early.
 */
const VALUE_BOUNDS = { maxDepth: 8, maxNodes: 4096 } as const;
const jsonValue = z.custom<unknown>((v) => isBoundedJson(v, VALUE_BOUNDS));

const PutBody = z
  .object({
    enrolment: z.string().uuid(),
    field: z.string().regex(FIELD_PATTERN),
    value: jsonValue,
    /** The unit the field sits in. Used only for the daily count (0036); never stored with the answer. */
    unit: z.number().int().min(1).max(999).optional(),
  })
  .strict();

export async function GET(request: NextRequest) {
  const check = await requireOwnedEnrolment(request.nextUrl.searchParams.get("enrolment"));
  if (!check.ok) return check.response;
  const { enrolment, supabase, tenantId } = check;

  const { data, error } = await supabase.from("answers").select("field, sealed").eq("enrolment_id", enrolment.id);
  if (error) return NextResponse.json({ error: "read_failed" }, { status: 500, headers: NO_STORE });

  const answers: Record<string, unknown> = {};
  let unreadable = 0;
  for (const row of (data ?? []) as { field: string; sealed: string }[]) {
    try {
      answers[row.field] = await unseal({ userId: enrolment.user_id, tenantId, field: row.field }, row.sealed);
    } catch {
      // A row that will not open for this reader, tenant and field is left
      // out rather than guessed at. Nothing about it is logged.
      unreadable += 1;
    }
  }
  return NextResponse.json({ answers, unreadable }, { headers: NO_STORE });
}

export async function PUT(request: NextRequest) {
  // AS-01: who is asking comes first. Nothing is read from a signed-out caller.
  const session = await getReaderSession();
  if (!session) return NextResponse.json({ error: "sign_in_required" }, { status: 401, headers: NO_STORE });
  const body = await readBoundedJson(request, BODY_MAX_BYTES);
  if (!body.ok) {
    return NextResponse.json(body.error === "too_large" ? { error: "too_large", max_bytes: MAX_ANSWER_BYTES } : { error: body.error }, { status: body.status, headers: NO_STORE });
  }
  const parsed = PutBody.safeParse(body.value);
  if (!parsed.success) return NextResponse.json({ error: "invalid_body" }, { status: 400, headers: NO_STORE });
  const { enrolment: enrolmentId, field, value, unit } = parsed.data;

  if (Buffer.byteLength(JSON.stringify(value), "utf8") > MAX_ANSWER_BYTES) {
    return NextResponse.json({ error: "too_large", max_bytes: MAX_ANSWER_BYTES }, { status: 413, headers: NO_STORE });
  }

  const check = await requireOwnedEnrolment(enrolmentId, session);
  if (!check.ok) return check.response;
  const { enrolment, tenantId } = check;

  // F-133: a tenant-scoped session reads these facts another way. Fail closed.
  const tenantFacts = check.session.scope === "tenant" ? await tenantAnswerFacts(check.supabase, enrolment.workbook_id) : null;
  if (check.session.scope === "tenant" && !tenantFacts) return NextResponse.json({ error: "unavailable" }, { status: 503, headers: NO_STORE });

  // F-025: read only while a deletion is pending. Checked before consent so
  // the reader is told the real reason.
  const deletion = tenantFacts ? { readOnly: tenantFacts.readOnly } : await readerDeletion(check.supabase, enrolment.user_id);
  if (deletion.readOnly) {
    return NextResponse.json(
      // A tenant session is told that it cannot write, not why (R2-6).
      { error: "read_only", message: tenantFacts ? "You cannot add to your work on this site at the moment." : "Your account is read only while its deletion is pending." },
      { status: 403, headers: NO_STORE },
    );
  }

  // Health data consent (F-026). A wellbeing workbook takes no new answers
  // while the reader has no consent in place, for example after withdrawal.
  // Both reads go through the reader's own client; a tier that cannot be
  // read fails closed.
  // Faith consent (F-150) works the same way for a workbook on the Faith and
  // Spirituality shelf.
  const [{ data: wbTier }, { data: profile }] = tenantFacts ? [{ data: tenantFacts.workbook }, { data: tenantFacts.profile }] : await Promise.all([
    check.supabase.from("workbooks").select("safety_tier, genre_id, themes(shelf_id)").eq("id", enrolment.workbook_id).maybeSingle(),
    check.supabase
      .from("profiles")
      .select("health_consent_at, health_consent_version, faith_consent_at, faith_consent_version")
      .eq("user_id", enrolment.user_id)
      .maybeSingle(),
  ]);
  const wbRow = wbTier as unknown as { safety_tier: string | null; genre_id: string | null; themes: { shelf_id: string | null } | null } | null;
  const decision = answerWriteDecision(wbRow?.safety_tier ?? null, {
    consentAt: (profile?.health_consent_at as string | null | undefined) ?? null,
    consentVersion: (profile?.health_consent_version as string | null | undefined) ?? null,
  });
  if (!decision.ok) {
    return NextResponse.json({ error: decision.error, message: decision.message }, { status: decision.status, headers: NO_STORE });
  }
  const faithDecision = faithAnswerWriteDecision(
    { shelfId: wbRow?.themes?.shelf_id ?? null, genreId: wbRow?.genre_id ?? null },
    {
      consentAt: (profile?.faith_consent_at as string | null | undefined) ?? null,
      consentVersion: (profile?.faith_consent_version as string | null | undefined) ?? null,
    },
  );
  if (!faithDecision.ok) {
    return NextResponse.json({ error: faithDecision.error, message: faithDecision.message }, { status: faithDecision.status, headers: NO_STORE });
  }

  let sealed: { sealed: string; keyId: string };
  try {
    sealed = await seal({ userId: enrolment.user_id, tenantId, field }, value);
  } catch {
    return NextResponse.json({ error: "sealing_unavailable" }, { status: 503, headers: NO_STORE });
  }

  // 0036: is this the first save of the field? Read through the reader's own
  // client; only the count of rows comes back, never a value.
  let firstSave = false;
  try {
    const { count } = await check.supabase.from("answers").select("id", { count: "exact", head: true }).eq("enrolment_id", enrolment.id).eq("field", field);
    firstSave = count === 0;
  } catch {
    firstSave = false;
  }

  const updatedAt = new Date().toISOString();
  const admin = createAdminClient();
  const { error } = await admin
    .from("answers")
    .upsert({ enrolment_id: enrolment.id, field, sealed: sealed.sealed, key_id: sealed.keyId, updated_at: updatedAt }, { onConflict: "enrolment_id,field" });
  if (error) return NextResponse.json({ error: "write_failed" }, { status: 500, headers: NO_STORE });

  // F-141 / 0036: one more field answered in this unit. A count, not the
  // field name and never the value. Skipped when the reader has opted out.
  if (firstSave && !tenantFacts) {
    await countFunnelEvent(check.supabase, "field_answered", {
      tenantId,
      workbookId: enrolment.workbook_id,
      unit: unit ?? null,
      headers: request.headers,
      cookies: request.cookies,
      userId: enrolment.user_id,
    });
  }

  return NextResponse.json({ updated_at: updatedAt }, { headers: NO_STORE });
}
