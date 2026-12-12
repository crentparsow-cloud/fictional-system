"use client";

import { useActionState, type ReactNode } from "react";
import { FEATURE_LABELS, REASON_CODES, REASON_LABELS, REMOVE_LABELS, type Feature, type FindResult, type RemoveKind } from "@/lib/admin/moderation";
import { findAccount, liftRestriction, removeMessage, restrictFeature, type ActionState, type FindState } from "./actions";

const INITIAL: ActionState = { status: "idle", attempt: 0, message: "" };
const FIND_INITIAL: FindState = { status: "idle", attempt: 0 };
type Action = (prev: ActionState, fd: FormData) => Promise<ActionState>;

function Result({ state }: { state: ActionState }) {
  if (state.status === "idle") return null;
  return (
    <p key={state.attempt} className={`admin-notice admin-notice-${state.status === "ok" ? "ok" : "error"}`} role={state.status === "ok" ? "status" : "alert"}>
      {state.message}
    </p>
  );
}

/** The reason the person is told, the staff note, the support message id and the confirm box. */
function ReasonFields({ id, withReason = true, confirm }: { id: string; withReason?: boolean; confirm: string }) {
  return (
    <>
      {withReason ? (
        <>
          <label htmlFor={`${id}-code`}>Reason the person is told</label>
          <select id={`${id}-code`} name="reason_code" required defaultValue="">
            <option value="" disabled>
              Choose one
            </option>
            {REASON_CODES.map((c) => (
              <option key={c} value={c}>
                {REASON_LABELS[c]}
              </option>
            ))}
          </select>
          <label htmlFor={`${id}-support`}>Support message id (optional)</label>
          <input id={`${id}-support`} name="support" type="text" maxLength={36} placeholder="From the support inbox" />
        </>
      ) : null}
      <label htmlFor={`${id}-note`}>Staff note (kept in the log, never sent)</label>
      <input id={`${id}-note`} name="note" type="text" minLength={5} maxLength={500} required placeholder="What you saw and why" />
      <div className="check">
        <input id={`${id}-confirm`} name="confirm" type="checkbox" value="yes" required />
        <label htmlFor={`${id}-confirm`}>{confirm}</label>
      </div>
    </>
  );
}

function ActForm({ action, id, label, children }: { action: Action; id: string; label: string; children: ReactNode }) {
  const [state, run, pending] = useActionState(action, INITIAL);
  return (
    <details className="lookup-action">
      <summary>{label}</summary>
      <form action={run} className="admin-form lookup-action-form" autoComplete="off" id={id}>
        {children}
        <button type="submit" className="btn" disabled={pending}>
          {pending ? "Working" : label}
        </button>
        <Result state={state} />
      </form>
    </details>
  );
}

function RemoveForm({ kind, id, label }: { kind: RemoveKind; id: string; label?: string }) {
  return (
    <ActForm action={removeMessage} id={`rm-${id}`} label={label ?? `Remove this ${REMOVE_LABELS[kind].toLowerCase()}`}>
      <input type="hidden" name="kind" value={kind} />
      <input type="hidden" name="id" value={id} />
      <ReasonFields id={`rm-${id}`} confirm="Remove it. The sender is emailed with the reason." />
    </ActForm>
  );
}

function StopForm({ feature, target, suspend }: { feature: Feature; target: string; suspend: boolean }) {
  if (feature === "account" && !suspend) return null;
  const label = feature === "account" ? "Suspend this account" : `Stop: ${FEATURE_LABELS[feature].replace(/ stopped$/, "").toLowerCase()}`;
  return (
    <ActForm action={restrictFeature} id={`st-${feature}-${target}`} label={label}>
      <input type="hidden" name="feature" value={feature} />
      <input type="hidden" name="target" value={target} />
      <ReasonFields
        id={`st-${feature}-${target}`}
        confirm={feature === "account" ? "Suspend it. Sign-in is blocked and the person is emailed." : "Stop it. The person is emailed with the reason."}
      />
    </ActForm>
  );
}

function LiftForm({ id, feature, suspend }: { id: number; feature: Feature; suspend: boolean }) {
  if (feature === "account" && !suspend) return <p className="muted small">Only owners and editors restore an account.</p>;
  return (
    <ActForm action={liftRestriction} id={`lift-${id}`} label={feature === "account" ? "Restore this account" : "Switch it back on"}>
      <input type="hidden" name="restriction" value={String(id)} />
      <ReasonFields id={`lift-${id}`} withReason={false} confirm="Restore it. The person is emailed." />
    </ActForm>
  );
}

const date = (iso: string) => (iso ? new Date(iso).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "Europe/London" }) : "");

export function ModerationConsole({ suspend }: { suspend: boolean }) {
  const [state, run, pending] = useActionState(findAccount, FIND_INITIAL);
  const r = state.status === "done" ? state.result : null;
  return (
    <>
      <form action={run} className="admin-form" autoComplete="off">
        <label htmlFor="mod-query">Email address or report reference</label>
        <input id="mod-query" name="query" type="text" required maxLength={254} placeholder="reader@example.com or gift:… / reply:… / certificate:…" />
        <label htmlFor="mod-reason">Reason for looking</label>
        <input id="mod-reason" name="reason" type="text" required minLength={5} maxLength={500} placeholder="Support message or ticket" />
        <button type="submit" className="btn" disabled={pending}>
          {pending ? "Looking" : "Look up"}
        </button>
      </form>
      {state.status === "error" ? (
        <p className="admin-notice admin-notice-error" role="alert">
          {state.message}
        </p>
      ) : null}
      {r && !r.found ? <p className="admin-note">No account found. The lookup is logged.</p> : null}
      {r && r.found && r.userId ? (
        <section className="card" aria-labelledby="mod-acct-h">
          <h2 id="mod-acct-h">{r.email ?? "Account"}</h2>
          {r.isStaff ? <p className="admin-note">This is a staff account. It cannot be suspended or stopped here.</p> : null}

          <h3>In place now</h3>
          {r.restrictions.length === 0 ? <p className="muted">Nothing is stopped or suspended.</p> : null}
          <ul>
            {r.restrictions.map((x) => (
              <li key={x.id}>
                {FEATURE_LABELS[x.feature]} since {date(x.startedAt)} ({REASON_LABELS[x.reasonCode as keyof typeof REASON_LABELS] ?? x.reasonCode})
                <LiftForm id={x.id} feature={x.feature} suspend={suspend} />
              </li>
            ))}
          </ul>

          <h3>Gift messages this account sent</h3>
          {r.gifts.length === 0 ? <p className="muted">None with a message.</p> : null}
          <ul>
            {r.gifts.map((g) => (
              <li key={g.id}>
                <blockquote>{g.message}</blockquote>
                <p className="muted small">
                  {date(g.createdAt)}, {g.status}, reference gift:{g.id}
                </p>
                <RemoveForm kind="gift_message" id={g.id} />
              </li>
            ))}
          </ul>

          <h3>Check-in partner</h3>
          {!r.partner ? <p className="muted">No check-in partner.</p> : null}
          {r.partner ? (
            <>
              <p>
                Partner {r.partner.partnerName}, {r.partner.status}.
              </p>
              {r.partner.note ? (
                <>
                  <p>Note this account wrote:</p>
                  <blockquote>{r.partner.note}</blockquote>
                  <RemoveForm kind="partner_note" id={r.partner.id} label="Remove this note" />
                </>
              ) : null}
              <p>Replies the partner sent to this account:</p>
              {r.replies.length === 0 ? <p className="muted">None.</p> : null}
              <ul>
                {r.replies.map((x) => (
                  <li key={x.id}>
                    <blockquote>{x.body}</blockquote>
                    <p className="muted small">
                      {date(x.createdAt)}, reference reply:{x.id}
                    </p>
                    <RemoveForm kind="partner_reply" id={x.id} />
                  </li>
                ))}
              </ul>
              {!r.isStaff ? <StopForm feature="partner_reply" target={r.partner.id} suspend={suspend} /> : null}
            </>
          ) : null}

          <h3>Shared certificate links</h3>
          {r.certificates.length === 0 ? <p className="muted">None shared.</p> : null}
          <ul>
            {r.certificates.map((c) => (
              <li key={c.id}>
                Name on it: {c.holderName ?? "none"}, reference certificate:{c.id}
                <RemoveForm kind="certificate_link" id={c.id} label="Turn off this link" />
              </li>
            ))}
          </ul>

          {!r.isStaff ? (
            <>
              <h3>Stop a feature or suspend</h3>
              <StopForm feature="gift_message" target={r.userId} suspend={suspend} />
              <StopForm feature="partner_note" target={r.userId} suspend={suspend} />
              <StopForm feature="account" target={r.userId} suspend={suspend} />
            </>
          ) : null}

          <h3>Recent actions on this account</h3>
          {r.actions.length === 0 ? <p className="muted">None.</p> : null}
          <ul>
            {r.actions.map((a) => (
              <li key={a.id}>
                {date(a.at)}: {a.action.replace("_", " ")}, {a.subject.replace("_", " ")}
                {a.notified ? ", emailed" : ", not emailed"}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </>
  );
}
