"use client";

import { useActionState } from "react";
import { saveProfile, submitBio } from "@/app/studio/actions";
import { ErrorSummary, FieldError, fieldProps } from "@/components/forms/FormBits";
import { fieldView, INITIAL_FORM_STATE } from "@/lib/form-state";

export interface ProfileValues {
  id: string;
  display_name: string;
  legal_name: string | null;
  country: string | null;
  website: string | null;
  links: string[];
  spelling: string;
  photo_rights: boolean;
}

const PROFILE_LABELS: Record<string, string> = { display_name: "Pen name", country: "Country code", website: "Website", links: "Other links" };

/** PR-06: the Studio profile form keeps what was typed and says which answer needs fixing. */
export function ProfileForm({ orgId, me, editable }: { orgId: string; me: ProfileValues | null; editable: boolean }) {
  const [state, action, pending] = useActionState(saveProfile, INITIAL_FORM_STATE);
  const f = (n: string) => fieldView(state, n);
  const sent = state.status === "error";
  const v = (n: string, saved: string | null | undefined) => (sent ? (f(n).value ?? "") : (saved ?? ""));
  const p = "p";
  return (
    <form className="admin-form" action={action} noValidate key={state.attempt}>
      <ErrorSummary state={state} prefix={p} labels={PROFILE_LABELS} />
      <fieldset disabled={!editable}>
        <legend className="admin-vh">Profile</legend>
        <input type="hidden" name="org" value={orgId} />
        {me ? <input type="hidden" name="author" value={me.id} /> : null}
        <label htmlFor={`${p}-display_name`}>Name readers see (pen name)</label>
        <input {...fieldProps(p, "display_name", f("display_name").error)} maxLength={120} required defaultValue={v("display_name", me?.display_name)} />
        <FieldError prefix={p} name="display_name" error={f("display_name").error} />
        <label htmlFor={`${p}-legal_name`}>Legal name</label>
        <input id={`${p}-legal_name`} name="legal_name" maxLength={200} defaultValue={v("legal_name", me?.legal_name)} aria-describedby="p-legal-h" />
        <p id="p-legal-h" className="muted small">
          For contracts and statements only. Never shown to readers.
        </p>
        <label htmlFor={`${p}-country`}>Country code</label>
        <input {...fieldProps(p, "country", f("country").error)} maxLength={2} placeholder="GB" defaultValue={v("country", me?.country)} autoCapitalize="characters" />
        <FieldError prefix={p} name="country" error={f("country").error} />
        <label htmlFor={`${p}-website`}>Website</label>
        <input {...fieldProps(p, "website", f("website").error)} type="url" maxLength={300} placeholder="https://" defaultValue={v("website", me?.website)} />
        <FieldError prefix={p} name="website" error={f("website").error} />
        <label htmlFor={`${p}-links`}>Other links, one per line (up to five)</label>
        <textarea {...fieldProps(p, "links", f("links").error)} rows={3} defaultValue={v("links", (me?.links ?? []).join("\n"))} />
        <FieldError prefix={p} name="links" error={f("links").error} />
        <label htmlFor={`${p}-spelling`}>Spelling in your workbooks</label>
        <select id={`${p}-spelling`} name="spelling" defaultValue={v("spelling", me?.spelling ?? "en-GB")}>
          <option value="en-GB">British English</option>
          <option value="en-US">American English</option>
        </select>
        <label className="check">
          <input type="checkbox" name="photo_rights" value="yes" defaultChecked={sent ? f("photo_rights").value === "yes" : Boolean(me?.photo_rights)} />
          <span>I hold the rights to the author photo I send, or have permission to use it.</span>
        </label>
        <button type="submit" className="btn" disabled={pending}>
          {pending ? "Saving" : "Save"}
        </button>
      </fieldset>
    </form>
  );
}

/** PR-06: a refused bio comes back in the box, ready to edit. */
export function BioForm({ orgId, authorId, bio, editable }: { orgId: string; authorId: string; bio: string; editable: boolean }) {
  const [state, action, pending] = useActionState(submitBio, INITIAL_FORM_STATE);
  const f = fieldView(state, "bio");
  const p = "b";
  return (
    <form className="admin-form" action={action} noValidate key={state.attempt}>
      <ErrorSummary state={state} prefix={p} labels={{ bio: "Bio" }} />
      <fieldset disabled={!editable}>
        <legend className="admin-vh">Bio</legend>
        <input type="hidden" name="org" value={orgId} />
        <input type="hidden" name="author" value={authorId} />
        <label htmlFor={`${p}-bio`}>Bio, up to 1,200 characters</label>
        <textarea {...fieldProps(p, "bio", f.error)} rows={6} maxLength={1200} required defaultValue={state.status === "error" ? (f.value ?? "") : bio} />
        <FieldError prefix={p} name="bio" error={f.error} />
        <p className="muted small">
          Write about you and your work in the third person, such as &quot;Sam writes about habits&quot;. Use 40 to 700 characters, plain punctuation with no
          dashes, and UK spelling. Leave out claims that a book cures, treats or guarantees anything.
        </p>
        <button type="submit" className="btn" disabled={pending}>
          {pending ? "Sending" : "Send for approval"}
        </button>
      </fieldset>
    </form>
  );
}
