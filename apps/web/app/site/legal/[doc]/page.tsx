import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { TenantShell } from "@/components/tenant/TenantShell";
import { TenantUnavailable } from "@/components/tenant/TenantUnavailable";
import { LEGAL_DOCS, isLegalSlug } from "@/lib/legal-docs";
import { renderLegalDoc } from "@/lib/legal-render";
import { tenantRequest } from "@/lib/tenant-reader";
import { loadTenantSite } from "@/lib/tenant-site";
import { READER_TERMS_VERSION } from "@/lib/terms";

/**
 * PR-04: Akana's legal pages on a white-label host. The proxy rewrites
 * /legal/<doc> on a tenant host to here, so the page is drawn in the tenant's
 * own shell, whose every link works on that host, instead of the
 * marketplace header with links the tenant host answers with 404. The text
 * is the same locked Akana document as /legal/<doc>; only the frame differs.
 */
export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: { params: Promise<{ doc: string }> }): Promise<Metadata> {
  const { doc } = await params;
  return { title: isLegalSlug(doc) ? LEGAL_DOCS[doc].title : "Not found", robots: { index: false, follow: false } };
}

export default async function TenantLegalPage({ params }: { params: Promise<{ doc: string }> }) {
  const { doc } = await params;
  if (!isLegalSlug(doc)) notFound();
  const site = await loadTenantSite();
  if (site === "not_found") notFound();
  if (site === "unavailable") return <TenantUnavailable />;
  const signIn = (await tenantRequest())?.signIn === true;
  const { banner, html } = renderLegalDoc(doc);
  return (
    <TenantShell site={site} reader={signIn}>
      <section className="tenant-section">
        {banner ? (
          <p className="badge demo info-draft" role="note">
            {banner}
          </p>
        ) : null}
        {doc === "terms" ? <p className="small muted">Version {READER_TERMS_VERSION}. This is the version readers agree to at sign-up and checkout.</p> : null}
        <article className="legal-doc" dangerouslySetInnerHTML={{ __html: html }} />
      </section>
    </TenantShell>
  );
}
