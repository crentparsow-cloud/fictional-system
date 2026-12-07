import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { HealthConsentText, healthConsentCheckboxLabel } from "@/components/consent/HealthConsentText";
import { TenantShell } from "@/components/tenant/TenantShell";
import { safeNextPath } from "@/lib/auth";
import { brand } from "@/lib/brand";
import { siteOrigin } from "@/lib/site-url";
import { tenantReaderPage } from "@/lib/tenant-page";
import { getTenantReader, loadTenantGates, nextTenantGate, tenantGateHref } from "@/lib/tenant-reader";
import { giveTenantHealthConsent } from "./action";

/**
 * Health data consent on a tenant site (F-026, F-133). Shown before a
 * reader's first wellbeing workbook. The consent words are the Akana site's,
 * from one shared component (PR-05, lib/consent-text.ts), so the version
 * recorded means the same text on both. "You" links to the Akana site,
 * because a tenant site has no You page. One checkbox, not pre-ticked.
 * Help now is in the header. The workbook's topic is not named.
 */
export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Before you begin", robots: { index: false, follow: false } };

type Search = { error?: string; next?: string };

export default async function TenantConsentPage({ searchParams }: { searchParams: Promise<Search> }) {
  const page = await tenantReaderPage();
  if (page.unavailable) return page.unavailable;
  const { site } = page;
  const sp = await searchParams;
  const next = safeNextPath(sp.next, "/my-workbooks");
  const here = `/consent?next=${encodeURIComponent(next)}`;
  const reader = await getTenantReader();
  if (!reader) redirect(`/sign-in?next=${encodeURIComponent(here)}`);
  const gates = await loadTenantGates(reader.supabase);
  if (gates && nextTenantGate(gates)) redirect(tenantGateHref(here));
  if (gates && gates.healthConsent) redirect(next);

  const error =
    sp.error === "required"
      ? "Tick the box to continue. Without it we cannot store what you write in wellbeing workbooks."
      : sp.error === "akana"
        ? `This consent cannot be given on this site. Manage this on the ${brand.name} site, under You.`
        : sp.error === "readonly"
          ? `Your account cannot be changed on this site right now. Manage this on the ${brand.name} site.`
          : sp.error === "save"
            ? "That did not save. Please try again."
            : null;

  return (
    <TenantShell site={site} reader>
      <section className="consent-page">
        <div className="card consent-card">
          {!gates ? (
            <>
              <h1>We&apos;re sorry. That did not work just now.</h1>
              <p>We could not check your account just now. Please try again in a few minutes.</p>
            </>
          ) : (
            <>
              <h1>Before you begin</h1>
              <p className="muted">
                Your account on {site.name} is an {brand.name} account, and {brand.name} stores what you write.
              </p>
              <HealthConsentText youHref={`${siteOrigin()}/you`} />
              <form action={giveTenantHealthConsent}>
                <input type="hidden" name="next" value={next} />
                <div className="check">
                  <input id="consent" name="consent" type="checkbox" value="yes" aria-describedby={error ? "consent-error" : undefined} />
                  <label htmlFor="consent">{healthConsentCheckboxLabel()}</label>
                </div>
                {error ? (
                  <p id="consent-error" className="form-error" role="alert">
                    {error}
                  </p>
                ) : null}
                <button type="submit" className="btn">
                  Continue
                </button>
              </form>
            </>
          )}
        </div>
      </section>
    </TenantShell>
  );
}
