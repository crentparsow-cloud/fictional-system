import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { isChurchBand, organisationsPricing, parsePlanPrices } from "@/lib/org-plans";

const web = join(__dirname, "..");
const read = (p: string) => readFileSync(join(web, p), "utf8");

function sources(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(join(web, dir))) {
    const rel = join(dir, name);
    const st = statSync(join(web, rel));
    if (st.isDirectory()) {
      if (name !== "node_modules" && name !== ".next") sources(rel, out);
    } else if (/\.(ts|tsx)$/.test(name) && !/\.test\.ts$/.test(name)) out.push(rel);
  }
  return out;
}

/** Second Syracuse review, PR-12: three seeded flags that nothing read. */
describe("dead flags are gone (PR-12)", () => {
  it("no app code reads membership, white_label or live_payments as a flag", () => {
    for (const f of [...sources("app"), ...sources("lib"), ...sources("components")]) {
      const s = read(f);
      expect(s, f).not.toMatch(/live_payments/);
      expect(s, f).not.toMatch(/(flagEnabled|readFlagRow|flag_on|flag_for_user)\(\s*(\w+,\s*)?["'](membership|white_label|live_payments)["']/);
    }
  });
});

/** PR-16 and the chair's decision: church plans withdrawn from sale and from the pages. */
describe("church plans are withdrawn (PR-16)", () => {
  const row = (plan_id: string, kind: string) => ({
    plan_id, label: "x label", kind, currency: "GBP", amount_minor: 12000, tax_behavior: "exclusive", min_seats: kind === "band_year" ? null : 5,
    max_seats: kind === "band_year" ? null : 50, attendance_min: kind === "band_year" ? 0 : null, attendance_max: kind === "band_year" ? 49 : null, sort: 1, active: true, note: null,
  });

  it("the org plan code refuses church bands even if the table offered one", () => {
    const prices = parsePlanPrices([row("church_band_1", "band_year"), row("small_org_year", "seat_year")]);
    expect(prices.map((p) => p.id)).toEqual(["small_org_year"]);
    expect(isChurchBand("church_band_3")).toBe(true);
    expect(Object.keys(organisationsPricing(prices) ?? {})).not.toContain("churches");
  });

  it("no church plan card, church form or church sales copy on the pages", () => {
    const orgs = read("app/organisations/page.tsx");
    expect(orgs).not.toMatch(/Sunday attendance|pricing\.churches/);
    expect(orgs).toContain("Churches are welcome as organisations");
    const start = read("app/org/start/page.tsx");
    expect(start).not.toMatch(/church|Church/);
    expect(read("app/org/start/actions.ts")).not.toMatch(/startChurch/);
  });

  it("the tell-your-minister page redirects to /organisations", () => {
    const page = read("app/tell-your-minister/page.tsx");
    expect(page).toContain('permanentRedirect("/organisations")');
    expect(page).not.toContain("ministerEmail");
  });
});

/** Chair's decision: Akana for groups, behind group_self_serve, seeded off. */
describe("Akana for groups", () => {
  const page = read("app/for-groups/page.tsx");

  it("asks the database whether the sale is open and sells nothing while it is not", () => {
    expect(page).toContain('rpc("group_self_serve_open")');
    expect(page).toMatch(/!selling \? \([\s\S]*Coming soon\.[\s\S]*\) : !session/);
    // No lead form exists for groups, so the page offers none.
    expect(page).not.toMatch(/Tell me when it opens/);
  });

  it("sells the existing group licence through the organisation path, gated by group_self_serve", () => {
    expect(page).toContain("groupLicenceCard(prices)");
    expect(read("lib/org-plans-server.ts")).toContain('groups ? "group_self_serve_open" : "org_self_serve_open"');
  });

  it("is linked from /organisations and /book-clubs", () => {
    expect(read("app/organisations/page.tsx")).toContain('href="/for-groups"');
    expect(read("app/book-clubs/page.tsx")).toContain('href="/for-groups"');
  });
});
