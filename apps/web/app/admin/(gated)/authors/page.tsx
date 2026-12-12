import type { Metadata } from "next";
import { LicenceDraftBanner, StudioNotice } from "@/components/studio/StudioBits";
import { adminAbilities } from "@/lib/admin/permissions";
import { bioReviewFlags } from "@/lib/house-style";
import { bioClaimFlags, LICENCE_STATUS_LABELS, ORG_ROLE_LABELS, ORG_ROLES } from "@/lib/studio";
import { getStaffSession } from "@/lib/staff";
import { createUserClient } from "@/lib/supabase/server";
import { AdminBack } from "../_components/Bits";
import { approveLicenceText, recordLicenceEnd, reviewBio, staffInvite, verifyLicence } from "./actions";
import { LICENCE_END_PARTIES, licenceAdminNotice } from "@/lib/licence-end";
import { readLicenceFile } from "@/lib/studio-server";
import { rowsOf } from "@/lib/query";

export const metadata: Metadata = { title: "Authors", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

type Search = Promise<Record<string, string | string[] | undefined>>;

const date = (s: string) => new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "Europe/London" }).format(new Date(s));

/**
 * Author onboarding for staff (F-033, F-034, F-036). Invite the first person
 * to an organisation, review bios before they go public, and check signed
 * licence uploads. Signups are invite only; there is no public form.
 *
 * 0089: a platform owner approves a licence text version here (version,
 * status and a hash check against the file on this deploy), and staff
 * record that an author licence ends. Ended licences and the workbooks the
 * sweep took off sale are listed.
 */
export default async function AdminAuthorsPage({ searchParams }: { searchParams: Search }) {
  const staff = await getStaffSession("/admin/authors");
  const sp = await searchParams;
  const can = adminAbilities(staff.roles).createOrganisations;
  const supabase = await createUserClient();

  const isOwner = staff.roles.includes("owner");
  const file = readLicenceFile();
  const licenceNote = licenceAdminNotice(sp.licence);

  const [orgs, texts, bios, uploads, invites, ending] = await Promise.all([
    supabase.from("organisations").select("id, display_name, kind, is_demo").neq("kind", "akana_house").order("display_name").limit(500),
    supabase.from("licence_texts").select("version, status, is_placeholder, approved_at, content_sha256, source_file").order("created_at", { ascending: false }),
    supabase.rpc("staff_pending_bios"),
    supabase
      .from("licences")
      .select("id, ref, org_id, text_version, signer_name, signer_capacity, signed_at, signed_document_path, books(title), organisations(display_name)")
      .eq("status", "pending_verification")
      .order("signed_at"),
    supabase
      .from("org_invitations")
      .select("id, email, role, created_at, expires_at, organisations(display_name)")
      .is("accepted_at", null)
      .is("revoked_at", null)
      .order("created_at", { ascending: false })
      .limit(100),
    supabase
      .from("licences")
      .select("ref, status, ends_at, end_party, ended_at, books(title), organisations(display_name)")
      .or(`status.eq.ended,and(status.eq.active,end_party.not.is.null)`)
      .order("ends_at", { ascending: false })
      .limit(50),
  ]);

  const textRows = rowsOf(texts, "admin_gated_authors_texts") as {
    version: string;
    status: string;
    is_placeholder: boolean;
    approved_at: string | null;
    content_sha256: string;
    source_file: string;
  }[];
  const endingRows = rowsOf(ending, "admin_gated_authors_ending") as unknown as {
    ref: string;
    status: string;
    ends_at: string | null;
    end_party: string | null;
    ended_at: string | null;
    books: { title: string } | null;
    organisations: { display_name: string } | null;
  }[];
  const matches = (t: { content_sha256: string; source_file: string }) => file !== null && t.source_file === "docs/legal/author-licence.md" && t.content_sha256 === file.sha256;
  const partyLabel = (p: string | null) => (p === "author" || p === "akana" ? LICENCE_END_PARTIES[p] : p === "term" ? "End of term" : "Not recorded");
  const approved = textRows.some((t) => t.status === "approved");
  const bioRows = rowsOf(bios, "admin_gated_authors_bios") as { author_id: string; organisation_name: string | null; display_name: string; bio_draft: string | null; bio_submitted_at: string | null }[];
  const uploadRows = rowsOf(uploads, "admin_gated_authors_uploads") as unknown as {
    id: string;
    ref: string;
    text_version: string;
    signer_name: string;
    signer_capacity: string;
    signed_at: string;
    signed_document_path: string;
    books: { title: string } | null;
    organisations: { display_name: string } | null;
  }[];
  const inviteRows = rowsOf(invites, "admin_gated_authors_invites") as unknown as { id: string; email: string; role: string; created_at: string; expires_at: string; organisations: { display_name: string } | null }[];

  return (
    <div className="admin-page">
      <AdminBack />
      <h1>Authors</h1>
      <p className="muted">Invite-only onboarding for authors and publishers, bio approval and signed licence checks.</p>
      <StudioNotice code={sp.notice} />

      <section className="card admin-create" aria-labelledby="lt-h">
        <h2 id="lt-h">Licence text</h2>
        {licenceNote ? <p className={`admin-notice ${licenceNote.tone === "error" ? "admin-notice-error" : ""}`}>{licenceNote.text}</p> : null}
        {approved ? null : <LicenceDraftBanner />}
        <p className="muted small">
          The file on this deploy, docs/legal/author-licence.md, has the sha256 hash <code>{file ? file.sha256 : "unreadable"}</code>.
        </p>
        <ul className="studio-plain">
          {textRows.map((t) => (
            <li key={t.version}>
              Version <code>{t.version}</code>: {t.status}
              {t.is_placeholder ? ", placeholder text that can never be approved" : ""}
              {t.approved_at ? `, approved ${date(t.approved_at)}` : ""}. Hash {matches(t) ? "matches the file" : "does not match the file on this deploy"}.
            </li>
          ))}
        </ul>
        {textRows
          .filter((t) => t.status === "draft" && !t.is_placeholder)
          .map((t) => (
            <form key={t.version} className="admin-form" action={approveLicenceText}>
              <fieldset disabled={!isOwner || !matches(t)}>
                <legend>Approve version {t.version}</legend>
                <input type="hidden" name="version" value={t.version} />
                <label htmlFor={`lta-${t.version}`}>Reason (kept in the audit log)</label>
                <input id={`lta-${t.version}`} name="reason" maxLength={500} required autoComplete="off" />
                <div className="check">
                  <input id={`ltc-${t.version}`} name="confirm" type="checkbox" value="yes" required />
                  <label htmlFor={`ltc-${t.version}`}>I have read version {t.version} and approve it for authors to sign for real books</label>
                </div>
                <button type="submit" className="btn">
                  Approve version {t.version}
                </button>
              </fieldset>
              {!isOwner ? <p className="admin-note">Only a platform owner approves a licence text.</p> : null}
              {isOwner && !matches(t) ? <p className="admin-note">The file on this deploy does not match this version, so it cannot be approved.</p> : null}
            </form>
          ))}
        <p className="admin-note">
          A new licence text is added as a new version in a migration, with the hash of the file. A platform owner then approves it here. Until a version is
          approved nobody signs for a real book and no licensed workbook can go live.
        </p>
      </section>

      <section className="card admin-create" aria-labelledby="le-h">
        <h2 id="le-h">Ending a licence</h2>
        <p className="muted">
          Either side may end a licence with 90 days&apos; notice by email, or at once for a serious breach not put right in 30 days, insolvency, or a broken
          promise (licence section 10). Record it here. On the end date the workbooks come off sale and out of the membership. Readers who bought them keep
          access. Staff get an alert for each licence that ends, including at the end of its term.
        </p>
        <form className="admin-form" action={recordLicenceEnd}>
          <fieldset disabled={!can}>
            <legend className="admin-vh">Record a licence end</legend>
            <label htmlFor="le-ref">Licence reference</label>
            <input id="le-ref" name="ref" maxLength={9} required placeholder="LIC-XXXXX" autoComplete="off" />
            <label htmlFor="le-party">Who ended it</label>
            <select id="le-party" name="party" required defaultValue="">
              <option value="" disabled>
                Choose one
              </option>
              {Object.entries(LICENCE_END_PARTIES).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
            <label htmlFor="le-date">End date (leave blank to end it now)</label>
            <input id="le-date" name="end_date" type="date" />
            <label htmlFor="le-reason">Reason (kept in the audit log)</label>
            <input id="le-reason" name="reason" maxLength={500} required autoComplete="off" />
            <div className="check">
              <input id="le-confirm" name="confirm" type="checkbox" value="yes" required />
              <label htmlFor="le-confirm">I have checked the notice or the reason, and the workbooks should come off sale on this date</label>
            </div>
            <button type="submit" className="btn secondary">
              Record the end
            </button>
          </fieldset>
        </form>
        {endingRows.length > 0 ? (
          <>
            <h3>Ended or ending</h3>
            <ul className="studio-plain">
              {endingRows.map((l) => (
                <li key={l.ref}>
                  <code>{l.ref}</code> {l.books?.title ?? "Book"}, {l.organisations?.display_name ?? "an organisation"}.{" "}
                  {l.status === "ended" ? `Ended ${l.ended_at ? date(l.ended_at) : ""}` : `Ends ${l.ends_at ? date(l.ends_at) : ""}`}. {partyLabel(l.end_party)}.
                </li>
              ))}
            </ul>
          </>
        ) : null}
      </section>

      <section className="card admin-create" aria-labelledby="inv-h">
        <h2 id="inv-h">Invite an author or publisher</h2>
        <p className="muted">Create the organisation first under Organisations. Then invite its owner here.</p>
        <form className="admin-form" action={staffInvite}>
          <fieldset disabled={!can}>
            <legend className="admin-vh">Invitation</legend>
            <label htmlFor="si-org">Organisation</label>
            <select id="si-org" name="org" required defaultValue="">
              <option value="" disabled>
                Choose an organisation
              </option>
              {(rowsOf(orgs, "admin_gated_authors_orgs") as { id: string; display_name: string; is_demo: boolean }[]).map((o) => (
                <option key={o.id} value={o.id}>
                  {o.display_name}
                  {o.is_demo ? " (demo)" : ""}
                </option>
              ))}
            </select>
            <label htmlFor="si-email">Email address</label>
            <input id="si-email" name="email" type="email" maxLength={254} required autoComplete="off" />
            <label htmlFor="si-role">Role</label>
            <select id="si-role" name="role" defaultValue="owner">
              {ORG_ROLES.map((r) => (
                <option key={r} value={r}>
                  {ORG_ROLE_LABELS[r]}
                </option>
              ))}
            </select>
            <button type="submit" className="btn">
              Send invitation
            </button>
          </fieldset>
        </form>
        {!can ? <p className="admin-note">Only owners and editors send invitations.</p> : null}
        {inviteRows.length > 0 ? (
          <>
            <h3>Open invitations</h3>
            <ul className="studio-plain">
              {inviteRows.map((i) => (
                <li key={i.id}>
                  {i.email} to {i.organisations?.display_name ?? "an organisation"} as {i.role}, sent {date(i.created_at)}, open until {date(i.expires_at)}.
                </li>
              ))}
            </ul>
          </>
        ) : null}
      </section>

      <section className="card admin-create" aria-labelledby="bio-h">
        <h2 id="bio-h">Bios waiting for approval</h2>
        {bioRows.length === 0 ? <p className="muted">None.</p> : null}
        {bioRows.map((b) => {
          const flags = bioReviewFlags(b.bio_draft ?? "", bioClaimFlags(b.bio_draft ?? ""));
          return (
            <article key={b.author_id} className="studio-sub">
              <h3>
                {b.display_name} <span className="muted small">{b.organisation_name ?? ""}</span>
              </h3>
              <p className="studio-bio">{b.bio_draft}</p>
              {flags.length > 0 ? (
                <p className="admin-notice admin-notice-error">Flagged: {flags.join(", ")}. Approving needs a reason, which is logged.</p>
              ) : null}
              <form className="admin-form" action={reviewBio}>
                <fieldset disabled={!can}>
                  <legend className="admin-vh">Decision for {b.display_name}</legend>
                  <input type="hidden" name="author" value={b.author_id} />
                  <label htmlFor={`br-${b.author_id}`}>Reason {flags.length > 0 ? "(needed)" : "(needed to reject)"}</label>
                  <input id={`br-${b.author_id}`} name="reason" maxLength={500} />
                  <div className="studio-row-actions">
                    <button type="submit" name="decision" value="approve" className="btn">
                      Approve
                    </button>
                    <button type="submit" name="decision" value="reject" className="btn secondary">
                      Ask for changes
                    </button>
                  </div>
                </fieldset>
              </form>
            </article>
          );
        })}
      </section>

      <section className="card admin-create" aria-labelledby="up-h">
        <h2 id="up-h">Signed licence uploads to check</h2>
        {uploadRows.length === 0 ? <p className="muted">None.</p> : null}
        {uploadRows.map((u) => (
          <article key={u.id} className="studio-sub">
            <h3>
              {u.books?.title ?? "Book"} <code>{u.ref}</code>
            </h3>
            <p>
              {u.organisations?.display_name}. Signed by {u.signer_name} ({u.signer_capacity}) on {date(u.signed_at)}, on licence version {u.text_version}.{" "}
              {LICENCE_STATUS_LABELS.pending_verification}.
            </p>
            <p>
              <a href={`/files/open?path=${encodeURIComponent(u.signed_document_path)}`}>Open the signed copy</a>
            </p>
            <form className="admin-form" action={verifyLicence}>
              <fieldset disabled={!can}>
                <legend className="admin-vh">Decision for {u.ref}</legend>
                <input type="hidden" name="licence" value={u.id} />
                <label htmlFor={`lv-${u.id}`}>Reason</label>
                <input id={`lv-${u.id}`} name="reason" maxLength={500} required />
                <div className="studio-row-actions">
                  <button type="submit" name="decision" value="accept" className="btn" disabled={!approved}>
                    Accept
                  </button>
                  <button type="submit" name="decision" value="reject" className="btn secondary">
                    Reject
                  </button>
                </div>
              </fieldset>
            </form>
          </article>
        ))}
      </section>
    </div>
  );
}
