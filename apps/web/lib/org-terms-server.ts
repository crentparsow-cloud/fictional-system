import "server-only";
import { createUserClient } from "@/lib/supabase/server";
import { orgTermsErrorReason, parseOrgTermsCurrent, parseOrgTermsStatus, type OrgTermsPair, type OrgTermsStatus } from "@/lib/org-terms";

/**
 * Server side of the organisation terms acceptance (migration 0089). Every
 * call runs as the signed-in person through the public wrappers, so the
 * database decides whose row is written and which versions are in force.
 */

/** The pair in force now, or null when none is (sign-up stays closed). */
export async function loadOrgTermsCurrent(): Promise<OrgTermsPair | null> {
  try {
    const supabase = await createUserClient();
    const { data, error } = await supabase.rpc("org_terms_current");
    if (error) throw new Error(error.code ?? "rpc");
    return parseOrgTermsCurrent(data);
  } catch (e) {
    console.error("org_terms_current_failed", e instanceof Error ? e.message : "unknown");
    return null;
  }
}

/** Records the acceptance before payment starts. Returns the row id, or null when it did not save. */
export async function recordOrgTermsAcceptance(a: { pair: OrgTermsPair; orgName: string; plan: string }): Promise<number | null> {
  const supabase = await createUserClient();
  const { data, error } = await supabase.rpc("record_org_terms_acceptance", {
    p_terms_version: a.pair.terms,
    p_dpa_version: a.pair.dpa,
    p_org_name: a.orgName,
    p_plan: a.plan,
  });
  if (error || data === null || data === undefined) {
    console.error("record_org_terms_failed", orgTermsErrorReason(error?.code), error?.code ?? "no_id");
    return null;
  }
  const id = Number(data);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

/** Links the acceptance to the Checkout Session it led to. The webhook can still attach it from the metadata if this fails. */
export async function linkOrgTermsAcceptance(id: number, sessionId: string): Promise<boolean> {
  const supabase = await createUserClient();
  const { data, error } = await supabase.rpc("link_org_terms_acceptance", { p_id: id, p_session: sessionId });
  if (error || data !== true) {
    console.error("link_org_terms_failed", error?.code ?? "not_linked");
    return false;
  }
  return true;
}

/** Where an organisation stands, for staff and the organisation's managers. Null when it cannot be read. */
export async function loadOrgTermsStatus(orgId: string): Promise<OrgTermsStatus | null> {
  const supabase = await createUserClient();
  const { data, error } = await supabase.rpc("org_terms_status", { p_org: orgId });
  if (error) {
    console.error("org_terms_status_failed", error.code ?? "");
    return null;
  }
  return parseOrgTermsStatus(data);
}

/**
 * Whether staff may start a licence, a pilot or billing for this
 * organisation: it has accepted the pair in force, at checkout or in
 * writing. Demo organisations are exempt, as nobody contracts through them.
 */
export async function orgTermsAgreed(orgId: string): Promise<boolean> {
  const supabase = await createUserClient();
  const { data: org } = await supabase.from("organisations").select("is_demo").eq("id", orgId).maybeSingle();
  if ((org as { is_demo?: boolean } | null)?.is_demo === true) return true;
  const status = await loadOrgTermsStatus(orgId);
  return status?.isCurrent === true;
}

/** An owner accepts the pair in force for the organisation (0091). Returns the row id, or the error code. */
export async function acceptOrgTermsUpdate(orgId: string, pair: OrgTermsPair): Promise<{ ok: true; id: number } | { ok: false; code: string | undefined }> {
  const supabase = await createUserClient();
  const { data, error } = await supabase.rpc("accept_org_terms_update", { p_org: orgId, p_terms_version: pair.terms, p_dpa_version: pair.dpa });
  if (error) {
    console.error("accept_org_terms_update_failed", orgTermsErrorReason(error.code), error.code ?? "");
    return { ok: false, code: error.code };
  }
  const id = Number(data);
  return Number.isSafeInteger(id) && id > 0 ? { ok: true, id } : { ok: false, code: undefined };
}
