"use client";

import { useEffect, useRef, type ReactNode } from "react";
import type { FormState } from "@/lib/form-state";

/**
 * PR-06: the error summary at the top of a form. It takes focus each time a
 * send comes back with problems, so a screen reader hears it and a keyboard
 * user starts from it, and it links to each field that needs fixing.
 */
export function ErrorSummary({ state, prefix, labels }: { state: FormState; prefix: string; labels: Record<string, string> }) {
  const ref = useRef<HTMLDivElement>(null);
  const attempt = state.attempt;
  const failed = state.status === "error";
  useEffect(() => {
    if (failed) ref.current?.focus();
  }, [attempt, failed]);
  if (state.status !== "error") return null;
  const fields = Object.keys(state.fieldErrors);
  return (
    <div ref={ref} className="admin-notice admin-notice-error form-summary" role="alert" tabIndex={-1} aria-labelledby={`${prefix}-summary`}>
      <p id={`${prefix}-summary`}>
        <strong>{state.message}</strong>
      </p>
      {fields.length ? (
        <ul>
          {fields.map((f) => (
            <li key={f}>
              <a href={`#${prefix}-${f}`}>
                {labels[f] ? `${labels[f]}: ` : ""}
                {state.fieldErrors[f]}
              </a>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

/** The message beside a field. Its id is what the field's aria-describedby points at. */
export function FieldError({ prefix, name, error }: { prefix: string; name: string; error: string | undefined }) {
  return error ? (
    <p id={`${prefix}-${name}-error`} className="form-error">
      {error}
    </p>
  ) : null;
}

/** id, name and the invalid state for a field, so the summary link and the message line up. */
export function fieldProps(prefix: string, name: string, error: string | undefined) {
  return {
    id: `${prefix}-${name}`,
    name,
    "aria-invalid": error ? (true as const) : undefined,
    "aria-describedby": error ? `${prefix}-${name}-error` : undefined,
  };
}

/** A tick box with its message. */
export function Check({ prefix, name, error, checked, children, required }: { prefix: string; name: string; error?: string; checked?: boolean; children: ReactNode; required?: boolean }) {
  return (
    <div className="check">
      <input {...fieldProps(prefix, name, error)} type="checkbox" value="yes" defaultChecked={checked} required={required} />
      <label htmlFor={`${prefix}-${name}`}>{children}</label>
      <FieldError prefix={prefix} name={name} error={error} />
    </div>
  );
}
