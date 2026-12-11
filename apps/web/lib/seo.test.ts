import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { HOME_TITLE, homeJsonLd, jsonLdText, publicMeta } from "./seo";

const web = join(__dirname, "..");
const read = (p: string) => readFileSync(join(web, p), "utf8");

/** Second Syracuse review PR-10, PR-11, and first review L11 (no Open Graph tags). */
describe("public page metadata (PR-10, PR-11, L11)", () => {
  it("publicMeta gives a description, a canonical and Open Graph title, type and url", () => {
    const m = publicMeta({ title: "Pricing", description: "d", path: "/pricing" });
    expect(m.description).toBe("d");
    expect(m.alternates?.canonical).toBe("/pricing");
    expect(m.openGraph).toMatchObject({ title: expect.stringContaining("Pricing"), url: "/pricing", type: "website" });
  });

  it("there is a default share image", () => {
    expect(existsSync(join(web, "app", "opengraph-image.tsx"))).toBe(true);
    expect(read("app/opengraph-image.tsx")).toMatch(/size = \{ width: 1200, height: 630 \}/);
  });

  it("the pages the review named carry a description and canonical through publicMeta", () => {
    for (const f of ["app/publish/page.tsx", "app/contact/page.tsx", "app/legal/[doc]/page.tsx", "app/(auth)/sign-in/page.tsx", "app/help-now/page.tsx", "app/page.tsx", "app/pricing/page.tsx", "app/organisations/page.tsx"]) {
      expect(read(f), f).toContain("publicMeta(");
    }
    expect(read("app/not-found.tsx")).toMatch(/export const metadata[\s\S]*description:/);
  });

  it("home has a real title and Organization and WebSite JSON-LD", () => {
    expect(HOME_TITLE).not.toBe("Akana");
    expect(HOME_TITLE.length).toBeGreaterThan(15);
    const types = homeJsonLd().map((d) => d["@type"]);
    expect(types).toEqual(["Organization", "WebSite"]);
    expect(read("app/page.tsx")).toContain('type="application/ld+json"');
    expect(jsonLdText({ a: "</script>" })).not.toContain("</script>");
  });

  it("other public pages carry Open Graph tags", () => {
    for (const f of ["app/gift/page.tsx", "app/book-clubs/page.tsx", "app/white-label/page.tsx", "app/help/page.tsx", "app/explore/page.tsx", "app/accessibility/page.tsx", "app/for-groups/page.tsx"]) {
      expect(read(f), f).toMatch(/openGraph:|publicMeta\(/);
    }
  });
});
