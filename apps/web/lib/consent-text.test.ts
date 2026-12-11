import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { HEALTH_CONSENT_VERSION } from "@/lib/consent";
import { consentTextPlain, currentHealthConsentText, HEALTH_CONSENT_TEXTS } from "@/lib/consent-text";

/**
 * PR-05 (second review): the Akana and tenant health consent pages showed
 * different words under one version id. One text per version now, pinned by
 * hash, and both pages render it from the same component.
 */
const PINNED: Record<string, string> = {
  "health-2026-10": "2f4d7a47401e33e5691c946fcf55d46d33e0d8f0c34712dc1bc2f5074f7502f8",
};

describe("health consent text register", () => {
  it("records a text for the version the screens ask for", () => {
    expect(currentHealthConsentText()).toBe(HEALTH_CONSENT_TEXTS[HEALTH_CONSENT_VERSION]);
  });

  it("never changes the words of a version: a new wording needs a new version", () => {
    for (const [version, text] of Object.entries(HEALTH_CONSENT_TEXTS)) {
      expect(createHash("sha256").update(consentTextPlain(text)).digest("hex"), version).toBe(PINNED[version]);
    }
  });

  it("is shown by both consent pages through the one component", () => {
    for (const f of ["app/(reader)/consent/page.tsx", "app/site/consent/page.tsx"]) {
      const src = readFileSync(path.join(process.cwd(), f), "utf8");
      expect(src, f).toContain("<HealthConsentText");
      expect(src, f).toContain("healthConsentCheckboxLabel()");
      expect(src, f).not.toMatch(/special category data/);
    }
  });
});
