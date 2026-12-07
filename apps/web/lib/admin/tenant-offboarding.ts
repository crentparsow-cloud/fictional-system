/**
 * Tenant offboarding (second review, AC-08). The order, the form checks and
 * the error codes, shared by the admin actions and their test. The database
 * (migration 0080, public.staff_tenant_*) enforces every rule again: platform
 * owners only, suspend before export, export after suspending before remove,
 * and the slug typed back. docs/TENANT_OFFBOARDING.md is the runbook.
 */
export type OffboardingStep = "suspend" | "reinstate" | "remove";

export type OffboardingForm =
  | { ok: true; tenantId: string; step: OffboardingStep; reason: string; slug: string }
  | { ok: false; notice: "invalid" | "reason" };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export function parseOffboardingForm(get: (k: string) => FormDataEntryValue | null): OffboardingForm {
  const tenantId = get("tenant_id");
  const step = get("step");
  if (typeof tenantId !== "string" || !UUID.test(tenantId)) return { ok: false, notice: "invalid" };
  if (step !== "suspend" && step !== "reinstate" && step !== "remove") return { ok: false, notice: "invalid" };
  const reason = String(get("reason") ?? "").trim();
  if (reason.length < 10 || reason.length > 500) return { ok: false, notice: "reason" };
  return { ok: true, tenantId, step, reason, slug: String(get("slug") ?? "").trim() };
}

/** The notice code for a database error from one step. */
export function offboardingNotice(step: OffboardingStep, code: string | undefined): string {
  if (code === "42501") return "denied";
  if (step === "remove" && code === "55000") return "tenant_remove_order";
  if (step === "remove" && code === "23514") return "tenant_remove_slug";
  if (code === "23514") return "reason";
  return "failed";
}

export const OFFBOARDING_DONE: Record<OffboardingStep, string> = {
  suspend: "tenant_suspended",
  reinstate: "tenant_reinstated",
  remove: "tenant_removed",
};

/** What the page offers for a status. A closed site offers nothing. */
export function offboardingChoices(status: string): OffboardingStep[] {
  if (status === "active") return ["suspend"];
  if (status === "suspended") return ["reinstate", "remove"];
  return [];
}

/** The export file name: the slug and the date, nothing else. */
export function exportFileName(slug: string, at: Date): string {
  const safe = slug.replace(/[^a-z0-9-]/g, "").slice(0, 60) || "tenant";
  return `akana-tenant-${safe}-${at.toISOString().slice(0, 10)}.json`;
}
