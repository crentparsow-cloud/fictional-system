import type { Metadata } from "next";
import { OrgSwitcher, StudioNotice } from "@/components/studio/StudioBits";
import { roleCan } from "@/lib/studio";
import { requireStudio } from "@/lib/studio-server";
import { createUserClient } from "@/lib/supabase/server";
import { BioForm, ProfileForm } from "@/components/studio/ProfileForms";
import { rowsOf } from "@/lib/query";

export const metadata: Metadata = { title: "Profile", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

type Search = Promise<Record<string, string | string[] | undefined>>;

interface AuthorRow {
  id: string;
  code: string | null;
  display_name: string;
  legal_name: string | null;
  bio: string | null;
  bio_draft: string | null;
  bio_status: string;
  bio_flags: { phrase?: string }[];
  country: string | null;
  website: string | null;
  links: string[];
  spelling: string;
  photo_rights_confirmed_at: string | null;
  is_me: boolean;
  can_edit: boolean;
}

const BIO_STATUS: Record<string, string> = {
  none: "No bio sent yet.",
  pending: "Waiting for the Akana team to approve it.",
  approved: "Approved. This is the bio readers see.",
  rejected: "The team asked for changes. Edit it and send it again.",
};

/**
 * Author profile (F-034). Pen name and legal name are held apart: the legal
 * name is for contracts and statements and never shows publicly. The bio
 * runs the claim-word check and goes to staff before it is public.
 */
export default async function ProfilePage({ searchParams }: { searchParams: Search }) {
  const sp = await searchParams;
  const ctx = await requireStudio("/studio/profile", sp.org);
  const supabase = await createUserClient();
  const { data, error } = await supabase.rpc("studio_authors", { p_org: ctx.org.id });
  if (error) console.error("studio_authors_failed", error.code ?? "");
  const rows = rowsOf({ data, error }, "studio_profile") as AuthorRow[];
  const can = roleCan(ctx.org.role);
  // Your own profile; a sole author's organisation has just the one.
  const me = rows.find((r) => r.is_me) ?? (ctx.org.kind === "individual" && can.writeBooks ? rows[0] : undefined);
  const editable = me ? me.can_edit : can.writeBooks;

  return (
    <div className="admin-page studio-page">
      <OrgSwitcher ctx={ctx} path="/studio/profile" />
      <h1>Your profile</h1>
      <StudioNotice code={sp.notice} />

      {error ? (
        <p className="admin-notice admin-notice-error" role="alert">
          Your profile could not be read just now. Nothing is lost. Reload the page in a minute.
        </p>
      ) : !me && !can.writeBooks ? (
        <p className="admin-note">Your organisation keeps your author profile. Ask an owner or editor to add you to the roster and invite you to it.</p>
      ) : (
        <>
          <section className="card admin-create" aria-labelledby="p-h">
            <h2 id="p-h">Names and links</h2>
            <ProfileForm
              orgId={ctx.org.id}
              editable={editable}
              me={
                me
                  ? { id: me.id, display_name: me.display_name, legal_name: me.legal_name, country: me.country, website: me.website, links: me.links ?? [], spelling: me.spelling, photo_rights: Boolean(me.photo_rights_confirmed_at) }
                  : null
              }
            />
          </section>

          {me ? (
            <section className="card admin-create" aria-labelledby="b-h">
              <h2 id="b-h">Short bio</h2>
              <p className="muted">{BIO_STATUS[me.bio_status] ?? ""}</p>
              {me.bio_status === "pending" && me.bio_flags.length > 0 ? (
                <div className="admin-note">
                  <p>These points were flagged for the team. Bios cannot promise health results or guaranteed outcomes, and they follow our house style.</p>
                  <ul>
                    {me.bio_flags.map((f, i) => (
                      <li key={i}>{f.phrase}</li>
                    ))}
                  </ul>
                </div>
              ) : null}
              <BioForm orgId={ctx.org.id} authorId={me.id} bio={me.bio_draft ?? me.bio ?? ""} editable={me.can_edit} />
            </section>
          ) : (
            <p className="admin-note">Save your names first. Then you can write your bio.</p>
          )}
        </>
      )}
    </div>
  );
}
