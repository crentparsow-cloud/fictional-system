/**
 * Reading a request body with a hard byte cap (review AS-01).
 *
 * request.json() and request.text() read whatever the client sends, up to the
 * platform limit, and JSON.parse then builds all of it. A route calls this
 * instead, after it has checked who is asking:
 *
 *   1. A Content-Length over the cap is refused before a byte is read.
 *   2. The body is read in chunks and the read stops as soon as it passes
 *      the cap, whatever the header said (or if it said nothing).
 *   3. The text is parsed inside a try, so bad JSON is a 400, never a throw.
 *
 * isBoundedJson checks a parsed value without recursion: depth and the
 * number of values are bounded, and only plain JSON shapes pass (strings,
 * finite numbers, booleans, null, arrays, plain objects). It replaces the
 * recursive z.lazy schema the answers route used.
 *
 * Pure apart from the Request it reads, so it can be tested without Next.
 */

/** For a form-sized body: a handful of short fields. Checkout, events, unsubscribe and partner replies. */
export const SMALL_BODY_MAX_BYTES = 8 * 1024;

/**
 * For signed webhooks (Stripe, Resend). Their events are a few kilobytes;
 * this leaves a wide margin and still stops a body the size of the platform cap.
 */
export const WEBHOOK_BODY_MAX_BYTES = 1024 * 1024;

export type BodyRead<T> = { ok: true; value: T } | { ok: false; status: 400 | 413; error: "invalid_json" | "too_large" | "invalid_body" };

/** Content-Length as a number, or null when it is missing or not a plain count. */
function declaredLength(headers: Headers): number | null {
  const raw = headers.get("content-length");
  if (raw === null || !/^\d{1,15}$/.test(raw.trim())) return null;
  return Number(raw.trim());
}

/** The body as text, or a refusal once it passes maxBytes. */
export async function readBoundedText(request: Request, maxBytes: number): Promise<BodyRead<string>> {
  const declared = declaredLength(request.headers);
  if (declared !== null && declared > maxBytes) return { ok: false, status: 413, error: "too_large" };
  const body = request.body;
  if (!body) return { ok: true, value: "" };
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => undefined);
        return { ok: false, status: 413, error: "too_large" };
      }
      chunks.push(value);
    }
  } catch {
    return { ok: false, status: 400, error: "invalid_body" };
  }
  const all = new Uint8Array(total);
  let at = 0;
  for (const c of chunks) {
    all.set(c, at);
    at += c.byteLength;
  }
  try {
    return { ok: true, value: new TextDecoder("utf-8", { fatal: true }).decode(all) };
  } catch {
    return { ok: false, status: 400, error: "invalid_body" };
  }
}

/** The body parsed as JSON, read with readBoundedText. */
export async function readBoundedJson(request: Request, maxBytes: number): Promise<BodyRead<unknown>> {
  const text = await readBoundedText(request, maxBytes);
  if (!text.ok) return text;
  try {
    return { ok: true, value: JSON.parse(text.value) as unknown };
  } catch {
    return { ok: false, status: 400, error: "invalid_json" };
  }
}

/** The body as form data (urlencoded or multipart), read with readBoundedText. */
export async function readBoundedForm(request: Request, maxBytes: number): Promise<BodyRead<FormData>> {
  const text = await readBoundedText(request, maxBytes);
  if (!text.ok) return text;
  try {
    const type = request.headers.get("content-type") ?? "";
    return { ok: true, value: await new Response(text.value, { headers: { "content-type": type } }).formData() };
  } catch {
    return { ok: false, status: 400, error: "invalid_body" };
  }
}

export interface JsonBounds {
  /** Deepest nesting of arrays and objects. The top value is depth 0. */
  maxDepth: number;
  /** Most values in total, containers included. */
  maxNodes: number;
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  if (v === null || typeof v !== "object" || Array.isArray(v)) return false;
  const proto = Object.getPrototypeOf(v) as unknown;
  return proto === Object.prototype || proto === null;
}

/**
 * True when value is plain JSON within the bounds. Iterative: a deeply
 * nested value cannot exhaust the stack, and the walk stops at the first
 * value past either bound.
 */
export function isBoundedJson(value: unknown, bounds: JsonBounds): boolean {
  const stack: { v: unknown; depth: number }[] = [{ v: value, depth: 0 }];
  let nodes = 0;
  while (stack.length > 0) {
    const { v, depth } = stack.pop()!;
    nodes += 1;
    if (nodes > bounds.maxNodes) return false;
    if (v === null || typeof v === "string" || typeof v === "boolean") continue;
    if (typeof v === "number") {
      if (!Number.isFinite(v)) return false;
      continue;
    }
    if (Array.isArray(v)) {
      if (depth >= bounds.maxDepth) return false;
      for (const item of v) stack.push({ v: item, depth: depth + 1 });
      continue;
    }
    if (isPlainObject(v)) {
      if (depth >= bounds.maxDepth) return false;
      for (const k of Object.keys(v)) stack.push({ v: v[k], depth: depth + 1 });
      continue;
    }
    return false;
  }
  return true;
}
