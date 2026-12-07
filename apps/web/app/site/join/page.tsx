import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { PendingButton } from "@/components/tenant/PendingButton";
import { TenantShell } from "@/components/tenant/TenantShell";
import { brand } from "@/lib/brand";
import { CHECKOUT_CONSENTS } from "@/lib/checkout-consent";
import { hasLiveMembership } from "@/lib/membership";
import { siteOrigin } from "@/lib/site-url";
import { isTenantCheckoutRefusal, poweredByLine, TENANT_CHECKOUT_MESSAGES, type TenantMembershipPlan } from "@/lib/tenant-checkout";
import { tenantCheckoutDeps, tenantCheckoutOpen } from "@/lib/tenant-checkout-server";
import { tenantReaderPage } from "@/lib/tenant-page";
import { getTenantReader, loadTenantGates, nextTenantGate, tenantGateHref } from "@/lib/tenant-reader";
import { READER_TERMS_LINKS, READER_TERMS_VERSION } from "@/lib/terms";
import { joinOnTenantSite } from "./action";

/**
 * Joining the membership from a tenant site (fix plan 2, batch 6). It is an
 * Akana membership: Akana sells it, it opens the membership titles on the
 * Akana site and on every site powered by Akana that lists them, and it is
 * managed and cancelled on the Akana site. The page says so before the
 * reader pays. The single-person plans only; a shared plan is set up on the
 * Akana site. A 404 unless sign-in and checkout are both on for this tenant.
 */
export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Join", robots: { index: false, follow: false } };

type Search = { error?: string; cancelled?: string; w?: string };
const PLANS: { plan: TenantMembershipPlan; label: string; every: string }[] = [
  { plan: "monthly", label: "Monthly", every: "a month" },
  { plan: "yearly", label: "Yearly", every: "a year" },
];

export default async function TenantJoinPage({ searchParams }: { searchParams: Promise<Search> }) {
  const sp = await searchParams;
  const page = await tenantReaderPage();
  if (page.unavailable) return page.unavailable;
  const { site } = page;
  if (!(await tenantCheckoutOpen(site.id))) notFound();
  const from = typeof sp.w === "string" && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(sp.w) ? sp.w : null;
  const here = from ? `/join?w=${from}` : "/join";

  const reader = await getTenantReader();
  if (!reader) redirect(`/sign-in?next=${encodeURIComponent(here)}`);
  const gates = await loadTenantGates(reader.supabase);
  if (gates && nextTenantGate(gates)) redirect(tenantGateHref(here));

  const deps = tenantCheckoutDeps();
  const [rows, ...prices] = await Promise.all([deps.subscriptions(reader.userId), ...PLANS.map((p) => deps.membershipPrice(p.plan, reader.userId))]);
  const offered = PLANS.map((p, i) => ({ ...p, priceId: deps.membershipPriceId(p.plan), price: prices[i]?.renewal ?? null })).filter((p) => p.priceId && p.price);
  const member = rows ? hasLiveMembership(rows) : false;
  const error = isTenantCheckoutRefusal(sp.error) ? TENANT_CHECKOUT_MESSAGES[sp.error] : null;
  const wording = CHECKOUT_CONSENTS.membership;
  const akana = siteOrigin();

  return (
    <TenantShell site={site} reader>
      <section className="tenant-section">
        <h1>Join the {brand.name} membership</h1>
        <p>
          This is an {brand.name} membership, sold by {brand.name} {poweredByLine(site.name)}. It opens the membership titles here, on the {brand.name} site and on other
          sites powered by {brand.name} that list them, while it lasts.
        </p>
        <p>
          You manage and cancel it on the <a href={`${akana}/you`}>{brand.name} site</a>, signed in with the same email address. This site cannot change it.
        </p>
        {sp.cancelled ? <p role="status">Checkout was cancelled. Nothing was charged.</p> : null}
        {!gates ? (
          <p role="note">{TENANT_CHECKOUT_MESSAGES.unavailable}</p>
        ) : gates.readOnly ? (
          <p role="note">{TENANT_CHECKOUT_MESSAGES.read_only}</p>
        ) : member ? (
          <p role="note">{TENANT_CHECKOUT_MESSAGES.member}</p>
        ) : offered.length === 0 ? (
          <p role="note">Membership is not open yet. Please try again soon.</p>
        ) : (
          <form action={joinOnTenantSite} className="card">
            <input type="hidden" name="terms" value={READER_TERMS_VERSION} />
            {from ? <input type="hidden" name="from" value={from} /> : null}
            <fieldset>
              <legend>Choose a plan</legend>
              {offered.map((p, i) => (
                <div className="check" key={p.plan}>
                  <input id={`plan-${p.plan}`} name="plan" type="radio" value={p.plan} defaultChecked={i === 0} />
                  <label htmlFor={`plan-${p.plan}`}>
                    {p.label}: {p.price} {p.every}. Renews until you cancel.
                  </label>
                </div>
              ))}
            </fieldset>
            <div className="check">
              <input id="consent" name="consent" type="checkbox" value={wording.version} aria-describedby={error ? "join-error" : undefined} />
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
              . A first-time member may get a trial. The payment page gives the first payment date.
            </p>
            {error ? (
              <p id="join-error" className="form-error" role="alert">
                {error}
              </p>
            ) : null}
            <PendingButton pendingLabel="Opening checkout">Continue to payment</PendingButton>
          </form>
        )}
        {from ? (
          <p>
            <Link href={`/buy/${from}`}>Buy just this workbook instead</Link>
          </p>
        ) : null}
      </section>
    </TenantShell>
  );
}
