"use client";

import { useActionState } from "react";
import { saveBook } from "@/app/studio/actions";
import { ErrorSummary, FieldError } from "@/components/forms/FormBits";
import { INITIAL_FORM_STATE } from "@/lib/form-state";

export type GenreOption = { id: string; name: string };
export type ImprintOption = { id: string; name: string };

export interface BookValues {
  id: string;
  title: string;
  subtitle: string | null;
  series: string | null;
  series_number: number | null;
  edition: string | null;
  language: string;
  isbns: string[];
  asin: string | null;
  publisher: string | null;
  imprint_id: string | null;
  year: number | null;
  genre_id: string | null;
  rights_status: string;
  store_links: Record<string, string>;
  cover_rights: boolean;
  kdp_select: boolean | null;
}

const LABELS: Record<string, string> = { title: "Title", isbns: "ISBNs", store_link: "Link to buy the book", year: "Year published", series_number: "Number in the series" };

/**
 * The book record form (F-035), for a new book or an existing one. PR-06: a
 * problem comes back with everything typed still in place, a summary at the
 * top that takes focus and a message beside the field.
 */
export function BookForm({
  orgId,
  genres,
  imprints,
  book,
  disabled = false,
  showPublisher = true,
  canSetPublicDomain = false,
}: {
  orgId: string;
  genres: GenreOption[];
  imprints: ImprintOption[];
  book?: BookValues;
  disabled?: boolean;
  showPublisher?: boolean;
  /** Akana editors and owners only (0078, AC-01). Everyone else sees the choice only once Akana has made it. */
  canSetPublicDomain?: boolean;
}) {
  const [state, action, pending] = useActionState(saveBook, INITIAL_FORM_STATE);
  const id = book ? `b-${book.id.slice(0, 8)}` : "b-new";
  const sent = state.status === "error" ? state.values : null;
  const errors = state.status === "error" ? state.fieldErrors : {};
  /** What the field shows: what was sent last time, else the saved book. */
  const v = (name: string, saved: string | number | null | undefined) => (sent ? (sent[name] ?? "") : (saved ?? ""));
  const err = (name: string) => ({
    "aria-invalid": errors[name] ? (true as const) : undefined,
    "aria-describedby": errors[name] ? `${id}-${name}-error` : undefined,
  });
  const kdpSaved = book?.kdp_select === true ? "yes" : book?.kdp_select === false ? "no" : "";
  const kdp = sent ? (sent.kdp_select ?? "") : kdpSaved;
  return (
    <form className="admin-form" action={action} noValidate key={state.attempt}>
      <ErrorSummary state={state} prefix={id} labels={LABELS} />
      <fieldset disabled={disabled}>
        <legend className="admin-vh">{book ? "Edit book" : "New book"}</legend>
        <input type="hidden" name="org" value={orgId} />
        {book ? <input type="hidden" name="book" value={book.id} /> : null}
        <label htmlFor={`${id}-title`}>Title</label>
        <input id={`${id}-title`} name="title" maxLength={300} required defaultValue={v("title", book?.title)} {...err("title")} />
        <FieldError prefix={id} name="title" error={errors.title} />
        <label htmlFor={`${id}-sub`}>Subtitle</label>
        <input id={`${id}-sub`} name="subtitle" maxLength={300} defaultValue={v("subtitle", book?.subtitle)} />
        <label htmlFor={`${id}-series`}>Series</label>
        <input id={`${id}-series`} name="series" maxLength={200} defaultValue={v("series", book?.series)} />
        <label htmlFor={`${id}-series_number`}>Number in the series</label>
        <input id={`${id}-series_number`} name="series_number" inputMode="decimal" maxLength={6} defaultValue={v("series_number", book?.series_number)} {...err("series_number")} />
        <FieldError prefix={id} name="series_number" error={errors.series_number} />
        <label htmlFor={`${id}-ed`}>Edition</label>
        <input id={`${id}-ed`} name="edition" maxLength={100} placeholder="First edition" defaultValue={v("edition", book?.edition)} />
        <label htmlFor={`${id}-year`}>Year published</label>
        <input id={`${id}-year`} name="year" inputMode="numeric" maxLength={4} defaultValue={v("year", book?.year)} {...err("year")} />
        <FieldError prefix={id} name="year" error={errors.year} />
        <label htmlFor={`${id}-lang`}>Language code</label>
        <input id={`${id}-lang`} name="language" maxLength={5} defaultValue={v("language", book?.language ?? "en")} />
        <label htmlFor={`${id}-genre`}>Genre</label>
        <select id={`${id}-genre`} name="genre" defaultValue={v("genre", book?.genre_id)}>
          <option value="">Choose a genre</option>
          {genres.map((g) => (
            <option key={g.id} value={g.id}>
              {g.name}
            </option>
          ))}
        </select>
        <label htmlFor={`${id}-isbns`}>ISBNs, separated by commas</label>
        <input id={`${id}-isbns`} name="isbns" maxLength={200} defaultValue={v("isbns", (book?.isbns ?? []).join(", "))} {...err("isbns")} />
        <FieldError prefix={id} name="isbns" error={errors.isbns} />
        <label htmlFor={`${id}-asin`}>ASIN (Kindle)</label>
        <input id={`${id}-asin`} name="asin" maxLength={10} defaultValue={v("asin", book?.asin)} />
        {showPublisher ? (
          <>
            <label htmlFor={`${id}-pub`}>Publisher</label>
            <input id={`${id}-pub`} name="publisher" maxLength={200} defaultValue={v("publisher", book?.publisher)} />
            {imprints.length > 0 ? (
              <>
                <label htmlFor={`${id}-imp`}>Imprint</label>
                <select id={`${id}-imp`} name="imprint" defaultValue={v("imprint", book?.imprint_id)}>
                  <option value="">None</option>
                  {imprints.map((i) => (
                    <option key={i.id} value={i.id}>
                      {i.name}
                    </option>
                  ))}
                </select>
              </>
            ) : null}
          </>
        ) : null}
        <label htmlFor={`${id}-store_link`}>Link to buy the book</label>
        <input id={`${id}-store_link`} name="store_link" type="url" maxLength={500} placeholder="https://" defaultValue={v("store_link", book?.store_links?.default)} {...err("store_link")} />
        <FieldError prefix={id} name="store_link" error={errors.store_link} />
        <label htmlFor={`${id}-rights`}>Rights</label>
        <select id={`${id}-rights`} name="rights_status" defaultValue={v("rights_status", book?.rights_status ?? "own_work")}>
          <option value="own_work">I wrote it and hold the rights</option>
          <option value="licensed">We hold the rights under a publishing contract</option>
          {canSetPublicDomain || book?.rights_status === "public_domain" ? (
            <option value="public_domain">{canSetPublicDomain ? "Public domain" : "Public domain (set by Akana)"}</option>
          ) : null}
        </select>
        {canSetPublicDomain ? null : <p className="muted small">If the book is in the public domain, tell Akana. We check it and mark the book for you.</p>}
        <fieldset className="studio-radios">
          <legend>Is the ebook enrolled in KDP Select?</legend>
          <label className="check">
            <input type="radio" name="kdp_select" value="no" defaultChecked={kdp === "no"} />
            <span>No</span>
          </label>
          <label className="check">
            <input type="radio" name="kdp_select" value="yes" defaultChecked={kdp === "yes"} />
            <span>Yes. Akana will check the workbook does not clash with KDP Select exclusivity.</span>
          </label>
        </fieldset>
        <label className="check">
          <input type="checkbox" name="cover_rights" value="yes" defaultChecked={sent ? sent.cover_rights === "yes" : (book?.cover_rights ?? false)} />
          <span>We may show the book cover. I hold the rights or have permission.</span>
        </label>
        <button type="submit" className="btn" disabled={pending}>
          {pending ? "Saving" : book ? "Save book" : "Add book"}
        </button>
      </fieldset>
    </form>
  );
}
