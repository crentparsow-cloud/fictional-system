import { describe, expect, it } from "vitest";
import { orgTermsUpdateError, orgTermsUpdateNotice, orgTermsUpdateView, parseOrgTermsStatus, type OrgTermsStatus } from "./org-terms";

/** 0091: an owner accepts a new version of the organisation terms from the console. */
const base: OrgTermsStatus = { termsVersion: "org-1.0", dpaVersion: "org-dpa-1.0", context: "checkout", acceptedAt: "2026-12-26T10:00:00Z", currentTerms: "org-1.1", currentDpa: "org-dpa-1.0", isCurrent: false };

describe("organisation terms update", () => {
  it("offers the form to owners only, and only when a newer pair is in force", () => {
    expect(orgTermsUpdateView("owner", base)).toBe("accept");
    expect(orgTermsUpdateView("finance", base)).toBe("ask_owner");
    expect(orgTermsUpdateView("owner", { ...base, isCurrent: true })).toBe("current");
    expect(orgTermsUpdateView("owner", { ...base, currentTerms: null })).toBe("none");
    expect(orgTermsUpdateView("owner", null)).toBe("none");
  });

  it("reads the console context and maps errors", () => {
    expect(parseOrgTermsStatus([{ context: "console", is_current: true }])?.context).toBe("console");
    expect(orgTermsUpdateError("AKT01")).toBe("denied");
    expect(orgTermsUpdateError("AKT02")).toBe("changed");
    expect(orgTermsUpdateError("XX000")).toBe("failed");
    expect(orgTermsUpdateNotice("accepted")?.tone).toBe("ok");
    expect(orgTermsUpdateNotice("<script>")).toBeNull();
  });
});
