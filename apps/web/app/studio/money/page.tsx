import type { Metadata } from "next";
import Link from "next/link";
import { ConnectHoldBanner } from "@/components/studio/ConnectHoldBanner";
import { OrgSwitcher } from "@/components/studio/StudioBits";
import { EarningsSections } from "@/components/studio/money/EarningsSections";
import { PaymentsSections } from "@/components/studio/money/PaymentsSections";
import { requireStudio } from "@/lib/studio-server";

export const metadata: Metadata = { title: "Money", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

type Search = Promise<Record<string, string | string[] | undefined>>;

/**
 * Money (PR-13). Earnings, statements, the payout calendar, each payout and
 * each sale on one page, where they were split over /studio/earnings and
 * /studio/payments. Both old addresses redirect here. Setting up payouts
 * (Stripe and tax) stays at /payouts, which now draws the Studio shell.
 */
export default async function StudioMoneyPage({ searchParams }: { searchParams: Search }) {
  const sp = await searchParams;
  const ctx = await requireStudio("/studio/money", sp.org);
  return (
    <div className="admin-page studio-page dash-page">
      <OrgSwitcher ctx={ctx} path="/studio/money" />
      <h1>Money</h1>
      <ConnectHoldBanner ctx={ctx} />
      <nav aria-label="On this page" className="money-toc">
        <ul className="muted small">
          <li><a href="#balance">Balance</a></li>
          <li><a href="#statements">Statements</a></li>
          <li><a href="#by-workbook">By workbook and month</a></li>
          <li><a href="#payments">When you are paid</a></li>
          <li><a href="#payouts">Payouts</a></li>
          <li><a href="#sales">Each sale</a></li>
          <li><Link href="/payouts">Bank account and tax details</Link></li>
        </ul>
      </nav>
      <EarningsSections ctx={ctx} sp={sp} />
      <PaymentsSections ctx={ctx} />
    </div>
  );
}
