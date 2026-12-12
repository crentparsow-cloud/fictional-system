import type { Metadata } from "next";
import { InfoFooter } from "@/components/InfoFooter";
import { notFound } from "next/navigation";
import { LEGAL_DOCS, isLegalSlug, type LegalSlug } from "@/lib/legal-docs";
import { renderLegalDoc } from "@/lib/legal-render";
import { READER_TERMS_VERSION } from "@/lib/terms";
import { ORG_DPA_VERSION, ORG_TERMS_EFFECTIVE, ORG_TERMS_VERSION } from "@/lib/org-terms";
import { publicMeta } from "@/lib/seo";

const LEGAL_DESCRIPTIONS: Record<Slug, string> = {
  terms: "The terms you agree to when you use Akana as a reader.",
  privacy: "What Akana collects, why, how long it keeps it and your rights.",
  cookies: "The cookies and local storage Akana uses, and what each one is for.",
  refunds: "When and how you can cancel and get money back for a workbook or a membership.",
  "organisation-terms": "The terms a business, charity, church or group agrees to when it buys places on Akana.",
  "organisation-dpa": "How Akana processes an organisation's data as its processor, under Article 28 of the UK GDPR.",
};

const longDate = (iso: string) => new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "Europe/London" }).format(new Date(`${iso}T12:00:00Z`));

/** The line above a document that people agree to: which version, and when they agree to it. */
function versionLine(doc: Slug): string | null {
  if (doc === "terms") return `Version ${READER_TERMS_VERSION}. This is the version readers agree to at sign-up and checkout.`;
  if (doc === "organisation-terms")
    return `Version ${ORG_TERMS_VERSION}, in force from ${longDate(ORG_TERMS_EFFECTIVE)}. An organisation agrees to it, with the data processing agreement, before it pays or when a licence is agreed in writing.`;
  if (doc === "organisation-dpa")
    return `Version ${ORG_DPA_VERSION}, in force from ${longDate(ORG_TERMS_EFFECTIVE)}. It forms part of the organisation terms and is agreed at the same time.`;
  return null;
}

/**
 * F-121. Renders the legal documents from docs/legal at build time. The
 * files are version 1.0 (11 December 2026); a banner shows only if a file is marked DRAFT again.
 * The Markdown subset is in lib/markdown.ts, shared with the help centre.
 * lib/legal-render.ts fills the support address and company number from
 * config, so no square-bracket placeholder reaches a reader (M12).
 */

const DOCS = LEGAL_DOCS;
type Slug = LegalSlug;
const isSlug = isLegalSlug;

export function generateStaticParams() {
  return (Object.keys(DOCS) as Slug[]).map((doc) => ({ doc }));
}

export const dynamicParams = false;
// Rendered at build time so the Markdown is read from the repo, not at request time on the server.
export const dynamic = "force-static";

export async function generateMetadata({ params }: { params: Promise<{ doc: string }> }): Promise<Metadata> {
  const { doc } = await params;
  if (!isSlug(doc)) return { title: "Not found", robots: { index: false, follow: false } };
  return {
    ...publicMeta({ title: DOCS[doc].title, description: LEGAL_DESCRIPTIONS[doc], path: `/legal/${doc}` }),
    robots: { index: false, follow: false },
  };
}

export default async function LegalDocPage({ params }: { params: Promise<{ doc: string }> }) {
  const { doc } = await params;
  if (!isSlug(doc)) notFound();
  const { banner, html } = renderLegalDoc(doc);
  return (
    <main className="wrap d-page-pad d-narrow">
      {banner ? (
        <p className="badge demo info-draft d-draft" role="note">
          {banner}
        </p>
      ) : null}
      {versionLine(doc) ? <p className="small muted">{versionLine(doc)}</p> : null}
      <article className="legal-doc d-prose" dangerouslySetInnerHTML={{ __html: html }} />
      <InfoFooter />
    </main>
  );
}
