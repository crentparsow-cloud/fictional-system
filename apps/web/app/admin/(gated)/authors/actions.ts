"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { adminAbilities } from "@/lib/admin/permissions";
import { bioReviewFlags } from "@/lib/house-style";
import { originFrom } from "@/lib/partner";
import { getStaffSession } from "@/lib/staff";
import { bioClaimFlags, cleanEmail, isUuid, parseOrgRole, str, studioErrorNotice, type StudioNotice } from "@/lib/studio";
import { readLicenceFile, readLicenceTextRow, sendOrgInvite } from "@/lib/studio-server";
import { parseEndDate, parseEndParty, type LicenceAdminNotice } from "@/lib/licence-end";
import { createUserClient } from "@/lib/supabase/server";

/**
 * Staff side of author onboarding (F-033, F-034, F-036). Platform owners and
 * editors invite the first person to an organisation, review bios and check
 * signed licence uploads. The 0013 functions check the staff role again and
 * write the audit row.
 */

const HOME = "/admin/authors";

function back(notice: StudioNotice): never {
  redirect(`${HOME}?notice=${notice}`);
}

async function staffWriter() {
  const staff = await getStaffSession(HOME);
  if (!adminAbilities(staff.roles).createOrganisations) back("denied");
  return staff;
}

export async function staffInvite(formData: FormData): Promise<void> {
  await staffWriter();
  const org = String(formData.get("org") ?? "");
  const email = cleanEmail(formData.get("email"));
  const role = parseOrgRole(formData.get("role"));
  if (!isUuid(org) || !email || !role) back("invalid");
  const supabase = await createUserClient();
  const { data } = await supabase.from("organisations").select("display_name, kind").eq("id", org).maybeSingle();
  if (!data || data.kind === "akana_house") back("invalid");
  const notice = await sendOrgInvite({
    origin: originFrom(await headers()),
    orgId: org,
    orgName: data.display_name as string,
    email,
    role,
    inviter: "The Akana team",
  });
  revalidatePath(HOME);
  back(notice);
}

export async function reviewBio(formData: FormData): Promise<void> {
  await staffWriter();
  const author = String(formData.get("author") ?? "");
  const approve = formData.get("decision") === "approve";
  if (!isUuid(author)) back("invalid");
  const supabase = await createUserClient();
  // Flags are worked out again here from the text itself, not taken from what the author's page stored.
  const { data } = await supabase.rpc("staff_pending_bios");
  const row = ((data ?? []) as { author_id: string; bio_draft: string | null }[]).find((r) => r.author_id === author);
  if (!row) back("failed");
  const flags = bioReviewFlags(row.bio_draft ?? "", bioClaimFlags(row.bio_draft ?? ""));
  const { error } = await supabase.rpc("author_bio_review", {
    p_author: author,
    p_approve: approve,
    p_flag_count: flags.length,
    p_reason: str(formData.get("reason"), 500) || null,
  });
  if (error) back(studioErrorNotice(error.code, error.message));
  revalidatePath(HOME);
  back("saved");
}

export async function verifyLicence(formData: FormData): Promise<void> {
  await staffWriter();
  const licence = String(formData.get("licence") ?? "");
  if (!isUuid(licence)) back("invalid");
  const supabase = await createUserClient();
  const { error } = await supabase.rpc("licence_verify", {
    p_licence: licence,
    p_accept: formData.get("decision") === "accept",
    p_reason: str(formData.get("reason"), 500) || null,
  });
  if (error) back(studioErrorNotice(error.code, error.message));
  revalidatePath(HOME);
  back("saved");
}

function backLicence(notice: LicenceAdminNotice): never {
  redirect(`${HOME}?licence=${notice}#lt-h`);
}

/**
 * 0089: a platform owner approves a licence text version, so authors can
 * sign it for real books. The page and this action check that the file on
 * this deploy matches the hash the database holds for that version; the
 * database (0013 licence_text_approve) checks the owner role, which from
 * 0074 counts only on a second-factor session, refuses placeholder text and
 * anything not a draft, and audits with the reason.
 */
export async function approveLicenceText(formData: FormData): Promise<void> {
  const staff = await getStaffSession(HOME);
  if (!staff.roles.includes("owner")) back("denied");
  const version = str(formData.get("version"), 40);
  const reason = str(formData.get("reason"), 500);
  if (!/^[0-9]+\.[0-9]+\.[0-9]+(-draft)?$/.test(version) || !reason || formData.get("confirm") !== "yes") back("invalid");
  const row = await readLicenceTextRow(version);
  const file = readLicenceFile();
  if (!row || !file || row.content_sha256 !== file.sha256) backLicence("text-mismatch");
  const supabase = await createUserClient();
  const { error } = await supabase.rpc("licence_text_approve", { p_version: version, p_reason: reason });
  if (error) back(studioErrorNotice(error.code, error.message));
  revalidatePath(HOME);
  backLicence("text-approved");
}

/**
 * 0089: staff record that an author licence ends, because the author or
 * Akana gave notice or ended it at once (author licence section 10). A blank
 * date means now: the workbooks come off sale at once. A later date is
 * picked up by the nightly sweep. Platform owners and editors; the database
 * checks again and audits.
 */
export async function recordLicenceEnd(formData: FormData): Promise<void> {
  await staffWriter();
  const ref = str(formData.get("ref"), 12).toUpperCase();
  const party = parseEndParty(formData.get("party"));
  const reason = str(formData.get("reason"), 500);
  const endAt = parseEndDate(formData.get("end_date"));
  if (!/^LIC-[0-9A-HJKMNP-TV-Z]{5}$/.test(ref) || !party || !reason || endAt === "invalid" || formData.get("confirm") !== "yes") back("invalid");
  const supabase = await createUserClient();
  const { data: licence } = await supabase.from("licences").select("id").eq("ref", ref).eq("status", "active").maybeSingle();
  if (!licence) back("invalid");
  const { data, error } = await supabase.rpc("licence_end_record", {
    p_licence: (licence as { id: string }).id,
    p_end_at: endAt,
    p_party: party,
    p_reason: reason,
  });
  if (error) back(studioErrorNotice(error.code, error.message));
  revalidatePath(HOME);
  backLicence(data === "ended" ? "end-now" : "end-scheduled");
}
