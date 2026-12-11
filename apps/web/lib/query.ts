/**
 * PR-07: a failed query is an error, never an empty list. rowsOf returns a
 * response's rows, or throws when the query failed, so the nearest
 * error.tsx shows "could not be loaded" instead of "nothing here yet". Only
 * the error code is logged, never a value.
 */
export class QueryFailed extends Error {
  constructor(readonly tag: string) {
    super(`query failed: ${tag}`);
    this.name = "QueryFailed";
  }
}

export function rowsOf<D>(res: { data: D | null; error?: { code?: string } | null }, tag: string): D | never[] {
  if (res.error) {
    console.error(`${tag}_failed`, res.error.code ?? "");
    throw new QueryFailed(tag);
  }
  return res.data ?? [];
}
