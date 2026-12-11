"use client";

import { useActionState } from "react";
import { createSubmission } from "@/app/studio/actions";
import { PrivateFileUpload } from "@/components/files/PrivateFileUpload";
import { ErrorSummary, FieldError, fieldProps } from "@/components/forms/FormBits";
import { fieldView, INITIAL_FORM_STATE } from "@/lib/form-state";

const LABELS: Record<string, string> = { route: "How you would like to work", genre: "Genre", brief: "Brief", file_path: "File" };

/**
 * Submit a workbook (F-037). PR-06: a problem keeps the brief and every other
 * answer, puts a summary at the top that takes focus, and a message beside
 * each field. An uploaded file has to be chosen again after a problem.
 */
export function SubmissionForm({
  orgId,
  bookId,
  bookTitle,
  genreId,
  genres,
  routes,
  fileKinds,
}: {
  orgId: string;
  bookId: string;
  bookTitle: string;
  genreId: string | null;
  genres: { id: string; name: string }[];
  routes: { key: string; label: string; help: string }[];
  fileKinds: { key: string; label: string }[];
}) {
  const [state, action, pending] = useActionState(createSubmission, INITIAL_FORM_STATE);
  const f = (n: string) => fieldView(state, n);
  const p = "s";
  const route = f("route").value ?? "upload";
  return (
    <form className="admin-form studio-wide" action={action} noValidate key={state.attempt}>
      <ErrorSummary state={state} prefix={p} labels={LABELS} />
      <input type="hidden" name="org" value={orgId} />
      <input type="hidden" name="book" value={bookId} />
      <fieldset className="studio-radios" aria-describedby={f("route").error ? `${p}-route-error` : undefined}>
        <legend id={`${p}-route`} tabIndex={-1}>
          How would you like to work?
        </legend>
        {routes.map((r) => (
          <label key={r.key} className="check">
            <input type="radio" name="route" value={r.key} defaultChecked={r.key === route} />
            <span>
              <strong>{r.label}.</strong> {r.help}
            </span>
          </label>
        ))}
        <FieldError prefix={p} name="route" error={f("route").error} />
      </fieldset>
      <label htmlFor={`${p}-title`}>Working title for the workbook</label>
      <input id={`${p}-title`} name="title" maxLength={200} placeholder={bookTitle} defaultValue={f("title").value ?? ""} />
      <label htmlFor={`${p}-genre`}>Genre</label>
      <select {...fieldProps(p, "genre", f("genre").error)} defaultValue={f("genre").value ?? genreId ?? ""}>
        <option value="" disabled>
          Choose a genre
        </option>
        {genres.map((g) => (
          <option key={g.id} value={g.id}>
            {g.name}
          </option>
        ))}
      </select>
      <FieldError prefix={p} name="genre" error={f("genre").error} />
      <label htmlFor={`${p}-brief`}>A short brief</label>
      <textarea
        {...fieldProps(p, "brief", f("brief").error)}
        aria-describedby={f("brief").error ? `${p}-brief-h ${p}-brief-error` : `${p}-brief-h`}
        rows={6}
        maxLength={4000}
        defaultValue={f("brief").value ?? ""}
      />
      <p id={`${p}-brief-h`} className="muted small">
        Who the workbook is for, how long it should run, and anything we should know about the book.
      </p>
      <FieldError prefix={p} name="brief" error={f("brief").error} />
      <label htmlFor={`${p}-kind`}>What are you uploading?</label>
      <select id={`${p}-kind`} name="file_kind" defaultValue={f("file_kind").value ?? "manuscript"}>
        {fileKinds.map((k) => (
          <option key={k.key} value={k.key}>
            {k.label}
          </option>
        ))}
      </select>
      <div id={`${p}-file_path`} tabIndex={-1}>
        <PrivateFileUpload orgId={orgId} kind="manuscripts" inputName="file_path" label="File (needed for the upload route)" />
      </div>
      <FieldError prefix={p} name="file_path" error={f("file_path").error} />
      <p className="muted small">You can add more files to the submission afterwards.</p>
      <button type="submit" className="btn" disabled={pending}>
        {pending ? "Sending" : "Submit"}
      </button>
    </form>
  );
}
