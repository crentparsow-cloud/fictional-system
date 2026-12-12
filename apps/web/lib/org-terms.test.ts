import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { LEGAL_DOCS, LEGAL_SLUGS } from "@/lib/legal-docs";
import { renderLegalDoc } from "@/lib/legal-render";
import {
  ORG_DPA_VERSION,
  ORG_TERMS_CHANGED,
  ORG_TERMS_EFFECTIVE,
  ORG_TERMS_NOT_IN_FORCE,
  ORG_TERMS_UNTICKED,
  ORG_TERMS_VERSION,
  orgTermsDecision,
  orgTermsErrorReason,
  orgTermsIdFrom,
  orgTermsMetadata,
  orgTermsProblem,
  parseOrgTermsCurrent,
  parseOrgTermsStatus,
  parseWrittenNote,
} from "@/lib/org-terms";

const root = join(__dirname, "..", "..", "..");
const migration = readFileSync(join(root, "supabase", "migrations", "0089_business_terms.sql"), "utf8");
const pair = { terms: "org-1.0", dpa: "org-dpa-1.0" };
const get = (o: Record<string, string>) => (k: string) => o[k];

describe("organisation terms versions (0089)", () => {
  it("the constants match the register rows in the migration, with 15 days' notice", () => {
    expect(migration).toContain(`('org_terms', '${ORG_TERMS_VERSION}',`);
    expect(migration).toContain(`('org_dpa', '${ORG_DPA_VERSION}',`);
    expect(migration.match(/false, '2026-12-11 00:00:00\+00', '2026-12-26 00:00:00\+00'\)/g)?.length).toBe(2);
    expect(ORG_TERMS_EFFECTIVE).toBe("2026-12-26");
  });

  it("both documents are published as legal pages, the first four slugs still work, and no token shows", () => {
    expect(LEGAL_SLUGS).toEqual(expect.arrayContaining(["terms", "privacy", "cookies", "refunds", "organisation-terms", "organisation-dpa"]));
    expect(LEGAL_DOCS["organisation-terms"].file).toBe("organisation-terms.md");
    expect(LEGAL_DOCS["organisation-dpa"].file).toBe("organisation-dpa.md");
    const dir = join(root, "docs", "legal");
    for (const slug of ["organisation-terms", "organisation-dpa"] as const) {
      const { banner, html } = renderLegalDoc(slug, { supportEmail: null, companyNumber: null }, dir);
      expect(banner).toBeNull();
      expect(html).not.toMatch(/\[(support email|company number)\]/);
      expect(html).toMatch(/Version 1\.0/);
    }
  });

  it("the documents say what the code does: a tick before payment and a record", () => {
    const terms = readFileSync(join(root, "docs", "legal", "organisation-terms.md"), "utf8");
    const dpa = readFileSync(join(root, "docs", "legal", "organisation-dpa.md"), "utf8");
    expect(terms).toContain("you tick a box to agree to these terms and the DPA");
    expect(terms).toContain("We keep a record of who agreed");
    expect(dpa).toContain("by ticking a box before it pays");
  });
});

describe("the tick and the versions", () => {
  it("parses the pair in force, or null when either is missing", () => {
    expect(parseOrgTermsCurrent([{ terms_version: "org-1.0", dpa_version: "org-dpa-1.0" }])).toEqual(pair);
    expect(parseOrgTermsCurrent([{ terms_version: "org-1.0", dpa_version: null }])).toBeNull();
    expect(parseOrgTermsCurrent(null)).toBeNull();
  });

  it("refuses without the tick, with no version in force, and for versions not in force", () => {
    expect(orgTermsProblem(get({}))).toBe(ORG_TERMS_UNTICKED);
    expect(orgTermsProblem(get({ org_terms: "yes" }))).toBeNull();
    expect(orgTermsDecision(get({ org_terms_version: "org-1.0", org_dpa_version: "org-dpa-1.0" }), pair)).toEqual({ ok: false, error: ORG_TERMS_UNTICKED });
    expect(orgTermsDecision(get({ org_terms: "yes", org_terms_version: "org-1.0", org_dpa_version: "org-dpa-1.0" }), null)).toEqual({ ok: false, error: ORG_TERMS_NOT_IN_FORCE });
    expect(orgTermsDecision(get({ org_terms: "yes", org_terms_version: "org-0.9", org_dpa_version: "org-dpa-1.0" }), pair)).toEqual({ ok: false, error: ORG_TERMS_CHANGED });
    expect(orgTermsDecision(get({ org_terms: "yes", org_terms_version: "org-1.0", org_dpa_version: "org-dpa-1.0" }), pair)).toEqual({ ok: true, pair });
  });

  it("round-trips the acceptance id through Stripe metadata and drops anything else", () => {
    const meta = orgTermsMetadata({ id: 42, pair });
    expect(meta).toEqual({ org_terms_id: "42", org_terms_version: "org-1.0", org_dpa_version: "org-dpa-1.0" });
    expect(orgTermsIdFrom(meta)).toBe(42);
    for (const bad of ["", "0", "-1", "1.5", "1; drop", "99999999999999999"]) expect(orgTermsIdFrom({ org_terms_id: bad })).toBeNull();
    expect(orgTermsIdFrom(undefined)).toBeNull();
  });

  it("reads the staff status and cleans the written note", () => {
    expect(parseOrgTermsStatus([{ terms_version: "org-1.0", dpa_version: "org-dpa-1.0", context: "written", accepted_at: "2027-01-03T10:00:00Z", current_terms: "org-1.0", current_dpa: "org-dpa-1.0", is_current: true }])).toMatchObject({ context: "written", isCurrent: true });
    expect(parseOrgTermsStatus([{ is_current: "yes", context: "other" }])).toMatchObject({ isCurrent: false, context: null });
    expect(parseWrittenNote("  Signed <b>quote</b>\n 3 Jan ")).toBe("Signed b quote /b 3 Jan");
    expect(parseWrittenNote("   ")).toBeNull();
    expect(parseWrittenNote("x".repeat(600))?.length).toBe(500);
    expect(orgTermsErrorReason("AKT02")).toBe("not_in_force");
    expect(orgTermsErrorReason("AKT01")).toBe("denied");
    expect(orgTermsErrorReason(undefined)).toBe("failed");
  });
});
