import type { Metadata } from "next";
import Link from "next/link";
import { getReaderSession } from "@/lib/auth";
import { brand } from "@/lib/brand";
import { orgPriceId, SELF_SERVE_BOUNDS, TALK_TO_US } from "@/lib/org-billing";
import { orgPrivacyLine } from "@/lib/org-pilot";
import { createUserClient } from "@/lib/supabase/server";
import { GroupLicenceForm, SignupForm, SmallOrgForm } from "@/components/org/StartForms";
import { groupLicenceCard, PILOT_AND_REFUND_TEXT, priceOf, SMALL_ORG_PLAN, smallOrgCard } from "@/lib/org-plans";
import { loadPackTitles, loadPlanPrices } from "@/lib/org-plans-server";

export const metadata: Metadata = { title: "Start an organisation", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

type Search = Promise<Record<string, string | string[] | undefined>>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

/**
 * Self-serve sign-up for a Group or a small Teams plan (F-226). Behind the
 * org_self_serve feature flag, off until Crent sets prices. While it is
 * off, or a plan has no price id, this page says "Talk to us" and offers
 * nothing to buy. No price is ever written here: Stripe Checkout shows it.
 *
 * PR-06: the forms keep what was typed and say which answer needs fixing
 * (components/org/StartForms.tsx). MO-08: the group licence asks for access
 * to start now, as a single workbook does. PR-16: the band plans are withdrawn.
 */
export default async function OrgStartPage({ searchParams }: { searchParams: Search }) {
  const sp = await searchParams;
  const supabase = await createUserClient();
  const { data: open } = await supabase.rpc("org_self_serve_open");
  const groupPriced = orgPriceId("group_member_month") !== null;
  const teamsPriced = orgPriceId("teams_seat_month") !== null || orgPriceId("teams_seat_year") !== null;
  const prices = await loadPlanPrices();
  const small = smallOrgCard(prices);
  const smallPrice = priceOf(prices, SMALL_ORG_PLAN);
  const licence = groupLicenceCard(prices);
  const anyPriced = groupPriced || teamsPriced || small !== null || licence !== null;

  if (one(sp.done) === "group") {
    return (
      <section className="card auth-card">
        <h1>Thank you</h1>
        <p>Your group licence is being set up. It takes a minute. Then you can hand out your six places from your console.</p>
        <p>
          <Link className="btn" href="/org">
            Go to your console
          </Link>
        </p>
      </section>
    );
  }

  if (one(sp.done) === "1") {
    return (
      <section className="card auth-card">
        <h1>Thank you</h1>
        <p>Your organisation is being set up. It takes a minute. Then you can invite people from your console.</p>
        <p>
          <Link className="btn" href="/org">
            Go to your console
          </Link>
        </p>
      </section>
    );
  }

  if (open !== true || !anyPriced) {
    return (
      <section className="card auth-card">
        <h1>{brand.name} for organisations</h1>
        <p>{orgPrivacyLine(brand.name)}</p>
        <p>Sign-up for groups and teams is not open yet. {TALK_TO_US} and we will set you up.</p>
        <p>
          <Link className="btn" href="/contact">
            {TALK_TO_US}
          </Link>
        </p>
      </section>
    );
  }

  const session = await getReaderSession();
  const titles = session && licence ? await loadPackTitles() : [];

  return (
    <section className="card auth-card org-start">
      <h1>Start a group or a team</h1>
      <p>{orgPrivacyLine(brand.name)}</p>
      <p className="muted small">
        Friends, a book club or a study group sharing one workbook? <Link href="/for-groups">{brand.name} for groups</Link> needs no organisation.
      </p>
      {!session ? (
        <p>
          <Link className="btn" href={`/sign-in?next=${encodeURIComponent("/org/start")}`}>
            Sign in or create an account first
          </Link>
        </p>
      ) : !(groupPriced || teamsPriced) ? null : (
        <SignupForm
          bounds={SELF_SERVE_BOUNDS}
          plans={{ group: groupPriced, teamsMonthly: orgPriceId("teams_seat_month") !== null, teamsYearly: orgPriceId("teams_seat_year") !== null }}
          talkToUs={TALK_TO_US}
        />
      )}
      {session && small && smallPrice ? (
        <SmallOrgForm
          heading={small.heading}
          primary={small.primary}
          secondary={small.secondary}
          lines={small.lines}
          minSeats={smallPrice.minSeats ?? 5}
          maxSeats={smallPrice.maxSeats ?? 50}
          refundText={PILOT_AND_REFUND_TEXT.small}
        />
      ) : null}
      {session && licence && titles.length > 0 ? (
        <GroupLicenceForm heading={licence.heading} primary={licence.primary} lines={licence.lines} titles={titles} from="org" />
      ) : null}
    </section>
  );
}
