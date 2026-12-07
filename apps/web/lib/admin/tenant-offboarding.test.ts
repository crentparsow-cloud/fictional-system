import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { exportFileName, offboardingChoices, offboardingNotice, parseOffboardingForm } from "@/lib/admin/tenant-offboarding";

/**
 * AC-08 (second review): tenant offboarding. The database rules are tested
 * in supabase/tests/0080_privacy_truth.sql. This checks the form, the error
 * mapping, and that the runbook and the migration name the same functions.
 */
const ROOT = path.join(process.cwd(), "..", "..");
const ID = "e0800000-0000-0000-0000-00000000b001";
const form = (v: Record<string, string>) => (k: string) => v[k] ?? null;

describe("tenant offboarding", () => {
  it("offers suspend on a live site, then reinstate or remove, then nothing", () => {
    expect(offboardingChoices("active")).toEqual(["suspend"]);
    expect(offboardingChoices("suspended")).toEqual(["reinstate", "remove"]);
    expect(offboardingChoices("closed")).toEqual([]);
  });

  it("needs a real tenant id, a known step and a reason", () => {
    expect(parseOffboardingForm(form({ tenant_id: "x", step: "suspend", reason: "The publisher left" }))).toEqual({ ok: false, notice: "invalid" });
    expect(parseOffboardingForm(form({ tenant_id: ID, step: "delete", reason: "The publisher left" }))).toEqual({ ok: false, notice: "invalid" });
    expect(parseOffboardingForm(form({ tenant_id: ID, step: "suspend", reason: "short" }))).toEqual({ ok: false, notice: "reason" });
    expect(parseOffboardingForm(form({ tenant_id: ID, step: "remove", reason: "The publisher left", slug: " po-tenant " }))).toEqual({
      ok: true,
      tenantId: ID,
      step: "remove",
      reason: "The publisher left",
      slug: "po-tenant",
    });
  });

  it("explains the database's refusals in plain codes", () => {
    expect(offboardingNotice("remove", "55000")).toBe("tenant_remove_order");
    expect(offboardingNotice("remove", "23514")).toBe("tenant_remove_slug");
    expect(offboardingNotice("suspend", "42501")).toBe("denied");
    expect(offboardingNotice("suspend", "XX000")).toBe("failed");
  });

  it("names the export file by slug and date only", () => {
    expect(exportFileName("po-tenant", new Date("2026-12-07T10:00:00Z"))).toBe("akana-tenant-po-tenant-2026-12-07.json");
    expect(exportFileName("../../etc", new Date("2026-12-07T10:00:00Z"))).toBe("akana-tenant-etc-2026-12-07.json");
  });

  it("has a runbook that names every function the migration defines, and its test", () => {
    const doc = readFileSync(path.join(ROOT, "docs/TENANT_OFFBOARDING.md"), "utf8");
    const sql = readFileSync(path.join(ROOT, "supabase/migrations/0080_privacy_truth.sql"), "utf8");
    for (const fn of ["staff_tenant_suspend", "staff_tenant_reinstate", "staff_tenant_export", "staff_tenant_remove"]) {
      expect(sql, fn).toContain(`function public.${fn}(`);
      expect(doc, fn).toContain(`public.${fn}(`);
    }
    expect(doc).toContain("supabase/tests/0080_privacy_truth.sql");
  });
});
