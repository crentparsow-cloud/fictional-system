import "server-only";
import { createUserClient } from "@/lib/supabase/server";
import { ratesFromRow, type PublicRates, type RatesRow } from "@/lib/royalty-rates";

/** The rates in force, read through public.royalty_rates (0079). Null, quietly, when they cannot be read. */
export async function loadPublicRates(): Promise<PublicRates | null> {
  try {
    const supabase = await createUserClient();
    const { data, error } = await supabase.rpc("royalty_rates");
    if (error) throw new Error(error.code ?? "unknown");
    const row = (Array.isArray(data) ? data[0] : data) as RatesRow | null;
    return ratesFromRow(row);
  } catch (err) {
    console.error("publish: royalty rates read failed", err instanceof Error ? err.message : "unknown");
    return null;
  }
}
