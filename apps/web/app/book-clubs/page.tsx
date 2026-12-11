import type { Metadata } from "next";
import Link from "next/link";
import { WorkbookCard } from "@/components/catalogue/WorkbookCard";
import { NeedSupportFooter } from "@/components/NeedSupportFooter";
import { bookClubEligible, bookClubPath, DISCUSSION_PROMPTS, GROUND_RULES, RUN_STEPS } from "@/lib/book-club";
import { brand } from "@/lib/brand";
import { listLibrary } from "@/lib/catalogue";
import { getT } from "@/lib/i18n";
import { publicRobots } from "@/lib/indexing";
import { breadcrumbLd, collectionPageLd, ldString } from "@/lib/public-seo";
import { siteOrigin } from "@/lib/site-url";
import { PageViewCount } from "@/components/PageViewCount";

/**
 * The Book Club Hub (14.16): programmes a group can work through together,
 * and a plain way to run one. Server rendered for anyone. The list is the
 * live, non-demo programmes with a published first unit, and never a
 * wellbeing title. Each links to its own "Run this with your book club" page.
 */
// PR-02 (11 December 2026): built once and refreshed every five minutes (ISR),
// so Vercel serves it from its cache. "force-static" makes headers() and
// cookies() empty here: the page is drawn signed out, for the marketplace
// (white-label hosts are rewritten to /site by the proxy) and in en-GB.
// Each data read falls back if the database cannot be reached.
export const dynamic = "force-static";
export const revalidate = 300;

export const metadata: Metadata = {
  title: "Book clubs",
  description: `Workbooks a book club can work through together, with a plan for each meeting. Built from books, on ${brand.name}.`,
  alternates: { canonical: "/book-clubs" },
  openGraph: { title: "Book clubs", description: `Workbooks a book club can work through together, with a plan for each meeting. Built from books, on ${brand.name}.`, url: "/book-clubs", type: "website" },
  robots: publicRobots(),
};

export default async function BookClubHubPage() {
  const { t } = await getT();
  const cards = await listLibrary({})
    .then((all) => all.filter(bookClubEligible))
    .catch((err: unknown) => {
      console.error("book_clubs_read_failed", err instanceof Error ? err.message : "");
      return [];
    });
  const origin = siteOrigin();
  const ld = [
    breadcrumbLd(origin, [{ name: brand.name, path: "/" }, { name: "Book clubs", path: "/book-clubs" }]),
    collectionPageLd({ origin, path: "/book-clubs", name: "Book clubs", items: cards.map((c) => ({ name: c.title, path: bookClubPath(c.slug) })) }),
  ];

  return (
    <main className="b-clubs">
      <PageViewCount page="book_clubs" />
      <header className="b-band-hero">
        <div className="wrap b-centre">
          <nav className="b-crumbs" aria-label="Breadcrumb">
            <Link href="/">{brand.name}</Link>
          </nav>
          <h1>Book clubs</h1>
          <p className="b-lead">Read the book, then work through it together. Each meeting has a few questions, and nobody has to share what they wrote.</p>
        </div>
      </header>

      <div className="wrap b-body">
        <div className="b-three">
          <section aria-labelledby="bc-how">
            <h2 id="bc-how">How a group runs one</h2>
            <ol className="b-list b-list-n">
              {RUN_STEPS.map((s) => (
                <li key={s}>{s}</li>
              ))}
            </ol>
          </section>

          <section aria-labelledby="bc-rules">
            <h2 id="bc-rules">Ground rules</h2>
            <ul className="b-list">
              {GROUND_RULES.map((s) => (
                <li key={s}>{s}</li>
              ))}
            </ul>
          </section>

          <section aria-labelledby="bc-questions">
            <h2 id="bc-questions">Questions for any meeting</h2>
            <ul className="b-list">
              {DISCUSSION_PROMPTS.map((s) => (
                <li key={s}>{s}</li>
              ))}
            </ul>
          </section>
        </div>

        <section className="b-psec" aria-labelledby="bc-list">
          <h2 id="bc-list">Programmes for a group</h2>
          {cards.length ? (
            <div className="b-related">
              {cards.map((card) => (
                <div key={card.id} className="b-club-item">
                  <WorkbookCard card={card} outlineOnlyLabel="Coming soon" openLabel={t("library.open")} />
                  <p className="b-club-link">
                    <Link href={bookClubPath(card.slug)}>Run this with your book club</Link>
                  </p>
                </div>
              ))}
            </div>
          ) : (
            <section className="b-card b-empty">
              <p>No programmes are ready for groups yet. They appear here as soon as they are published.</p>
              <Link className="btn secondary" href="/explore">
                See every programme
              </Link>
            </section>
          )}
        </section>

        <p className="b-more">
          Want six places on one workbook for your group, paid once? See <Link href="/for-groups">Akana for groups</Link>. Running a group for a church, a
          charity or a team? <Link href="/organisations">See Akana for organisations</Link>.
        </p>

        <footer className="b-notes">
          <p>{brand.wellnessNotice}</p>
        </footer>
        <NeedSupportFooter label={t("help.needSupport")} />
      </div>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: ldString(ld) }} />
    </main>
  );
}
