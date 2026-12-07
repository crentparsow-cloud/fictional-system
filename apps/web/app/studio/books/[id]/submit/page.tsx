import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { SubmissionForm } from "@/components/studio/SubmissionForm";
import { StudioNotice } from "@/components/studio/StudioBits";
import { isUuid, roleCan, SUBMISSION_FILE_KINDS, SUBMISSION_ROUTES, withOrg } from "@/lib/studio";
import { requireStudio } from "@/lib/studio-server";
import { createUserClient } from "@/lib/supabase/server";
import { rowsOf } from "@/lib/query";

export const metadata: Metadata = { title: "Submit a workbook", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

type Params = Promise<{ id: string }>;
type Search = Promise<Record<string, string | string[] | undefined>>;

/**
 * Submit a workbook (F-037). Route one: upload the manuscript and any
 * existing workbook to private storage with a short brief. Route two: ask
 * Akana to develop it, then get a quote and pay a deposit. Both create a
 * Draft workbook and a submission the review team picks up.
 */
export default async function SubmitPage({ params, searchParams }: { params: Params; searchParams: Search }) {
  const { id } = await params;
  const sp = await searchParams;
  if (!isUuid(id)) notFound();
  const base = await requireStudio(`/studio/books/${id}/submit`, sp.org);
  const supabase = await createUserClient();
  const [{ data: book }, genres] = await Promise.all([
    supabase.from("books").select("id, org_id, title, genre_id").eq("id", id).maybeSingle(),
    supabase.from("genres").select("id, name").order("name"),
  ]);
  const org = book ? base.orgs.find((o) => o.id === book.org_id) : undefined;
  if (!book || !org || !roleCan(org.role).writeWorkbooks) notFound();

  return (
    <div className="admin-page studio-page">
      <p className="admin-back">
        <Link href={withOrg(`/studio/books/${id}`, org.id, base.multi)}>Back to {book.title as string}</Link>
      </p>
      <h1>Submit a workbook</h1>
      <StudioNotice code={sp.notice} />
      <p className="muted">
        Your manuscript stays private: only your organisation and Akana staff can open it, there are no public links, and it is never used to train AI.
      </p>

      <SubmissionForm
        orgId={org.id}
        bookId={id}
        bookTitle={book.title as string}
        genreId={(book.genre_id as string | null) ?? null}
        genres={rowsOf(genres, "studio_books_id_submit_genres") as { id: string; name: string }[]}
        routes={(Object.keys(SUBMISSION_ROUTES) as (keyof typeof SUBMISSION_ROUTES)[]).map((k) => ({ key: k, label: SUBMISSION_ROUTES[k].label, help: SUBMISSION_ROUTES[k].help }))}
        fileKinds={Object.entries(SUBMISSION_FILE_KINDS).map(([k, v]) => ({ key: k, label: v }))}
      />
    </div>
  );
}
