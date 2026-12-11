import type { Metadata } from "next";
import { brand } from "@/lib/brand";
import { publicRobots } from "@/lib/indexing";
import { signupReadiness } from "@/lib/newsletter";
import { SignupForm } from "./signup-form";

/**
 * The newsletter sign-up (6.11). One email a week with one short exercise.
 * While the sending domain is not set up the page says it opens soon and
 * shows no form, so no address is collected that could not be confirmed.
 */
// PR-02 (11 December 2026): built once and refreshed every five minutes (ISR),
// so Vercel serves it from its cache. "force-static" makes headers() and
// cookies() empty here: the page is drawn signed out, for the marketplace
// (white-label hosts are rewritten to /site by the proxy) and in en-GB.
// Each data read falls back if the database cannot be reached.
export const dynamic = "force-static";
export const revalidate = 300;

export function generateMetadata(): Metadata {
  const open = signupReadiness().ok;
  return {
    title: "The weekly newsletter",
    description: `One short exercise in your inbox each week from ${brand.name}.`,
    alternates: { canonical: "/newsletter" },
    openGraph: { title: "The weekly newsletter", description: `One short exercise in your inbox each week from ${brand.name}.`, url: "/newsletter", type: "website" },
    robots: open ? publicRobots() : { index: false, follow: false },
  };
}

export default function NewsletterPage() {
  const open = signupReadiness().ok;
  return (
    <main className="b-news">
      <header className="b-band-hero">
        <div className="wrap b-centre">
          <h1>The weekly newsletter</h1>
          <p className="b-lead">One email a week with one short exercise you can try in a few minutes.</p>
        </div>
      </header>

      <div className="wrap b-narrow">
        {open ? (
          <section aria-labelledby="nl-join">
            <h2 id="nl-join">Sign up</h2>
            <SignupForm />
          </section>
        ) : (
          <section aria-labelledby="nl-soon">
            <h2 id="nl-soon">Opening soon</h2>
            <p>The newsletter is not open yet. This page will have the sign-up form when it is.</p>
          </section>
        )}

        <section className="b-psec" aria-labelledby="nl-how">
          <h2 id="nl-how">How it works</h2>
          <ul className="b-for">
            <li>You give your email address and we send one message to check it is yours. Nothing else comes until you press the button in it.</li>
            <li>Each issue has one exercise. It never needs an account.</li>
            <li>Every email has an unsubscribe link, and it works at once.</li>
            <li>Sometimes a note from another author appears in an issue. It is always marked Sponsored, and we are paid to include it.</li>
            <li>There are no tracking pixels. We use your address for the newsletter and for nothing else.</li>
          </ul>
        </section>
      </div>
    </main>
  );
}
