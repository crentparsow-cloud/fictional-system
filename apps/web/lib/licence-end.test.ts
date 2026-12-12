import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { endedLicences, licenceAdminNotice, parseEndDate, parseEndParty } from "@/lib/licence-end";
import { OPS_KINDS, OPS_KIND_LABELS, OPS_THRESHOLDS } from "@/lib/admin/ops";
import { LICENCE_STATUS_LABELS } from "@/lib/studio";

const web = join(__dirname, "..");
const read = (p: string) => readFileSync(join(web, p), "utf8");

describe("licence end (0089)", () => {
  it("keeps only licence references from the sweep", () => {
    expect(endedLicences([{ licence_ref: "LIC-89AAA", workbooks_off: 2 }, { licence_ref: "nope", workbooks_off: 1 }, { licence_ref: "LIC-89AAB", workbooks_off: "x" }])).toEqual([
      { ref: "LIC-89AAA", workbooksOff: 2 },
      { ref: "LIC-89AAB", workbooksOff: 0 },
    ]);
    expect(endedLicences(null)).toEqual([]);
    expect(endedLicences({ licence_ref: "LIC-89AAA" })).toEqual([]);
  });

  it("parses the party and the end date as the end of that day in London", () => {
    expect(parseEndParty("author")).toBe("author");
    expect(parseEndParty("akana")).toBe("akana");
    expect(parseEndParty("term")).toBeNull();
    const now = new Date("2027-01-10T09:00:00Z");
    expect(parseEndDate("", now)).toBeNull();
    expect(parseEndDate("2027-01-05", now)).toBeNull();
    expect(parseEndDate("2027-02-01", now)).toBe("2027-02-01T23:59:00.000Z");
    expect(parseEndDate("2027-07-01", now)).toBe("2027-07-01T22:59:00.000Z");
    expect(parseEndDate("2027-02-30", now)).toBe("invalid");
    expect(parseEndDate("1 Feb", now)).toBe("invalid");
  });

  it("the ops kind and the Studio label exist, and notices read back", () => {
    expect(OPS_KINDS).toContain("licence_ended");
    expect(OPS_KIND_LABELS.licence_ended).toBeTruthy();
    expect(OPS_THRESHOLDS.licence_ended).toMatch(/at once/);
    expect(LICENCE_STATUS_LABELS.ended).toMatch(/keep access/);
    expect(licenceAdminNotice("text-approved")?.tone).toBe("ok");
    expect(licenceAdminNotice("nope")).toBeNull();
  });

  it("the admin page approves through licence_text_approve after a hash check, for owners only", () => {
    const actions = read("app/admin/(gated)/authors/actions.ts");
    const at = actions.indexOf("export async function approveLicenceText");
    const owner = actions.indexOf('staff.roles.includes("owner")', at);
    const hash = actions.indexOf("row.content_sha256 !== file.sha256", at);
    const rpc = actions.indexOf('supabase.rpc("licence_text_approve"', at);
    expect(at).toBeGreaterThan(-1);
    expect(owner).toBeGreaterThan(at);
    expect(hash).toBeGreaterThan(owner);
    expect(rpc).toBeGreaterThan(hash);
    expect(actions).toContain("p_reason: reason");
    const page = read("app/admin/(gated)/authors/page.tsx");
    expect(page).toContain("action={approveLicenceText}");
    expect(page).toContain("action={recordLicenceEnd}");
    expect(page).toContain("Hash {matches(t)");
  });
});
