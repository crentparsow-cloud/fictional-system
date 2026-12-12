"use server";

import { revalidatePath } from "next/cache";
import {
  moderationAbilities,
  moderationErrorMessage,
  notifyTargets,
  parseFind,
  parseLift,
  parseRemove,
  parseRestrict,
  readFindResult,
  type Feature,
  type FindResult,
} from "@/lib/admin/moderation";
import { notifyModeration, setSignInBan, type NotifyStatus } from "@/lib/admin/moderation-server";
import { getStaffSession } from "@/lib/staff";
import { createUserClient } from "@/lib/supabase/server";

/**
 * Online safety actions (0091, docs/compliance/moderation-procedure.md).
 * Server actions over POST, so no address or reference goes in a URL. Each
 * calls a 0091 function as the signed-in staff member: the database checks
 * the role, writes the log row and the audit row. Then the person is told by
 * email, and for a suspension or restore their sign-in is blocked or
 * unblocked in Supabase Auth.
 */

export type FindState =
  | { status: "idle"; attempt: number }
  | { status: "error"; attempt: number; message: string }
  | { status: "done"; attempt: number; result: FindResult; query: string };

export type ActionState = { status: "idle" | "ok" | "error"; attempt: number; message: string };

const PATH = "/admin/moderation";
const done = (prev: ActionState, ok: boolean, message: string): ActionState => ({ status: ok ? "ok" : "error", attempt: prev.attempt + 1, message });

function mailLine(s: NotifyStatus): string {
  if (s === "sent") return " They have been emailed.";
  if (s === "skipped") return " The email was already sent, or the address is suppressed.";
  if (s === "no_address") return " There is no address to email, so nobody was told. Note it on the support message.";
  return " The email did not send. Tell them by replying to their message, and note it.";
}

export async function findAccount(prev: FindState, fd: FormData): Promise<FindState> {
  const attempt = prev.attempt + 1;
  const staff = await getStaffSession(PATH);
  if (!moderationAbilities(staff.roles).moderate) return { status: "error", attempt, message: moderationErrorMessage("AKM01") };
  const input = parseFind((k) => fd.get(k));
  if (!input.ok) return { status: "error", attempt, message: input.message };
  const supabase = await createUserClient();
  const { data, error } = await supabase.rpc("staff_moderation_find", { p_query: input.value.query, p_reason: input.value.reason });
  if (error) {
    console.error("moderation_find_failed", error.code ?? "");
    return { status: "error", attempt, message: moderationErrorMessage(error.code) };
  }
  return { status: "done", attempt, result: readFindResult(data), query: input.value.query };
}

export async function removeMessage(prev: ActionState, fd: FormData): Promise<ActionState> {
  const staff = await getStaffSession(PATH);
  if (!moderationAbilities(staff.roles).moderate) return done(prev, false, moderationErrorMessage("AKM01"));
  const input = parseRemove((k) => fd.get(k));
  if (!input.ok) return done(prev, false, input.message);
  const v = input.value;
  const supabase = await createUserClient();
  const { data, error } = await supabase.rpc("staff_remove_message", {
    p_kind: v.kind,
    p_id: v.id,
    p_reason_code: v.reasonCode,
    p_note: v.note,
    p_support: v.support,
  });
  if (error) {
    console.error("moderation_remove_failed", error.code ?? "");
    return done(prev, false, moderationErrorMessage(error.code));
  }
  const t = notifyTargets(data);
  const mail = t.actionId
    ? await notifyModeration({ actionId: t.actionId, userId: t.userId, partnerId: t.partnerId, notice: { template: "message_removed", subject: v.kind, reason: v.reasonCode } })
    : "no_address";
  revalidatePath(PATH);
  return done(prev, true, `Removed and logged.${mailLine(mail)} Look the account up again to see it.`);
}

export async function restrictFeature(prev: ActionState, fd: FormData): Promise<ActionState> {
  const staff = await getStaffSession(PATH);
  const can = moderationAbilities(staff.roles);
  const input = parseRestrict((k) => fd.get(k));
  if (!input.ok) return done(prev, false, input.message);
  const v = input.value;
  if (!can.moderate || (v.feature === "account" && !can.suspend)) return done(prev, false, moderationErrorMessage("AKM01"));
  const supabase = await createUserClient();
  const { data, error } = await supabase.rpc("staff_restrict", {
    p_feature: v.feature,
    p_target: v.target,
    p_reason_code: v.reasonCode,
    p_note: v.note,
    p_support: v.support,
  });
  if (error) {
    console.error("moderation_restrict_failed", error.code ?? "");
    return done(prev, false, moderationErrorMessage(error.code));
  }
  const t = notifyTargets(data);
  // The sign-in block is applied again on a repeat, in case the first one failed.
  const banned = v.feature === "account" ? await setSignInBan(v.target, true) : true;
  if (t.already) {
    return done(prev, banned, banned ? "That is already in place. Nothing new was sent." : "Already in place in the database, but blocking sign-in failed. Try again.");
  }
  const mail = t.actionId
    ? await notifyModeration({
        actionId: t.actionId,
        userId: t.userId,
        partnerId: t.partnerId,
        notice: v.feature === "account" ? { template: "account_suspended", reason: v.reasonCode } : { template: "feature_stopped", feature: v.feature, reason: v.reasonCode },
      })
    : "no_address";
  revalidatePath(PATH);
  const what = v.feature === "account" ? "Account suspended and its sessions ended." : "Feature stopped.";
  const ban = banned ? "" : " Blocking sign-in in Supabase failed: press the button again to retry.";
  return done(prev, banned, `${what} Logged.${mailLine(mail)}${ban}`);
}

export async function liftRestriction(prev: ActionState, fd: FormData): Promise<ActionState> {
  const staff = await getStaffSession(PATH);
  if (!moderationAbilities(staff.roles).moderate) return done(prev, false, moderationErrorMessage("AKM01"));
  const input = parseLift((k) => fd.get(k));
  if (!input.ok) return done(prev, false, input.message);
  const supabase = await createUserClient();
  const { data, error } = await supabase.rpc("staff_lift_restriction", { p_restriction: input.value.restrictionId, p_note: input.value.note });
  if (error) {
    console.error("moderation_lift_failed", error.code ?? "");
    return done(prev, false, moderationErrorMessage(error.code));
  }
  const t = notifyTargets(data);
  const feature = (data as { feature?: Feature } | null)?.feature ?? "gift_message";
  const unbanned = feature === "account" && t.userId ? await setSignInBan(t.userId, false) : true;
  const mail = t.actionId ? await notifyModeration({ actionId: t.actionId, userId: t.userId, partnerId: t.partnerId, notice: { template: "restored", feature } }) : "no_address";
  revalidatePath(PATH);
  const ban = unbanned ? "" : " Unblocking sign-in in Supabase failed: unban the user in the Supabase dashboard (Authentication, Users).";
  return done(prev, unbanned, `Restored and logged.${mailLine(mail)}${ban}`);
}
