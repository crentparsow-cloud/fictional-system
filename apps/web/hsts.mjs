/**
 * Strict-Transport-Security by host (review AS-05). Plain JavaScript with
 * JSDoc, like csp.mjs, so next.config.ts and a test share it.
 *
 * includeSubDomains and preload commit a whole domain and every name under
 * it to HTTPS, for years, in every browser's built-in list. That is Akana's
 * call for its own domain only. A tenant's own domain (or a tenant subdomain
 * of TENANT_APEX) gets plain HSTS for the host it asked for, and nothing
 * that reaches the tenant's other names.
 *
 * Akana's own hosts come from configuration only: AKANA_HOST and its www
 * name, and the host of NEXT_PUBLIC_SITE_URL. With neither set (local work,
 * previews) every host gets the plain header.
 */

export const HSTS_PLAIN = "max-age=63072000";
export const HSTS_PRELOAD = "max-age=63072000; includeSubDomains; preload";

const HOST = /^[a-z0-9.-]+$/;

/** @param {string | undefined} raw */
function hostOf(raw) {
  const v = (raw ?? "").trim().toLowerCase();
  if (!v) return "";
  try {
    const h = v.includes("://") ? new URL(v).hostname : v.split(":")[0];
    return HOST.test(h ?? "") && !(h ?? "").includes("..") ? (h ?? "") : "";
  } catch {
    return "";
  }
}

/**
 * Akana's own hosts, apex and www.
 * @param {Record<string, string | undefined>} env
 * @returns {string[]}
 */
export function akanaHosts(env = process.env) {
  const out = new Set();
  for (const h of [hostOf(env.AKANA_HOST), hostOf(env.NEXT_PUBLIC_SITE_URL)]) {
    if (!h || h === "localhost" || h === "127.0.0.1" || h.endsWith(".vercel.app")) continue;
    out.add(h.startsWith("www.") ? h.slice(4) : h);
  }
  return [...out].flatMap((h) => [h, `www.${h}`]);
}

/** @param {string} s */
const escapeRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Header rules for next.config.ts: the plain header for every host, then the
 * preload header for Akana's own hosts (a later match for the same key wins).
 * @param {Record<string, string | undefined>} env
 * @returns {{ source: string, has?: { type: "host", value: string }[], headers: { key: string, value: string }[] }[]}
 */
export function hstsHeaderRules(env = process.env) {
  const own = akanaHosts(env);
  /** @type {{ source: string, has?: { type: "host", value: string }[], headers: { key: string, value: string }[] }[]} */
  const rules = [{ source: "/(.*)", headers: [{ key: "Strict-Transport-Security", value: HSTS_PLAIN }] }];
  if (own.length > 0) {
    rules.push({
      source: "/(.*)",
      has: [{ type: "host", value: `^(?:${own.map(escapeRegex).join("|")})$` }],
      headers: [{ key: "Strict-Transport-Security", value: HSTS_PRELOAD }],
    });
  }
  return rules;
}
