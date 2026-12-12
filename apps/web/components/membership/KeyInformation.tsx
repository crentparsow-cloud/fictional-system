import type { KeyInformationRow } from "@/lib/membership-schedule";

/**
 * The key information block (DMCC Act 2024 Sch 23 Part 1), shared by every
 * subscription join path: JoinLastStep on the Akana site, the membership
 * join on a branded site and the Group plan order form. The rows come from
 * lib/membership-schedule.ts (keyInformationRows) or lib/org-payment-ack.ts,
 * shown together in one block apart from other text, with no extra click.
 * No hooks, so it renders on the server or the client.
 */
export function KeyInformation({ id, rows }: { id: string; rows: readonly KeyInformationRow[] }) {
  return (
    <section className="key-information" aria-labelledby={id}>
      <h4 id={id}>Key information</h4>
      <dl>
        {rows.map((r) => (
          <div key={r.label}>
            <dt>{r.label}</dt>
            <dd>{r.value}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
