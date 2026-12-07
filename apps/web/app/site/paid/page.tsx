import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { TenantShell } from "@/components/tenant/TenantShell";
import { brand } from "@/lib/brand";
import { siteOrigin } from "@/lib/site-url";
import { tenantCheckoutOpen, tenantReaderHoldings } from "@/lib/tenant-checkout-server";
import { tenantReaderPage } from "@/lib/tenant-page";
import { getTenantReader } from "@/lib/tenant-reader";
import { tenantListing } from "@/lib/tenant-site";

/**
 * Where Stripe sends the reader back after paying on a tenant site (fix plan
 * 2, batch 6). The session id in the address is not trusted for anything:
 * the page asks the database what the reader holds now. Fulfilment is the
 * webhook's, so a payment that has not arrived yet says it will open
 * shortly. A 404 unless sign-in and checkout are both on for this tenant.
 */
export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Thank you", robots: { index: false, follow: false } };

type Search = { w?: string; m?: string };

export default async function TenantPaidPage({ searchParams }: { searchParams: Promise<Search> }) {
  const sp = await searchParams;
  const page = await tenantReaderPage();
  if (page.unavailable) return page.unavailable;
  const { site } = page;
  if (!(await tenantCheckoutOpen(site.id))) notFound();
  const reader = await getTenantReader();
  if (!reader) redirect(`/sign-in?next=${encodeURIComponent("/my-workbooks")}`);

  const slug = typeof sp.w === "string" && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(sp.w) ? sp.w : null;
  const card = slug ? await tenantListing(site.id, slug).catch(() => null) : null;
  const held = card ? await tenantReaderHoldings(reader.userId, site.id, card.workbookId) : null;
  const membership = sp.m === "1";

  return (
    <TenantShell site={site} reader>
      <section className="tenant-section">
        <h1>Thank you</h1>
        <p>
          {membership ? `Your ${brand.name} membership is being set up.` : "Your payment is being confirmed."} {brand.name} will email a receipt to the address you
          sign in with.
        </p>
        {card && held?.opens ? (
          <p>
            <Link className="btn" href={`/read/${card.slug}`}>
              Open {card.title}
            </Link>
          </p>
        ) : (
          <p>
            It usually opens within a minute. If it has not, reload this page or go to <Link href="/my-workbooks">your workbooks</Link>.
          </p>
        )}
        {membership ? (
          <p>
            You can manage your membership on the <a href={`${siteOrigin()}/you`}>{brand.name} site</a>.
          </p>
        ) : null}
      </section>
    </TenantShell>
  );
}
