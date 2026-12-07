import { redirect } from "next/navigation";
import { moneyRedirect } from "@/lib/studio-money";

type Search = Promise<Record<string, string | string[] | undefined>>;

/** PR-13: earnings is now part of /studio/money. Kept so old links and bookmarks still land. */
export default async function StudioEarningsRedirect({ searchParams }: { searchParams: Search }) {
  redirect(moneyRedirect(await searchParams, null));
}
