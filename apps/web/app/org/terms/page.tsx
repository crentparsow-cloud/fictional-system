import type { Metadata } from "next";
import Link from "next/link";
import { formatOrgDate } from "@/lib/org-pilot";
import { requireOrgConsole, withOrgParam } from "@/lib/org-pilot-server";
import {
  ORG_DPA_PATH,
  ORG_DPA_VERSION_FIELD,
  ORG_TERMS_CONTEXT_LABELS,
  ORG_TERMS_FIELD,
  ORG_TERMS_PATH,
  ORG_TERMS_VERSION_FIELD,
  orgTermsUpdateNotice,
  orgTermsUpdateView,
} from "@/lib/org-terms";
import { loadOrgTermsStatus } from "@/lib/org-terms-server";
import { acceptOrgTerms } from "./actions";

export const metadata: Metadata = { title: "Terms", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

type Search = Promise<Record<string, string | string[] | undefined>>;

/**
 * The organisation terms and data processing agreement this organisation
 * has agreed, and the versions in force (0089, 0091). When a new version is
 * published and comes into force, an owner accepts it here. The acceptance
 * is recorded like the first one: who, which organisation, which versions,
 * when. Akana staff see the same status on the organisation's admin page.
 */
export default async function OrgTermsPage({ searchParams }: { searchParams: Search }) {
  const sp = await searchParams;
  const ctx = await requireOrgConsole("/org/terms", sp.org);
  const status = await loadOrgTermsStatus(ctx.org.id);
  const view = orgTermsUpdateView(ctx.org.role, status);
  const notice = orgTermsUpdateNotice(sp.notice);

  return (
    <div className="admin-page studio-page org-console">
      {ctx.multi ? (
        <nav className="studio-org" aria-label="Your organisations">
          <span className="muted">Organisation:</span>
          <ul>
            {ctx.orgs.map((o) => (
              <li key={o.id}>
                <Link href={withOrgParam("/org/terms", o.id, true)} aria-current={o.id === ctx.org.id ? "page" : undefined}>
                  {o.displayName}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
      ) : (
        <p className="muted studio-org">{ctx.org.displayName}</p>
      )}
      <h1>Terms</h1>
      {notice ? (
        <p className={`admin-notice admin-notice-${notice.tone}`} role={notice.tone === "error" ? "alert" : "status"}>
          {notice.text}
        </p>
      ) : null}

      <section className="card" aria-labelledby="org-terms-h">
        <h2 id="org-terms-h">Organisation terms and data processing agreement</h2>
        {!status ? (
          <p className="muted">
            {ctx.org.role === "owner" ? "The terms record could not be read just now. Please try again later." : `The owners of ${ctx.org.displayName} look after its terms.`}
          </p>
        ) : view === "none" ? (
          <p className="muted">No version of the organisation terms is in force yet.</p>
        ) : (
          <>
            <p>
              In force now: <Link href={ORG_TERMS_PATH}>organisation terms</Link> version <code>{status.currentTerms}</code> and the{" "}
              <Link href={ORG_DPA_PATH}>data processing agreement</Link> version <code>{status.currentDpa}</code>.
            </p>
            <p>
              {status.termsVersion
                ? `${ctx.org.displayName} last agreed ${status.termsVersion} and ${status.dpaVersion ?? "no data processing agreement"}, ${
                    status.context ? ORG_TERMS_CONTEXT_LABELS[status.context] : "how is not recorded"
                  }, on ${formatOrgDate(status.acceptedAt ?? "")}.`
                : `${ctx.org.displayName} has no acceptance on record.`}
            </p>
          </>
        )}
        {view === "current" ? <p className="admin-notice admin-notice-ok">Nothing to do. The versions in force are agreed.</p> : null}
        {view === "ask_owner" ? (
          <p className="admin-note">A new version is in force and has not been accepted yet. Only an owner of {ctx.org.displayName} can accept it.</p>
        ) : null}
        {view === "accept" && status ? (
          <form className="admin-form" action={acceptOrgTerms}>
            <input type="hidden" name="org" value={ctx.org.id} />
            <input type="hidden" name={ORG_TERMS_VERSION_FIELD} value={status.currentTerms ?? ""} />
            <input type="hidden" name={ORG_DPA_VERSION_FIELD} value={status.currentDpa ?? ""} />
            <p>
              A new version is in force. Please read the <Link href={ORG_TERMS_PATH}>organisation terms</Link> and the{" "}
              <Link href={ORG_DPA_PATH}>data processing agreement</Link>, then accept them for {ctx.org.displayName}.
            </p>
            <div className="check">
              <input id="org-terms-accept" name={ORG_TERMS_FIELD} type="checkbox" value="yes" required />
              <label htmlFor="org-terms-accept">
                I accept the organisation terms {status.currentTerms} and the data processing agreement {status.currentDpa} on behalf of {ctx.org.displayName}, and
                I am authorised to do so.
              </label>
            </div>
            <p className="muted small">We keep a record of your name, the organisation, the versions and the time.</p>
            <button type="submit" className="btn">
              Accept for {ctx.org.displayName}
            </button>
          </form>
        ) : null}
      </section>
    </div>
  );
}
