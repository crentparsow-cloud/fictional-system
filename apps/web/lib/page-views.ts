/**
 * PR-14: views of a few public pages, with a coarse source (public.record_page_view, 0082).
 *
 * What is sent: the page's key from PAGE_VIEW_PAGES, a source bucket worked
 * out in the browser from document.referrer, and the utm_source tag from the
 * address, lower case. The referrer itself never leaves the browser: only
 * its bucket does. No address, no visitor hash, no cookie, no user id. The
 * opt-out on /counting, Global Privacy Control and Do Not Track all stop it,
 * as for every other count (lib/funnel.ts). The counts are daily totals.
 */
export const PAGE_VIEW_PAGES = ["home", "pricing", "organisations", "publish", "for_groups", "book_clubs", "gift", "sign_in", "welcome", "terms"] as const;
export type PageViewPage = (typeof PAGE_VIEW_PAGES)[number];

export const PAGE_VIEW_SOURCES = ["direct", "internal", "search", "social", "email", "other"] as const;
export type PageViewSource = (typeof PAGE_VIEW_SOURCES)[number];

const SEARCH = /(^|\.)(google|bing|duckduckgo|yahoo|ecosia|baidu|yandex|startpage|qwant|brave)\.[a-z.]+$|^search\.brave\.com$/;
const SOCIAL = /(^|\.)(facebook|fb|instagram|twitter|x|t|linkedin|lnkd|reddit|tiktok|pinterest|youtube|threads|bsky|mastodon|whatsapp|telegram|substack)\.[a-z.]+$/;
const EMAIL = /(^|\.)(mail\.google|outlook\.live|outlook\.office|mail\.yahoo|mail\.proton|proton|fastmail|icloud)\.[a-z.]+$|^(mail|webmail)\./;

/** The bucket for a referrer. The host is read here and dropped; only the bucket is kept. */
export function referrerBucket(referrer: string | null | undefined, ownHost: string): PageViewSource {
  if (!referrer) return "direct";
  let host: string;
  try {
    host = new URL(referrer).hostname.toLowerCase();
  } catch {
    return "other";
  }
  if (!host) return "direct";
  if (host === ownHost.toLowerCase()) return "internal";
  if (EMAIL.test(host)) return "email";
  if (SEARCH.test(host)) return "search";
  if (SOCIAL.test(host)) return "social";
  return "other";
}

/** utm_source as a short tag: lower case, letters, digits, dot, dash and underscore, 40 at most. Anything else is dropped. */
export function utmTag(value: string | null | undefined): string {
  const v = String(value ?? "").trim().toLowerCase();
  return /^[a-z0-9._-]{1,40}$/.test(v) ? v : "";
}

/**
 * The utm_source tags kept as they are (RX2-3, migration 0084). Any other tag
 * is counted as "other", so a caller cannot add rows without bound. The
 * database applies the same list (app.page_view_utm_sources).
 */
export const PAGE_VIEW_UTM_SOURCES = [
  "newsletter", "email", "google", "bing", "duckduckgo", "facebook", "instagram", "linkedin", "twitter", "x",
  "threads", "bluesky", "mastodon", "reddit", "tiktok", "youtube", "pinterest", "whatsapp", "substack",
  "podcast", "partner", "author", "publisher", "other",
] as const;

/** A tag from the list, "other" for any other tag, "" for none. */
export function utmBucket(tag: string): string {
  if (!tag) return "";
  return (PAGE_VIEW_UTM_SOURCES as readonly string[]).includes(tag) ? tag : "other";
}

/** The largest body /api/count/page reads (three short keys). */
export const PAGE_VIEW_BODY_MAX_BYTES = 200;

export interface PageViewBody {
  page: PageViewPage;
  source: PageViewSource;
  utm: string;
}

/** The only body /api/count/page accepts. Anything else is refused. */
export function parsePageViewBody(body: unknown): PageViewBody | null {
  if (!body || typeof body !== "object" || Array.isArray(body)) return null;
  const o = body as Record<string, unknown>;
  const keys = Object.keys(o);
  if (keys.some((k) => k !== "page" && k !== "source" && k !== "utm")) return null;
  if (!(PAGE_VIEW_PAGES as readonly unknown[]).includes(o.page)) return null;
  if (!(PAGE_VIEW_SOURCES as readonly unknown[]).includes(o.source)) return null;
  const utm = o.utm === undefined || o.utm === null ? "" : typeof o.utm === "string" ? o.utm : null;
  if (utm === null || (utm !== "" && utmTag(utm) !== utm)) return null;
  return { page: o.page as PageViewPage, source: o.source as PageViewSource, utm };
}
