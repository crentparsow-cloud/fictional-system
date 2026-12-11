import { randomBytes } from "node:crypto";
import { hashWithSalt } from "@/lib/leads";

/**
 * Wrong sign-in codes on the Akana site (review AS-02, migrations 0078 and 0084).
 *
 * Supabase checks the code in the sign-in email, but every server-side
 * check shares the host's IPs, so Supabase's own limit per IP cannot tell
 * one person from another. The app counts each try in the database before
 * it asks Supabase.
 *
 * The address the code is for comes from a cookie the browser holds, which
 * anyone can set to any address. So the count is bound to the request for
 * the code (0084): asking for a code gives the browser a random token in a
 * second cookie, and the database keeps a salted hash of it with the
 * window. A try counts, and reaches Supabase, only when it carries that
 * token. Someone who did not ask for the code cannot spend its five tries.
 *
 *   public.signin_code_window_for(email_hash, request_hash)       a new code was sent: five fresh tries
 *   public.signin_code_try_for(email_hash, request_hash, ip_hash) one try; false for another request,
 *                                                                 after five, or 20 an hour from one IP
 *   public.signin_code_passed_for(email_hash, request_hash)       the right code: the count goes
 *
 * Keys are salted hashes, never the address, the token or the IP. A try is
 * allowed only on a plain yes from the database. Anything else (an error,
 * no answer, no salt, no token) refuses it, and the reader sees the same
 * message as for a wrong code. With no service client at all (a developer
 * without the key) the check is skipped outside production, as the link
 * limit is.
 */
type Rpc = { rpc: (fn: string, args?: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { code?: string } | null }> };

export interface CodeLimitDeps {
  client: Rpc | null;
  /** Null when no salt can be used (lib/limits.ts signinSalt). */
  salt: string | null;
  /** Defaults to true in production. */
  failClosed?: boolean;
}

/** The token given to the browser that asked for a code. 32 random bytes. */
export function newCodeRequestToken(): string {
  return randomBytes(32).toString("base64url");
}

const TOKEN = /^[A-Za-z0-9_-]{43}$/;

export function codeEmailKey(email: string, salt: string): string {
  return hashWithSalt(`signin_code_email:${email.trim().toLowerCase()}`, salt);
}

export function codeRequestKey(token: string, salt: string): string | null {
  return TOKEN.test(token) ? hashWithSalt(`signin_code_request:${token}`, salt) : null;
}

export function codeIpKey(ip: string, salt: string): string | null {
  const v = ip.trim().toLowerCase();
  if (!v || v === "unknown") return null;
  return hashWithSalt(`signin_code_ip:${v}`, salt);
}

/** May this try go to Supabase? Counted when the answer is yes. */
export async function signinCodeTryAllowed(email: string, requestToken: string | null | undefined, ip: string, deps: CodeLimitDeps): Promise<boolean> {
  const failClosed = deps.failClosed ?? process.env.NODE_ENV === "production";
  if (deps.salt === null) return false;
  const request = requestToken ? codeRequestKey(requestToken, deps.salt) : null;
  if (!request) return false;
  if (!deps.client) {
    if (failClosed) console.error("signin_code_limit_unavailable", "no_client");
    return !failClosed;
  }
  try {
    const { data, error } = await deps.client.rpc("signin_code_try_for", {
      p_email_hash: codeEmailKey(email, deps.salt),
      p_request_hash: request,
      p_ip_hash: codeIpKey(ip, deps.salt),
    });
    if (error) {
      console.error("signin_code_limit_unavailable", error.code ?? "");
      return false;
    }
    return data === true;
  } catch (e) {
    console.error("signin_code_limit_unavailable", e instanceof Error ? e.name : "unknown");
    return false;
  }
}

/** A new code went out to the browser holding requestToken: five fresh tries. Best effort. */
export async function signinCodeWindow(email: string, requestToken: string, deps: CodeLimitDeps): Promise<void> {
  if (!deps.client || deps.salt === null) return;
  const request = codeRequestKey(requestToken, deps.salt);
  if (!request) return;
  try {
    const { error } = await deps.client.rpc("signin_code_window_for", { p_email_hash: codeEmailKey(email, deps.salt), p_request_hash: request });
    if (error) console.error("signin_code_window_failed", error.code ?? "");
  } catch (e) {
    console.error("signin_code_window_failed", e instanceof Error ? e.name : "unknown");
  }
}

/** The right code: the count goes. Best effort. */
export async function signinCodePassed(email: string, requestToken: string, deps: CodeLimitDeps): Promise<void> {
  if (!deps.client || deps.salt === null) return;
  const request = codeRequestKey(requestToken, deps.salt);
  if (!request) return;
  try {
    const { error } = await deps.client.rpc("signin_code_passed_for", { p_email_hash: codeEmailKey(email, deps.salt), p_request_hash: request });
    if (error) console.error("signin_code_passed_failed", error.code ?? "");
  } catch (e) {
    console.error("signin_code_passed_failed", e instanceof Error ? e.name : "unknown");
  }
}
