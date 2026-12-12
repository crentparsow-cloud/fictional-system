import type { Metadata } from "next";
import Link from "next/link";
import { FEATURE_LABELS, moderationAbilities, type Feature } from "@/lib/admin/moderation";
import { getStaffSession } from "@/lib/staff";
import { createUserClient } from "@/lib/supabase/server";
import { AdminBack } from "../_components/Bits";
import { ModerationConsole } from "./ModerationConsole";

export const metadata: Metadata = { title: "Moderation", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

type LogRow = { id: number; action: string; subject: string; reason_code: string | null; at: string; notified_at: string | null };
type Active = { id: number; feature: Feature; started_at: string };

/**
 * Online safety moderation (0091). Reports come in through the contact form
 * (topic "Report a message or link") and the safeguarding topic; the
 * procedure is docs/compliance/moderation-procedure.md. From here staff find
 * the account, remove a gift message, check-in note, partner reply or
 * certificate link, stop one feature for a sender, and suspend or restore an
 * account. Every step needs a reason, is logged in moderation_actions and the
 * audit log, and the person is emailed with fixed words.
 */
export default async function AdminModerationPage() {
  const staff = await getStaffSession("/admin/moderation");
  const can = moderationAbilities(staff.roles);
  if (!can.moderate) {
    return (
      <div className="admin-page">
        <AdminBack />
        <h1>Moderation</h1>
        <p className="admin-note">Moderation is open to owners, editors and support.</p>
      </div>
    );
  }
  const supabase = await createUserClient();
  const [{ data: log }, { data: active }] = await Promise.all([
    supabase.from("moderation_actions").select("id, action, subject, reason_code, at, notified_at").order("at", { ascending: false }).limit(30),
    supabase.from("account_restrictions").select("id, feature, started_at").is("lifted_at", null).order("started_at", { ascending: false }).limit(50),
  ]);
  const rows = (log ?? []) as LogRow[];
  const open = (active ?? []) as Active[];
  const date = (iso: string) => new Date(iso).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "Europe/London" });

  return (
    <div className="admin-page">
      <AdminBack />
      <h1>Moderation</h1>
      <p className="muted">
        For reports about a gift message, a check-in note or reply, or a certificate link. Follow the <Link href="/admin/support">support inbox</Link> and the
        moderation procedure: look within 2 working days, act at once on anything illegal or dangerous, and tell the person. Every lookup and action is logged
        with your name. Answers are sealed and never appear here.
      </p>
      <ModerationConsole suspend={can.suspend} />

      <section className="card" aria-labelledby="mod-open-h">
        <h2 id="mod-open-h">In place now</h2>
        {open.length === 0 ? <p className="muted">Nothing is stopped or suspended.</p> : null}
        <ul>
          {open.map((x) => (
            <li key={x.id}>
              {FEATURE_LABELS[x.feature] ?? x.feature} since {date(x.started_at)}. Look the account up to restore it.
            </li>
          ))}
        </ul>
      </section>

      <section className="card" aria-labelledby="mod-log-h">
        <h2 id="mod-log-h">Recent actions</h2>
        {rows.length === 0 ? <p className="muted">None yet.</p> : null}
        <ul>
          {rows.map((a) => (
            <li key={a.id}>
              {date(a.at)}: {a.action.replace("_", " ")}, {a.subject.replace("_", " ")}
              {a.reason_code ? `, ${a.reason_code.replace("_", " ")}` : ""}
              {a.notified_at ? ", emailed" : ", not emailed"}
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
