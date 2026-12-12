/**
 * Author licence end (migration 0089). Pure helpers for the nightly sweep
 * (app/api/ops/sweep) and the staff forms on /admin/authors.
 */

const LICENCE_REF = /^LIC-[0-9A-HJKMNP-TV-Z]{5}$/;

/** The licences public.licence_end_sweep ended, by reference. Anything that is not a licence reference is dropped. */
export function endedLicences(data: unknown): { ref: string; workbooksOff: number }[] {
  if (!Array.isArray(data)) return [];
  const out: { ref: string; workbooksOff: number }[] = [];
  for (const row of data as { licence_ref?: unknown; workbooks_off?: unknown }[]) {
    if (typeof row?.licence_ref !== "string" || !LICENCE_REF.test(row.licence_ref)) continue;
    const n = Number(row.workbooks_off);
    out.push({ ref: row.licence_ref, workbooksOff: Number.isInteger(n) && n >= 0 ? n : 0 });
  }
  return out;
}

/** Who ended the licence, as public.licence_end_record takes it (author licence section 10). */
export const LICENCE_END_PARTIES = { author: "The author or publisher", akana: "Akana" } as const;
export type LicenceEndParty = keyof typeof LICENCE_END_PARTIES;

export function parseEndParty(v: unknown): LicenceEndParty | null {
  return v === "author" || v === "akana" ? v : null;
}

/**
 * The end date from a date input (YYYY-MM-DD), as the end of that day in
 * London, or null for "now". A malformed date is "invalid".
 */
export function parseEndDate(v: unknown, now: Date = new Date()): string | null | "invalid" {
  const s = String(v ?? "").trim();
  if (!s) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return "invalid";
  // 23:59 London time on that day: BST runs from late March to late October.
  const noonUtc = new Date(`${s}T12:00:00Z`);
  if (Number.isNaN(noonUtc.getTime()) || noonUtc.toISOString().slice(0, 10) !== s) return "invalid";
  const offset = londonOffsetHours(noonUtc);
  const end = new Date(Date.UTC(noonUtc.getUTCFullYear(), noonUtc.getUTCMonth(), noonUtc.getUTCDate(), 23 - offset, 59, 0));
  return end.getTime() <= now.getTime() ? null : end.toISOString();
}

/** 1 in British Summer Time, 0 otherwise, for the given instant. */
function londonOffsetHours(at: Date): number {
  const hour = Number(new Intl.DateTimeFormat("en-GB", { hour: "2-digit", hour12: false, timeZone: "Europe/London" }).format(at));
  return (hour - at.getUTCHours() + 24) % 24;
}

/** Notices for the staff licence forms. */
export const LICENCE_ADMIN_NOTICES = {
  "text-approved": { tone: "ok", text: "Licence text approved. Authors can now sign it for real books." },
  "text-mismatch": { tone: "error", text: "The file on this deploy does not match the hash recorded for that version. Nothing was approved." },
  "end-scheduled": { tone: "ok", text: "End date recorded. The nightly sweep takes the workbooks off sale on that date." },
  "end-now": { tone: "ok", text: "Licence ended. Its workbooks are off sale and out of the membership. Buyers keep access." },
} as const;
export type LicenceAdminNotice = keyof typeof LICENCE_ADMIN_NOTICES;

export function licenceAdminNotice(code: string | string[] | undefined): { tone: "ok" | "error"; text: string } | null {
  const c = Array.isArray(code) ? code[0] : code;
  return c && Object.prototype.hasOwnProperty.call(LICENCE_ADMIN_NOTICES, c) ? LICENCE_ADMIN_NOTICES[c as LicenceAdminNotice] : null;
}
