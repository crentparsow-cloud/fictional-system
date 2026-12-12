/**
 * The organisation terms and the organisation data processing agreement
 * (docs/legal/organisation-terms.md and organisation-dpa.md), as the
 * sign-up forms show them and the server checks them (migration 0089).
 *
 * The versions here are the ones the files describe. The database decides
 * which versions are in force (public.org_terms_current); the page passes
 * those to the form, and the server refuses a tick for any other pair, so
 * nobody accepts wording they were not shown. Pure, so it can be tested.
 */

/** Keep in step with the terms_versions rows in migration 0089. */
export const ORG_TERMS_VERSION = "org-1.0";
export const ORG_DPA_VERSION = "org-dpa-1.0";
/** When version 1.0 comes into force (0089: 15 days after it was published on 11 December 2026). */
export const ORG_TERMS_EFFECTIVE = "2026-12-26";

export const ORG_TERMS_PATH = "/legal/organisation-terms";
export const ORG_DPA_PATH = "/legal/organisation-dpa";

/** The form fields: the tick box and the two versions the page showed. */
export const ORG_TERMS_FIELD = "org_terms";
export const ORG_TERMS_VERSION_FIELD = "org_terms_version";
export const ORG_DPA_VERSION_FIELD = "org_dpa_version";

export interface OrgTermsPair {
  terms: string;
  dpa: string;
}

/** The message beside the box when it is not ticked. */
export const ORG_TERMS_UNTICKED = "Tick the box to agree to the organisation terms and the data processing agreement. We cannot take an order without it.";
/** The message when the versions shown are no longer the ones in force. */
export const ORG_TERMS_CHANGED = "The organisation terms changed while this page was open. Read them again, then tick the box.";
/** The line when no version is in force yet, so self-serve sign-up stays closed. */
export const ORG_TERMS_NOT_IN_FORCE = "Our organisation terms are not in force yet, so sign-up is not open.";

type Get = (k: string) => unknown;
const text = (get: Get, k: string) => String(get(k) ?? "").trim();

/** The pair in force, from the rows public.org_terms_current returns. Null when either is missing. */
export function parseOrgTermsCurrent(data: unknown): OrgTermsPair | null {
  const row = (Array.isArray(data) ? data[0] : data) as { terms_version?: unknown; dpa_version?: unknown } | null | undefined;
  const terms = typeof row?.terms_version === "string" ? row.terms_version : null;
  const dpa = typeof row?.dpa_version === "string" ? row.dpa_version : null;
  return terms && dpa ? { terms, dpa } : null;
}

/** The field message for the tick box, or null when it is ticked. */
export function orgTermsProblem(get: Get): string | null {
  return get(ORG_TERMS_FIELD) === "yes" ? null : ORG_TERMS_UNTICKED;
}

/**
 * Whether the server may record the acceptance: the box is ticked and the
 * versions the page showed are the pair in force now.
 */
export function orgTermsDecision(get: Get, current: OrgTermsPair | null): { ok: true; pair: OrgTermsPair } | { ok: false; error: string } {
  if (get(ORG_TERMS_FIELD) !== "yes") return { ok: false, error: ORG_TERMS_UNTICKED };
  if (!current) return { ok: false, error: ORG_TERMS_NOT_IN_FORCE };
  if (text(get, ORG_TERMS_VERSION_FIELD) !== current.terms || text(get, ORG_DPA_VERSION_FIELD) !== current.dpa) return { ok: false, error: ORG_TERMS_CHANGED };
  return { ok: true, pair: current };
}

/** Stripe metadata for the acceptance, read back by the webhook to attach the organisation. */
export function orgTermsMetadata(a: { id: number; pair: OrgTermsPair }): Record<string, string> {
  return { org_terms_id: String(a.id), org_terms_version: a.pair.terms, org_dpa_version: a.pair.dpa };
}

/** The acceptance id from Stripe metadata, or null. */
export function orgTermsIdFrom(meta: Record<string, string | undefined> | null | undefined): number | null {
  const raw = meta?.org_terms_id;
  if (!raw || !/^[1-9][0-9]{0,15}$/.test(raw)) return null;
  const n = Number(raw);
  return Number.isSafeInteger(n) ? n : null;
}

/** How staff see an organisation's standing, from public.org_terms_status. */
export interface OrgTermsStatus {
  termsVersion: string | null;
  dpaVersion: string | null;
  context: "checkout" | "written" | "console" | null;
  acceptedAt: string | null;
  currentTerms: string | null;
  currentDpa: string | null;
  isCurrent: boolean;
}

export function parseOrgTermsStatus(data: unknown): OrgTermsStatus | null {
  const r = (Array.isArray(data) ? data[0] : data) as Record<string, unknown> | null | undefined;
  if (!r || typeof r !== "object") return null;
  const s = (v: unknown) => (typeof v === "string" ? v : null);
  const context = r.context === "checkout" || r.context === "written" || r.context === "console" ? r.context : null;
  return {
    termsVersion: s(r.terms_version),
    dpaVersion: s(r.dpa_version),
    context,
    acceptedAt: s(r.accepted_at),
    currentTerms: s(r.current_terms),
    currentDpa: s(r.current_dpa),
    isCurrent: r.is_current === true,
  };
}

/** The note staff give for terms agreed in writing: plain text, 1 to 500 characters. */
export function parseWrittenNote(v: unknown): string | null {
  const s = String(v ?? "")
    .replace(/[\u0000-\u001f\u007f<>]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 500);
  return s.length > 0 ? s : null;
}

/** Maps a 0089 error code to a short reason for logs and notices. */
export function orgTermsErrorReason(code: string | undefined): "denied" | "not_in_force" | "invalid" | "rate_limited" | "failed" {
  switch (code) {
    case "AKT01":
    case "42501":
      return "denied";
    case "AKT02":
      return "not_in_force";
    case "AKT03":
    case "23514":
      return "invalid";
    case "AKT29":
      return "rate_limited";
    default:
      return "failed";
  }
}

/** How an acceptance was made, for staff and the console. */
export const ORG_TERMS_CONTEXT_LABELS: Record<"checkout" | "written" | "console", string> = {
  checkout: "ticked at checkout",
  written: "agreed in writing, recorded by Akana staff",
  console: "accepted by an owner in the organisation console",
};

/** Notices for the console terms page (/org/terms, 0091). */
export const ORG_TERMS_UPDATE_NOTICES = {
  accepted: { tone: "ok", text: "Thank you. Your acceptance is recorded against the organisation, with your name and the time." },
  unticked: { tone: "error", text: ORG_TERMS_UNTICKED },
  changed: { tone: "error", text: ORG_TERMS_CHANGED },
  denied: { tone: "error", text: "Only an owner of the organisation can accept its terms." },
  failed: { tone: "error", text: "That did not save. Nothing was recorded. Please try again." },
} as const;
export type OrgTermsUpdateNotice = keyof typeof ORG_TERMS_UPDATE_NOTICES;

export function orgTermsUpdateNotice(code: string | string[] | undefined): { tone: "ok" | "error"; text: string } | null {
  const c = Array.isArray(code) ? code[0] : code;
  return c && Object.prototype.hasOwnProperty.call(ORG_TERMS_UPDATE_NOTICES, c) ? ORG_TERMS_UPDATE_NOTICES[c as OrgTermsUpdateNotice] : null;
}

/**
 * What the console terms page offers. "accept" only to an owner when a pair
 * is in force and the organisation has not accepted it; "ask_owner" to other
 * roles in that case; "current" when nothing is needed; "none" when no pair
 * is in force.
 */
export function orgTermsUpdateView(role: string, status: OrgTermsStatus | null): "accept" | "ask_owner" | "current" | "none" {
  if (!status || !status.currentTerms || !status.currentDpa) return "none";
  if (status.isCurrent) return "current";
  return role === "owner" ? "accept" : "ask_owner";
}

/** The notice for a 0091 accept_org_terms_update error code. */
export function orgTermsUpdateError(code: string | undefined): OrgTermsUpdateNotice {
  const r = orgTermsErrorReason(code);
  return r === "denied" ? "denied" : r === "not_in_force" ? "changed" : "failed";
}
