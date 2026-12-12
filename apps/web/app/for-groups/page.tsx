import type { Metadata } from "next";
import { publicMeta } from "@/lib/seo";
import Link from "next/link";
import { InfoFooter } from "@/components/InfoFooter";
import { DHero } from "@/components/info/DHero";
import { GroupLicenceForm } from "@/components/org/StartForms";
import { PageViewCount } from "@/components/PageViewCount";
import { getReaderSession } from "@/lib/auth";
import { brand } from "@/lib/brand";
import { groupLicenceCard } from "@/lib/org-plans";
import { loadPackTitles, loadPlanPrices } from "@/lib/org-plans-server";
import { createUserClient } from "@/lib/supabase/server";
import { ORG_DPA_PATH, ORG_TERMS_PATH } from "@/lib/org-terms";
import { loadOrgTermsCurrent } from "@/lib/org-terms-server";

/**
 * Akana for groups (fix plan 2, chair's decision of 7 December 2026). For
 * friends, book clubs and study groups: the existing six-place group
 * licence (one workbook, paid once, 0060's group_licence_six), bought
 * without setting up an organisation first. The sale reuses the
 * organisation billing and group licence paths (startGroupLicence, with the
 * express-start consent of a single workbook) and is behind the
 * group_self_serve flag (0082), seeded off. While it is off the page
 * explains and says the sale is coming soon. There is no lead form for
 * groups, so it offers none.
 *
 * Lives at /for-groups because /groups is the reader's own groups tab.
 */
export const dynamic = "force-dynamic";

export const metadata: Metadata = publicMeta({
  title: `${brand.name} for groups`,
  description: "Six places on one workbook for friends, a book club or a study group. Paid once, nothing to set up, and each person's answers stay private.",
  path: "/for-groups",
});

const HOW = [
  "Choose one workbook from the library.",
  "Pay once for six places. It does not renew.",
  "Hand out the places with a link. Each person uses their own account.",
  "Meet when you like. Talk about what you notice. Nobody, including you, can read what anyone else writes.",
  "Everyone taking part must be 18 or over.",
] as const;

async function selfServeOpen(): Promise<boolean> {
  try {
    const supabase = await createUserClient();
    const { data, error } = await supabase.rpc("group_self_serve_open");
    if (error) throw new Error(error.code ?? "rpc");
    return data === true;
  } catch {
    console.error("group_self_serve_open_failed");
    return false;
  }
}

export default async function ForGroupsPage() {
  const [open, prices, terms] = await Promise.all([selfServeOpen(), loadPlanPrices(), loadOrgTermsCurrent()]);
  const licence = groupLicenceCard(prices);
  // 0089: no sale until the organisation terms and the DPA are in force, as the form asks for both.
  const selling = open && licence !== null && terms !== null;
  const session = selling ? await getReaderSession() : null;
  const titles = selling && session ? await loadPackTitles() : [];

  return (
    <main className="d-page">
      <PageViewCount page="for_groups" />
      <DHero
        eyebrow={`${brand.name} for groups`}
        title="Read one book together"
        lead="Six places on one workbook, for friends, a book club or a study group. Paid once, with nothing to set up. Each person works at their own pace, and their answers stay private to them."
      />

      <section className="d-section" aria-labelledby="groups-how">
        <div className="wrap d-stack">
          <h2 id="groups-how">How it works</h2>
          <ol className="d-list">
            {HOW.map((h) => (
              <li key={h}>{h}</li>
            ))}
          </ol>
          <p className="d-soft">
            Looking for a plan to follow at each meeting? The <Link href="/book-clubs">book club programmes</Link> have one, and the first unit of each is free.
          </p>
        </div>
      </section>

      <section className="d-section d-band" aria-labelledby="groups-buy">
        <div className="wrap d-stack">
          <h2 id="groups-buy">Six places, one workbook</h2>
          {!selling ? (
            <>
              <p>
                <strong>Coming soon.</strong> You cannot buy places for a group here yet.
              </p>
              <p className="d-soft">
                Until then each person can read week 1 of any workbook free, and join or buy on their own. An employer, a charity or a church can use{" "}
                <Link href="/organisations">{brand.name} for organisations</Link>.
              </p>
            </>
          ) : !session ? (
            <>
              <p>
                <strong>{licence.primary}.</strong> {licence.lines.join(" ")}
              </p>
              <p>
                <Link className="btn" href={`/sign-in?next=${encodeURIComponent("/for-groups#groups-buy")}`}>
                  Sign in to buy
                </Link>
              </p>
              <p className="d-soft small">The person who buys looks after the places. You do not need to take one yourself.</p>
              <p className="d-soft small">
                You agree to the <Link href={ORG_TERMS_PATH}>organisation terms</Link> and the <Link href={ORG_DPA_PATH}>data processing agreement</Link> before you pay.
              </p>
            </>
          ) : titles.length === 0 ? (
            <p>The list of workbooks could not be read just now. Please reload the page in a minute.</p>
          ) : (
            <GroupLicenceForm heading={licence.heading} primary={licence.primary} lines={licence.lines} titles={titles} from="groups" terms={terms} />
          )}
        </div>
      </section>

      <section className="d-section" aria-labelledby="groups-more">
        <div className="wrap d-stack">
          <h2 id="groups-more">Bigger than six?</h2>
          <p>
            A business, a charity, a church or a community group with more people can use <Link href="/organisations">{brand.name} for organisations</Link>.
          </p>
        </div>
      </section>
      <InfoFooter />
    </main>
  );
}
