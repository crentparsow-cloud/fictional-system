import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { FAITH_CONSENT_VERSION, HEALTH_CONSENT_VERSION } from "@/lib/consent";
import { consentTextPlain, currentFaithConsentText, currentHealthConsentText, FAITH_CONSENT_TEXTS, HEALTH_CONSENT_TEXTS } from "@/lib/consent-text";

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

/**
 * Build round 3, L2: the faith consent text is pinned the same way. The
 * words are the ones the faith page showed under faith-2026-10.
 */
const FAITH_PINNED: Record<string, string> = {
  "faith-2026-10": "ca3a51f8fda11ca1750dc95bcd27a56ddbfca157832cd8eaafd78d9266ff4bd6",
};

describe("faith consent text register", () => {
  it("records a text for the version the page asks for", () => {
    expect(currentFaithConsentText()).toBe(FAITH_CONSENT_TEXTS[FAITH_CONSENT_VERSION]);
  });

  it("never changes the words of a version: a new wording needs a new version", () => {
    for (const [version, text] of Object.entries(FAITH_CONSENT_TEXTS)) {
      expect(createHash("sha256").update(consentTextPlain(text)).digest("hex"), version).toBe(FAITH_PINNED[version]);
    }
  });

  it("is shown by the faith page through the one component, with no words of its own", () => {
    const src = readFileSync(path.join(process.cwd(), "app/(reader)/consent/faith/page.tsx"), "utf8");
    expect(src).toContain("<FaithConsentText");
    expect(src).toContain("faithConsentCheckboxLabel()");
    expect(src).not.toMatch(/This is a faith workbook|Yes, store what I write/);
  });
});
