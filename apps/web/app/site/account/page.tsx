import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { TenantShell } from "@/components/tenant/TenantShell";
import { brand } from "@/lib/brand";
import { siteOrigin } from "@/lib/site-url";
import { tenantReaderPage } from "@/lib/tenant-page";
import { getTenantReader } from "@/lib/tenant-reader";
import { formatMinor } from "@/lib/membership-email";
import { tenantCheckoutOpen, tenantPurchases, type TenantPurchaseLine } from "@/lib/tenant-checkout-server";
import { listTenantCatalogue } from "@/lib/tenant-site";
import { signOutOfTenant } from "./action";

/**
 * The account page on a tenant site (F-133). Deliberately small: the email
 * address, sign out, and a plain link to the Akana site, where the account
 * itself lives. Download, deletion, consent and membership are done there,
 * signed in with the same email.
 *
 * Purchases made on this site (fix plan 2, 0083) are listed for the reader,
 * read with the service role for this reader and this site only. A title
 * is named only while this site lists it; anything else is "A workbook".
 * Purchases made on the Akana site or on other sites are not listed here.
 */
export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Account", robots: { index: false, follow: false } };

export default async function TenantAccountPage() {
  const page = await tenantReaderPage();
  if (page.unavailable) return page.unavailable;
  const { site } = page;
  const reader = await getTenantReader();
  if (!reader) redirect(`/sign-in?next=${encodeURIComponent("/account")}`);
  const akana = siteOrigin();
  const bought = await purchasesHere(reader.userId, site.id);

  return (
    <TenantShell site={site} reader>
      <section className="tenant-section">
        <h1>Account</h1>
        <p>
          You are signed in to {site.name}
          {reader.email ? (
            <>
              {" "}
              as <strong>{reader.email}</strong>
            </>
          ) : null}
          .
        </p>
        <form action={signOutOfTenant}>
          <button type="submit" className="btn secondary">
            Sign out
          </button>
        </form>
        {bought ? (
          <>
            <h2>Bought on this site</h2>
            {bought.length === 0 ? (
              <p>Nothing yet.</p>
            ) : (
              <ul>
                {bought.map((b) => (
                  <li key={b.id}>
                    {b.label}
                    {b.amount ? `, ${b.amount}` : ""}
                    {b.date ? `, ${b.date}` : ""}
                    {b.status === "refunded" ? ". Refunded" : ""}
                    {b.slug && b.status === "paid" ? (
                      <>
                        {" "}
                        <Link href={`/read/${b.slug}`}>Open</Link>
                      </>
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
            <p className="muted small">
              {brand.name} sold these and keeps the receipts. Refunds and the membership are handled on the <a href={`${akana}/you`}>{brand.name} site</a>.
            </p>
          </>
        ) : null}
        <h2>Your {brand.name} account</h2>
        <p>
          Your account is an {brand.name} account. {brand.name} runs it and powers this site. The same email address signs in on the {brand.name} site and on other
          sites powered by {brand.name}.
        </p>
        <p>
          To download what you have written, delete your account, change your consent or manage a membership, sign in on the{" "}
          <a href={`${akana}/you`}>{brand.name} site</a> with the same email address. Those are not available on this site.
        </p>
        <p>
          <Link href="/legal/privacy">{brand.name} privacy notice</Link>
        </p>
      </section>
    </TenantShell>
  );
}

interface BoughtLine {
  id: string;
  label: string;
  slug: string | null;
  amount: string | null;
  date: string | null;
  status: TenantPurchaseLine["status"];
}

/** Purchases made on this site, or null when checkout is off here or they could not be read. */
async function purchasesHere(userId: string, tenantId: string): Promise<BoughtLine[] | null> {
  if (!(await tenantCheckoutOpen(tenantId))) return null;
  const [rows, cards] = await Promise.all([tenantPurchases(userId, tenantId), listTenantCatalogue(tenantId).catch(() => [])]);
  if (!rows) return null;
  const byId = new Map(cards.map((c) => [c.workbookId, c]));
  return rows.map((r) => {
    const card = r.workbookId ? byId.get(r.workbookId) : undefined;
    return {
      id: r.id,
      label: r.kind === "membership" ? `${brand.name} membership` : (card?.title ?? "A workbook"),
      slug: card?.slug ?? null,
      amount: r.amountMinor > 0 ? (formatMinor(r.amountMinor, r.currency) ?? null) : null,
      date: r.paidAt ? new Date(r.paidAt).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" }) : null,
      status: r.status,
    };
  });
}
