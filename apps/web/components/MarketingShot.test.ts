import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { MarketingShot } from "@/components/MarketingShot";

/** PR-17: marketing screenshots go through next/image with sizes, not a plain full-size img. */
describe("MarketingShot", () => {
  it("serves a sized srcset for a phone shot", () => {
    const html = renderToStaticMarkup(createElement(MarketingShot, { name: "today-phone", alt: "Today on a phone" }));
    expect(html).toContain('sizes="15rem"');
    expect(html).toMatch(/srcSet="[^"]*\/_next\/image\?url=%2Fscreens%2Ftoday-phone\.webp&amp;w=\d+/);
    expect(html).toContain('loading="lazy"');
  });

  it("serves a sized srcset for a desktop shot and loads a priority shot eagerly", () => {
    const html = renderToStaticMarkup(createElement(MarketingShot, { name: "trust-desktop", alt: "Trust", priority: true }));
    expect(html).toContain('sizes="(max-width: 48rem) 100vw, 40rem"');
    expect(html).toContain("/_next/image?url=%2Fscreens%2Ftrust-desktop.webp");
    expect(html).not.toContain('loading="lazy"');
  });
});
