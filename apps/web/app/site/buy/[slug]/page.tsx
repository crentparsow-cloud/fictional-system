import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { PendingButton } from "@/components/tenant/PendingButton";
import { TenantShell } from "@/components/tenant/TenantShell";
import { brand } from "@/lib/brand";
import { CHECKOUT_CONSENTS } from "@/lib/checkout-consent";
import { isFaithWorkbook } from "@/lib/consent";
import { siteOrigin } from "@/lib/site-url";
import { isTenantCheckoutRefusal, poweredByLine, TENANT_CHECKOUT_MESSAGES } from "@/lib/tenant-checkout";
import { tenantCheckoutDeps, tenantCheckoutOpen, tenantReaderHoldings } from "@/lib/tenant-checkout-server";
import { tenantReaderPage } from "@/lib/tenant-page";
import { getTenantReader, loadTenantGates, nextTenantGate, tenantGateHref } from "@/lib/tenant-reader";
import { tenantListing } from "@/lib/tenant-site";
import { READER_TERMS_LINKS, READER_TERMS_VERSION } from "@/lib/terms";
import { buyOnTenantSite } from "./action";

/**
 * Buying a workbook on a tenant site (fix plan 2, batch 6). A 404 unless
 * reader sign-in and checkout are both on for this tenant. Akana sells it:
 * the page says so, names the site and the price from the database, and
 * asks for the same immediate-access consent as the Akana site, unticked.
 * The pay button posts to buyOnTenantSite, which checks everything again.
 * The page names the workbook to the reader, who chose it; Stripe is told
 * the AK code and the site only.
 */
export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Buy", robots: { index: false, follow: false } };

type Params = { slug: string };
type Search = { error?: string; cancelled?: string };

export default async function TenantBuyPage({ params, searchParams }: { params: Promise<Params>; searchParams: Promise<Search> }) {
  const { slug } = await params;
  const sp = await searchParams;
  const page = await tenantReaderPage();
  if (page.unavailable) return page.unavailable;
  const { site } = page;
  if (!(await tenantCheckoutOpen(site.id))) notFound();
  const here = `/buy/${slug}`;

  const reader = await getTenantReader();
  if (!reader) redirect(`/sign-in?next=${encodeURIComponent(here)}`);
  const card = await tenantListing(site.id, slug).catch(() => null);
  if (!card) notFound();

  const gates = await loadTenantGates(reader.supabase);
  if (gates && nextTenantGate(gates)) redirect(tenantGateHref(here));

  const deps = tenantCheckoutDeps();
  const [held, facts, price] = await Promise.all([
    tenantReaderHoldings(reader.userId, site.id, card.workbookId),
    deps.workbookFacts(card.workbookId).catch(() => null),
    card.pricePointId && !card.isDemo ? deps.workbookPrice(card.pricePointId, reader.userId) : Promise.resolve(null),
  ]);
  if (held?.opens) redirect(`/read/${card.slug}`);

  const faith = facts ? isFaithWorkbook({ shelfId: facts.shelfId, genreId: facts.genreId }) : false;
  const blocked = !gates
    ? TENANT_CHECKOUT_MESSAGES.unavailable
    : gates.readOnly
      ? TENANT_CHECKOUT_MESSAGES.read_only
      : card.isDemo || facts?.isDemo
        ? TENANT_CHECKOUT_MESSAGES.demo
        : faith
          ? TENANT_CHECKOUT_MESSAGES.faith
          : !price
            ? TENANT_CHECKOUT_MESSAGES.no_price
            : null;
  const error = isTenantCheckoutRefusal(sp.error) ? TENANT_CHECKOUT_MESSAGES[sp.error] : null;
  const wording = CHECKOUT_CONSENTS.workbook;

  return (
    <TenantShell site={site} reader>
      <p className="tenant-crumbs">
        <Link href="/">{site.name}</Link> <span aria-hidden="true">/</span> <Link href={`/w/${card.slug}`}>{card.title}</Link>
      </p>
      <section className="tenant-section">
        <h1>Buy {card.title}</h1>
        <p>
          Sold by {brand.name} {poweredByLine(site.name)}. {brand.name} takes the payment and is the seller. The workbook is added to your {brand.name} account, so it
          opens here and on the <a href={`${siteOrigin()}/library`}>{brand.name} site</a> when you sign in with the same email address.
        </p>
        {sp.cancelled ? <p role="status">Checkout was cancelled. Nothing was charged.</p> : null}
        {blocked ? (
          <p role="note">{blocked}</p>
        ) : (
          <form action={buyOnTenantSite} className="card">
            <input type="hidden" name="workbook" value={card.slug} />
            <input type="hidden" name="terms" value={READER_TERMS_VERSION} />
            <p className="tenant-price">{price?.formatted}, paid once.</p>
            <div className="check">
              <input id="consent" name="consent" type="checkbox" value={wording.version} aria-describedby={error ? "buy-error" : undefined} />
              <label htmlFor="consent">{wording.text}</label>
            </div>
            <p className="muted small">
              By paying you agree to the {brand.name}{" "}
              {READER_TERMS_LINKS.map((l, i) => (
                <span key={l.href}>
                  {i > 0 ? (i === READER_TERMS_LINKS.length - 1 ? " and " : ", ") : null}
                  <Link href={l.href}>{l.label}</Link>
                </span>
              ))}
              .
            </p>
            {error ? (
              <p id="buy-error" className="form-error" role="alert">
                {error}
              </p>
            ) : null}
            <PendingButton pendingLabel="Opening checkout">Continue to payment</PendingButton>
          </form>
        )}
        <p>
          Or <Link href={`/join?w=${card.slug}`}>join the {brand.name} membership</Link>, which opens the membership titles.
        </p>
      </section>
    </TenantShell>
  );
}
