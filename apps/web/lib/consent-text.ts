import { FAITH_CONSENT_VERSION, HEALTH_CONSENT_VERSION } from "@/lib/consent";

/**
 * The words a reader agrees to when they give health data consent, by
 * version (second review, PR-05). The Akana site and every tenant site show
 * exactly these words through components/consent/HealthConsentText.tsx, so a
 * version id always means one text. profiles.health_consent_version and
 * consent_history record the version; this file records the text it stands
 * for. lib/consent-text.test.ts pins a hash of each text: changing the words
 * without a new version fails the build, and a new version means every
 * reader is asked again (lib/consent.ts).
 *
 * health-2026-10 is the text the Akana site showed from October 2026. The
 * tenant page showed different words under the same id on staging only
 * (tenant sign-in, 0073, is not live in production). From this change it
 * shows these.
 *
 * {YOU} marks where the page links to the reader's You page.
 */
export interface ConsentText {
  paragraphs: readonly string[];
  checkbox: string;
}

export const HEALTH_CONSENT_TEXTS: Readonly<Record<string, ConsentText>> = {
  "health-2026-10": {
    paragraphs: [
      "Some workbooks are about wellbeing. What you write in them may reveal information about your mental or physical health. The law treats that as special category data, so we ask for your explicit consent before we store it.",
      "Your answers are encrypted when stored. Only Akana's secure server can unlock them, and only to show them to you.",
      "No author, publisher, white-label partner or member of Akana staff can read what you write.",
      "You can withdraw your consent at any time in {YOU}. If you do, you can no longer add to wellbeing workbooks, and you can choose to delete what you have written.",
    ],
    checkbox: "Yes, store what I write in wellbeing workbooks.",
  },
};

/** The text of the version the screens show now. */
export function currentHealthConsentText(): ConsentText {
  const t = HEALTH_CONSENT_TEXTS[HEALTH_CONSENT_VERSION];
  if (!t) throw new Error(`no consent text recorded for ${HEALTH_CONSENT_VERSION}`);
  return t;
}

/** The whole text as one string, as hashed by the test. */
export function consentTextPlain(t: ConsentText): string {
  return [...t.paragraphs, t.checkbox].join("\n").replace("{YOU}", "You");
}

/**
 * The faith consent words, by version (build round 3, L2), pinned by hash in
 * lib/consent-text.test.ts exactly as the health text is. The faith consent
 * page renders these through components/consent/FaithConsentText.tsx, so
 * faith-2026-10 always means these words. Changing them needs a new
 * FAITH_CONSENT_VERSION (lib/consent.ts), and every reader is asked again.
 *
 * faith-2026-10 is the text the page has shown since October 2026, moved
 * here word for word. {BRAND} is the brand name (Akana on the Akana site).
 */
export const FAITH_CONSENT_TEXTS: Readonly<Record<string, ConsentText>> = {
  "faith-2026-10": {
    paragraphs: [
      "This is a faith workbook. What you write in it, and the fact that you use it, may show your religious beliefs. The law treats religious belief as special category data, so we ask for your explicit consent before we store anything.",
      "What we store: your answers, and a record of which faith workbooks you have started and how far you have got. We keep them so you can pick up where you left off. We do not use them for advertising and we do not sell them. If you buy a faith workbook, the purchase record is kept as tax law requires, like any other purchase.",
      "Your answers are encrypted when stored. Only {BRAND}'s secure server can open them, and only to show them to you.",
      "No author, publisher, church, white-label partner or member of {BRAND} staff can read what you write.",
      "You can withdraw your consent at any time in You. If you do, you can no longer add to faith workbooks, and you can choose to delete what you have written.",
    ],
    checkbox: "Yes, store what I write in faith workbooks.",
  },
};

/** The faith text of the version the page shows now. */
export function currentFaithConsentText(): ConsentText {
  const t = FAITH_CONSENT_TEXTS[FAITH_CONSENT_VERSION];
  if (!t) throw new Error(`no consent text recorded for ${FAITH_CONSENT_VERSION}`);
  return t;
}
