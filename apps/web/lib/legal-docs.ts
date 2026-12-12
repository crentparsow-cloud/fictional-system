/**
 * The legal pages under /legal (F-121), rendered from docs/legal. One list
 * for the page, the sitemap and the tests. The two organisation documents
 * (0089) are the ones an organisation agrees to before it pays; their
 * versions are in the terms register (lib/org-terms.ts).
 */
export const LEGAL_DOCS = {
  terms: { file: "reader-terms.md", title: "Reader terms" },
  privacy: { file: "privacy-notice.md", title: "Privacy notice" },
  cookies: { file: "cookie-statement.md", title: "Cookie statement" },
  refunds: { file: "refund-policy.md", title: "Refund policy" },
  "organisation-terms": { file: "organisation-terms.md", title: "Akana for organisations: terms" },
  "organisation-dpa": { file: "organisation-dpa.md", title: "Data processing agreement for organisations" },
} as const;

export type LegalSlug = keyof typeof LEGAL_DOCS;

export const LEGAL_SLUGS = Object.keys(LEGAL_DOCS) as LegalSlug[];

export function isLegalSlug(s: string): s is LegalSlug {
  return Object.prototype.hasOwnProperty.call(LEGAL_DOCS, s);
}
