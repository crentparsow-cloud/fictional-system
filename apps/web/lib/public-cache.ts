import { publicCache, TTL } from "@/lib/cache-headers";
import { DEFAULT_LOCALE, localeFromAcceptLanguage } from "@/lib/locale";

/**
 * Edge caching for public marketing pages (PR-02).
 *
 * The root layout reads headers() for the tenant, so Next renders every page
 * on request and sends "private, no-cache, no-store". The proxy adds a public
 * header to a short list of marketing pages, and only when the response
 * cannot be personal:
 *
 * - GET or HEAD only.
 * - The request carries no session cookie (marketplace or tenant), so the
 *   page was drawn signed out. A signed-in request gets no header and is never
 *   stored. A signed-in visitor may be served the stored signed-out page,
 *   which holds nothing personal: the header island asks /api/session itself.
 * - The response sets no cookie.
 * - None of the listed pages counts a view on the server, so a copy served
 *   from the edge loses no count.
 *
 * The browser keeps nothing (max-age=0). The edge keeps a copy for five
 * minutes and may serve a stale one for a day while it fetches a new one.
 * Vercel's cache key includes the host, so a tenant page is never served on
 * another host.
 * - A page and its RSC payload never share a copy: Next sends every RSC and
 *   prefetch request with an _rsc parameter hashed from the router headers,
 *   so each variant has its own address at the edge. (Next strips those
 *   headers and the parameter before the proxy runs, so the checks below on
 *   them only matter where they are visible, such as in tests.)
 * - Only a request whose language is the default (en-GB). Next replaces any
 *   Vary the proxy sets, so the edge cannot keep one copy per language; an
 *   en-US render is never stored, though an en-US visitor may be served the
 *   stored en-GB page.
 * - A tenant home (RX2-4) only when the page will draw the tenant's own
 *   catalogue. The page falls back to "No workbooks yet" when the catalogue
 *   cannot be read, to "unavailable" when the site cannot, and to a 404 for a
 *   suspended site, all with status 200 or after the status is sent, so the
 *   header cannot be decided from the path alone. The page streams (there is
 *   a loading state), so it cannot set a header itself once it knows. The
 *   proxy therefore asks the same database function the page reads,
 *   tenant_catalogue, before it adds the header, and adds it only when that
 *   answers in time with at least one title. An error, a timeout, an empty
 *   list or a site that is not active leaves Next's private, no-store.
 */
export const PUBLIC_PAGE_CACHE = publicCache({ browser: 0, edge: 300, stale: TTL.day });

/**
 * PR-02 fix (11 December 2026): on a page rendered per request, Next replaces
 * any Cache-Control the proxy sets with "private, no-cache, no-store", so the
 * header above never reached Vercel and every visit missed the cache. Vercel's
 * CDN reads Vercel-CDN-Cache-Control first, Next leaves it alone, and Vercel
 * does not pass it on to the browser or to any other cache. The browser still
 * gets Next's no-store, so nothing is kept on the visitor's device.
 */
export const PUBLIC_PAGE_EDGE_CACHE = `max-age=300, stale-while-revalidate=${TTL.day}`;


/** Marketplace pages that are the same for every signed-out visitor on a host. */
const MARKETPLACE_PAGES = [/^\/$/, /^\/pricing$/, /^\/help$/, /^\/help\/[a-z0-9-]+$/, /^\/organisations$/, /^\/authors$/, /^\/book-clubs$/, /^\/newsletter$/, /^\/publish$/, /^\/library$/];

/** On a white-label host: the tenant's home page only (served signed out by the proxy). */
const TENANT_PAGES = [/^\/$/];

/** Cookie names that mean a session may be present. */
const SESSION_COOKIE = /^(__Host-akana-auth|__Host-akana-tenant-session|sb-)/;

export interface CacheCheck {
  method: string;
  path: string;
  kind: "marketplace" | "white_label";
  cookieNames: readonly string[];
  /** The request's own headers (RSC, prefetch, Accept-Language). */
  headers: { get(name: string): string | null };
  /** The query string, with its leading "?" or empty. */
  search: string;
  /** True when the response sets a cookie. */
  setsCookie: boolean;
}

export type PublicCacheHeaders = { "Cache-Control": string; "Vercel-CDN-Cache-Control": string };

/** The headers to add, or null to leave Next's private, no-store in place. */
export function publicCacheHeaders(c: CacheCheck): PublicCacheHeaders | null {
  if (c.method !== "GET" && c.method !== "HEAD") return null;
  if (c.setsCookie) return null;
  if (c.headers.get("rsc") || c.headers.get("next-router-prefetch") || c.headers.get("next-router-state-tree") || c.headers.get("purpose") === "prefetch") return null;
  if (/[?&]_rsc=/.test(c.search)) return null;
  if (localeFromAcceptLanguage(c.headers.get("accept-language")) !== DEFAULT_LOCALE) return null;
  if (c.cookieNames.some((n) => SESSION_COOKIE.test(n))) return null;
  const pages = c.kind === "white_label" ? TENANT_PAGES : MARKETPLACE_PAGES;
  if (!pages.some((p) => p.test(c.path))) return null;
  return { "Cache-Control": PUBLIC_PAGE_CACHE, "Vercel-CDN-Cache-Control": PUBLIC_PAGE_EDGE_CACHE };
}

/** What the tenant home will draw, as far as the proxy can tell before it renders. */
export type TenantHomeState = "ok" | "empty" | "unavailable";

export interface TenantHomeDeps {
  supabaseUrl?: string;
  publishableKey?: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

/** Time allowed for the check before the page goes out uncached. */
export const TENANT_HOME_CHECK_MS = 1_000;

/**
 * RX2-4: reads public.tenant_catalogue (the function the home page draws,
 * which returns nothing for a site that is not active), one row only.
 * Never throws: anything but a list with a title in it is not "ok".
 */
export async function tenantHomeState(tenantId: string, deps: TenantHomeDeps = {}): Promise<TenantHomeState> {
  const url = deps.supabaseUrl ?? process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = deps.publishableKey ?? process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key || !/^[0-9a-f-]{36}$/i.test(tenantId)) return "unavailable";
  const doFetch = deps.fetchImpl ?? fetch;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), deps.timeoutMs ?? TENANT_HOME_CHECK_MS);
  try {
    const res = await doFetch(`${url.replace(/\/$/, "")}/rest/v1/rpc/tenant_catalogue?select=workbook_id&limit=1`, {
      method: "POST",
      headers: { apikey: key, accept: "application/json", "content-type": "application/json" },
      body: JSON.stringify({ p_tenant: tenantId.toLowerCase() }),
      signal: controller.signal,
      cache: "no-store",
    });
    if (!res.ok) return "unavailable";
    const rows: unknown = await res.json();
    if (!Array.isArray(rows)) return "unavailable";
    return rows.length > 0 ? "ok" : "empty";
  } catch {
    return "unavailable";
  } finally {
    clearTimeout(timer);
  }
}

/** Only a tenant home that will draw its catalogue may be stored at the edge. */
export function tenantHomeCacheable(state: TenantHomeState): boolean {
  return state === "ok";
}
