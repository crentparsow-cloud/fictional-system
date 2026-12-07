/**
 * PR-06: one shape for a form that keeps what was typed. A server action used
 * with useActionState returns this on a problem: a summary sentence, a message
 * beside each field that needs one, and the values sent, so the form draws
 * itself again filled in. On success the action redirects and never returns.
 * No server imports, so the client bundle stays small.
 */
export type FormValues = Record<string, string>;

export type FormState =
  | { status: "idle"; attempt: number }
  | { status: "error"; attempt: number; message: string; fieldErrors: Record<string, string>; values: FormValues };

export const INITIAL_FORM_STATE: FormState = { status: "idle", attempt: 0 };

/** The summary line at the top when fields need fixing. */
export const FIX_FIELDS_MESSAGE = "Please check the answers marked below.";

/** Keys never echoed back to the page, whatever the form sends. */
const NEVER_ECHO = /^(\$ACTION|password|token|card)/i;

/** Every short text value the form sent, so the page can fill itself in again. Files and long values are left out. */
export function formValues(formData: FormData, max = 4000): FormValues {
  const out: FormValues = {};
  for (const [k, v] of formData.entries()) {
    if (typeof v !== "string" || NEVER_ECHO.test(k)) continue;
    out[k] = v.slice(0, max);
  }
  return out;
}

export function formError(prev: FormState, formData: FormData, message: string, fieldErrors: Record<string, string> = {}): FormState {
  return { status: "error", attempt: prev.attempt + 1, message, fieldErrors, values: formValues(formData) };
}

/** The error state for field problems, or null when there are none. */
export function fieldProblems(prev: FormState, formData: FormData, fieldErrors: Record<string, string>): FormState | null {
  return Object.keys(fieldErrors).length ? formError(prev, formData, FIX_FIELDS_MESSAGE, fieldErrors) : null;
}

/** What a field shows: the value sent last time and its message, if any. */
export function fieldView(state: FormState, name: string): { value: string | undefined; error: string | undefined } {
  if (state.status !== "error") return { value: undefined, error: undefined };
  return { value: state.values[name], error: state.fieldErrors[name] };
}
