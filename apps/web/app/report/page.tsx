import type { Metadata } from "next";
import { HelpNowButton } from "@/components/HelpNowButton";
import { DHero } from "@/components/info/DHero";
import { SUPPORT_REPLY_TIME } from "@/lib/admin/support";
import { parseReportRef, reportMessage, reportWhat } from "@/lib/report-link";
import { ContactForm } from "../contact/contact-form";

export const metadata: Metadata = { title: "Report a message or link", robots: { index: false, follow: false }, referrer: "no-referrer" };

type Search = Promise<Record<string, string | string[] | undefined>>;

/**
 * Report a message or link (Online Safety Act measures, 0091). Reached from
 * the gift claim page, a shared certificate and each partner reply on the
 * You page. It is the contact form with the topic chosen and the reference
 * filled in, so the report lands in /admin/support under "Reporting a
 * message or link someone sent", and staff can find the message in
 * /admin/moderation. The sender is not told who reported it.
 */
export default async function ReportPage({ searchParams }: { searchParams: Search }) {
  const sp = await searchParams;
  const ref = parseReportRef(sp.ref);
  return (
    <main className="d-page">
      <DHero title="Report a message or link" lead={`Tell us what is wrong with ${reportWhat(ref)}. A real person reads every report.`} />
      <div className="wrap contact-page d-formpage">
        <section className="d-card contact-crisis d-crisis" aria-labelledby="crisis-h">
          <h2 id="crisis-h">If someone is in danger now</h2>
          <p>Call 999 in the UK, or your local emergency number. We are not a crisis service and read reports in working hours.</p>
          <p>
            <HelpNowButton />
          </p>
        </section>
        <p>
          We look at reports within {SUPPORT_REPLY_TIME}, sooner if something may be illegal or someone may be at risk. We do not tell the sender who
          reported it. If we remove something or take action on an account, we tell the sender why, and we email you once we have decided.
        </p>
        {ref ? (
          <p className="muted small">
            The reference <code>{ref}</code> is already in the message below. It lets us find what you are reporting. Please keep it.
          </p>
        ) : null}
        <ContactForm initial={{ topic: "online_safety", message: reportMessage(ref) }} />
      </div>
    </main>
  );
}
