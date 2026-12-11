import { rateLabel } from "@/lib/money/format";

/**
 * The author rates in force (MO-01), as the Publish page states them. The
 * figures come from public.royalty_rates (migration 0079), which reads the
 * same royalty_config row the ledger pays from. No percentage is written in
 * copy: when the rates cannot be read the page says how the share works and
 * gives no figure.
 */
export interface PublicRates {
  sale: number;
  ownLink: number;
  pool: number;
  provisional: boolean;
}

export interface RatesRow {
  sale_rate_author: number | string | null;
  sale_rate_author_link: number | string | null;
  pool_share_author: number | string | null;
  is_placeholder: boolean | null;
}

const rate = (v: unknown): number | null => {
  const n = Number(v);
  return v !== null && v !== "" && Number.isFinite(n) && n > 0 && n <= 1 ? n : null;
};

/** The row from public.royalty_rates, or null when any figure is missing or out of range. */
export function ratesFromRow(row: RatesRow | null | undefined): PublicRates | null {
  if (!row) return null;
  const sale = rate(row.sale_rate_author);
  const ownLink = rate(row.sale_rate_author_link);
  const pool = rate(row.pool_share_author);
  if (sale === null || ownLink === null || pool === null) return null;
  return { sale, ownLink, pool, provisional: row.is_placeholder !== false };
}

export interface PayCopy {
  heading: string;
  lines: { strong: string; rest: string }[];
  note: string | null;
}

/** The Publish page's pay section, from the rates in force. */
export function publishPayCopy(rates: PublicRates | null): PayCopy {
  if (!rates) {
    return {
      heading: "A share of every sale, more when your readers come from you",
      lines: [
        { strong: "A share of net receipts", rest: " on every single sale." },
        { strong: "A larger share", rest: " on sales that come through your own link." },
        { strong: "A share of the membership pool", rest: ", shared between authors by reading activity." },
      ],
      note: "We confirm the figures with you in writing.",
    };
  }
  return {
    heading: "A share of every sale, more when your readers come from you",
    lines: [
      { strong: `${rateLabel(rates.sale)} of net receipts`, rest: " on every single sale." },
      { strong: `${rateLabel(rates.ownLink)} of net receipts`, rest: " on sales that come through your own link." },
      { strong: `${rateLabel(rates.pool)} of the membership pool`, rest: ", shared between authors by reading activity." },
    ],
    note: rates.provisional ? "These figures are provisional until we confirm them." : null,
  };
}
