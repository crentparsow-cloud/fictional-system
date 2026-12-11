"use client";

import { useFormStatus } from "react-dom";

/**
 * A submit button that locks while its form is being sent (F-133).
 *
 * A second press of "Email me a code" sent a second code, and the first
 * stopped working. The button is disabled from the first press until the
 * page changes. Without scripts it is an ordinary submit button.
 */
export function PendingButton({ children, pendingLabel }: { children: React.ReactNode; pendingLabel: string }) {
  const { pending } = useFormStatus();
  return (
    <button type="submit" className="btn" disabled={pending} aria-disabled={pending || undefined}>
      {pending ? pendingLabel : children}
    </button>
  );
}
