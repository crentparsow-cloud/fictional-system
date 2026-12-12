/**
 * Online safety moderation (migration 0091, docs/compliance/moderation-procedure.md).
 * Pure helpers for /admin/moderation: who may do what, form parsing, the
 * labels staff see, and reading what public.staff_moderation_find returns.
 *
 * The database decides. These mirror it so the page shows the right forms:
 *   find, remove a message, stop a feature, lift a stopped feature:
 *       owner, editor, support (app.moderation_staff)
 *   suspend or restore an account: owner, editor (app.moderation_suspender)
 */
import { knownRoles } from "@/lib/staff-access";

export const MODERATION_ROLES = ["owner", "editor", "support"] as const;
export const SUSPEND_ROLES = ["owner", "editor"] as const;

export function moderationAbilities(rawRoles: readonly unknown[] | null | undefined): { moderate: boolean; suspend: boolean } {
  const roles = knownRoles(rawRoles) as string[];
  return {
    moderate: roles.some((r) => (MODERATION_ROLES as readonly string[]).includes(r)),
    suspend: roles.some((r) => (SUSPEND_ROLES as readonly string[]).includes(r)),
  };
}

/** The reason the person is told, from reader terms sections 12 and 13. Same keys as the email. */
export const REASON_CODES = ["unlawful", "sexual_hateful", "private_info", "spam", "acceptable_use"] as const;
export type ReasonCode = (typeof REASON_CODES)[number];
export const REASON_LABELS: Record<ReasonCode, string> = {
  unlawful: "Unlawful, threatening, abusive or harassing",
  sexual_hateful: "Sexual or hateful, or encourages self-harm or violence",
  private_info: "Shares someone else's private information",
  spam: "Spam or selling",
  acceptable_use: "Other misuse under the acceptable use rules (section 12)",
};

export const REMOVE_KINDS = ["gift_message", "partner_note", "partner_reply", "certificate_link"] as const;
export type RemoveKind = (typeof REMOVE_KINDS)[number];
export const REMOVE_LABELS: Record<RemoveKind, string> = {
  gift_message: "Gift message",
  partner_note: "Check-in note",
  partner_reply: "Partner reply",
  certificate_link: "Certificate link",
};

export const FEATURES = ["gift_message", "partner_note", "partner_reply", "account"] as const;
export type Feature = (typeof FEATURES)[number];
export const FEATURE_LABELS: Record<Feature, string> = {
  gift_message: "Gift messages stopped",
  partner_note: "Check-in notes stopped",
  partner_reply: "Replies from this partner stopped",
  account: "Account suspended",
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const REF = /^(gift|reply|certificate):[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

type Get = (k: string) => unknown;
const s = (v: unknown) => (typeof v === "string" ? v : "");

/** A staff note or reason: 5 to 500 characters, no control characters or angle brackets. */
export function cleanNote(v: unknown): string | null {
  const t = s(v).replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim();
  return t.length >= 5 && t.length <= 500 && !/[<>]/.test(t) ? t : null;
}

function isOneOf<T extends string>(list: readonly T[], v: unknown): v is T {
  return typeof v === "string" && (list as readonly string[]).includes(v);
}

/** An email address, or a reference from a report (gift:, reply:, certificate: and the id). */
export function parseFindQuery(v: unknown): string | null {
  const q = s(v).trim().toLowerCase();
  if (REF.test(q)) return q;
  if (q.length <= 254 && EMAIL.test(q)) return q;
  return null;
}

export type Parsed<T> = { ok: true; value: T } | { ok: false; message: string };

export function parseFind(get: Get): Parsed<{ query: string; reason: string }> {
  const query = parseFindQuery(get("query"));
  if (!query) return { ok: false, message: "Enter the account's email address, or a reference from the report such as gift:… or reply:…." };
  const reason = cleanNote(get("reason"));
  if (!reason) return { ok: false, message: "Give a reason of 5 to 500 characters, such as the support message or ticket." };
  return { ok: true, value: { query, reason } };
}

function common(get: Get): Parsed<{ reasonCode: ReasonCode; note: string; support: string | null }> {
  const reasonCode = get("reason_code");
  if (!isOneOf(REASON_CODES, reasonCode)) return { ok: false, message: "Choose the reason the person will be told." };
  const note = cleanNote(get("note"));
  if (!note) return { ok: false, message: "Write a staff note of 5 to 500 characters. It is kept in the log and never sent." };
  const support = s(get("support")).trim();
  if (support && !UUID.test(support)) return { ok: false, message: "The support message id is not valid. Leave it blank or paste it from the inbox." };
  return { ok: true, value: { reasonCode, note, support: support ? support.toLowerCase() : null } };
}

export function parseRemove(get: Get): Parsed<{ kind: RemoveKind; id: string; reasonCode: ReasonCode; note: string; support: string | null }> {
  const kind = get("kind");
  const id = s(get("id"));
  if (!isOneOf(REMOVE_KINDS, kind) || !UUID.test(id)) return { ok: false, message: "Look the account up again and choose the message." };
  const c = common(get);
  if (!c.ok) return c;
  if (get("confirm") !== "yes") return { ok: false, message: "Tick the box to confirm. The sender will be emailed." };
  return { ok: true, value: { kind, id: id.toLowerCase(), ...c.value } };
}

export function parseRestrict(get: Get): Parsed<{ feature: Feature; target: string; reasonCode: ReasonCode; note: string; support: string | null }> {
  const feature = get("feature");
  const target = s(get("target"));
  if (!isOneOf(FEATURES, feature) || !UUID.test(target)) return { ok: false, message: "Look the account up again and choose what to stop." };
  const c = common(get);
  if (!c.ok) return c;
  if (get("confirm") !== "yes") return { ok: false, message: "Tick the box to confirm. The person will be emailed." };
  return { ok: true, value: { feature, target: target.toLowerCase(), ...c.value } };
}

export function parseLift(get: Get): Parsed<{ restrictionId: number; note: string }> {
  const raw = s(get("restriction"));
  const id = /^[1-9][0-9]{0,15}$/.test(raw) ? Number(raw) : NaN;
  if (!Number.isSafeInteger(id)) return { ok: false, message: "Look the account up again and choose what to restore." };
  const note = cleanNote(get("note"));
  if (!note) return { ok: false, message: "Write why it is being restored, 5 to 500 characters." };
  return { ok: true, value: { restrictionId: id, note } };
}

export function moderationErrorMessage(code: string | undefined): string {
  switch (code) {
    case "AKM01":
    case "42501":
      return "Your role cannot do that. Suspending or restoring an account is for owners and editors. Nothing changed.";
    case "AKM02":
      return "Check the form. Nothing changed.";
    case "AKM04":
      return "That is no longer there, or was already done. Look the account up again.";
    case "AKM05":
      return "That is a staff account. Change staff access through platform roles instead. Nothing changed.";
    default:
      return "That did not work. Nothing changed. Try again, and if it keeps failing, tell the platform owner.";
  }
}

// ---------------------------------------------------------------------------
// The find result
// ---------------------------------------------------------------------------
export interface FindResult {
  found: boolean;
  userId: string | null;
  email: string | null;
  isStaff: boolean;
  gifts: { id: string; createdAt: string; status: string; message: string }[];
  partner: { id: string; status: string; note: string | null; partnerName: string } | null;
  replies: { id: string; createdAt: string; body: string }[];
  certificates: { id: string; holderName: string | null }[];
  restrictions: { id: number; feature: Feature; reasonCode: string; startedAt: string }[];
  actions: { id: number; action: string; subject: string; reasonCode: string | null; at: string; notified: boolean }[];
}

type Json = Record<string, unknown>;
const str = (v: unknown): string | null => (typeof v === "string" && v ? v : null);
const arr = (v: unknown): Json[] => (Array.isArray(v) ? (v.filter((x) => x && typeof x === "object") as Json[]) : []);

export function readFindResult(data: unknown): FindResult {
  const d = (data && typeof data === "object" && !Array.isArray(data) ? data : {}) as Json;
  const p = d.partner && typeof d.partner === "object" ? (d.partner as Json) : null;
  return {
    found: d.found === true,
    userId: str(d.user_id),
    email: str(d.email),
    isStaff: d.is_staff === true,
    gifts: arr(d.gifts)
      .map((g) => ({ id: str(g.id) ?? "", createdAt: str(g.created_at) ?? "", status: str(g.status) ?? "", message: str(g.message) ?? "" }))
      .filter((g) => UUID.test(g.id) && g.message),
    partner: p && str(p.id) ? { id: str(p.id)!, status: str(p.status) ?? "", note: str(p.note), partnerName: str(p.partner_name) ?? "" } : null,
    replies: arr(d.replies)
      .map((r) => ({ id: str(r.id) ?? "", createdAt: str(r.created_at) ?? "", body: str(r.body) ?? "" }))
      .filter((r) => UUID.test(r.id)),
    certificates: arr(d.certificates)
      .map((c) => ({ id: str(c.id) ?? "", holderName: str(c.holder_name) }))
      .filter((c) => UUID.test(c.id)),
    restrictions: arr(d.restrictions)
      .map((r) => ({ id: Number(r.id), feature: r.feature as Feature, reasonCode: str(r.reason_code) ?? "", startedAt: str(r.started_at) ?? "" }))
      .filter((r) => Number.isSafeInteger(r.id) && isOneOf(FEATURES, r.feature)),
    actions: arr(d.actions).map((a) => ({
      id: Number(a.id),
      action: str(a.action) ?? "",
      subject: str(a.subject) ?? "",
      reasonCode: str(a.reason_code),
      at: str(a.at) ?? "",
      notified: a.notified === true,
    })),
  };
}

/** Which email template a result calls for, from the action and what it was about. */
export function noticeTemplate(
  action: "removed" | "restricted" | "lifted",
  subject: string,
): "message_removed" | "feature_stopped" | "account_suspended" | "restored" {
  if (action === "removed") return "message_removed";
  if (action === "lifted") return "restored";
  return subject === "account" ? "account_suspended" : "feature_stopped";
}

/** The ids 0091 returns for who to tell. */
export function notifyTargets(data: unknown): { actionId: number | null; userId: string | null; partnerId: string | null; already: boolean } {
  const d = (data && typeof data === "object" && !Array.isArray(data) ? data : {}) as Json;
  const id = Number(d.action_id);
  const u = str(d.notify_user);
  const p = str(d.notify_partner);
  return {
    actionId: Number.isSafeInteger(id) && id > 0 ? id : null,
    userId: u && UUID.test(u) ? u : null,
    partnerId: p && UUID.test(p) ? p : null,
    already: d.already === true,
  };
}
