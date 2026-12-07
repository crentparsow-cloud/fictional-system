import { NextResponse, type NextRequest } from "next/server";
import { isTenantSiteInternalPath, proxyRequestHeaders, resolveRequestTenant, routeDecision, tenantSignInEnabled, tenantSiteRoute } from "@/lib/tenant-resolve";
import { refreshSession, stripSessionCookies } from "@/lib/supabase/proxy";
import { publicCacheHeaders, tenantHomeCacheable, tenantHomeState } from "@/lib/public-cache";

/**
 * PR-02: a public cache header on signed-out marketing pages only (lib/public-cache.ts).
 * RX2-4: on a tenant host the header also needs the page's own data to be
 * there, so a fault, an empty catalogue or a closed site is never stored.
 */
async function withEdgeCache(
  request: NextRequest,
  response: NextResponse,
  kind: "marketplace" | "white_label",
  cookieNames: readonly string[],
  tenantId?: string,
): Promise<NextResponse> {
  const add = publicCacheHeaders({
    method: request.method,
    path: request.nextUrl.pathname,
    kind,
    cookieNames,
    headers: request.headers,
    search: request.nextUrl.search,
    setsCookie: response.headers.has("set-cookie") || response.cookies.getAll().length > 0,
  });
  if (!add) return response;
  if (kind === "white_label" && !(tenantId && tenantHomeCacheable(await tenantHomeState(tenantId)))) return response;
  for (const [k, v] of Object.entries(add)) response.headers.set(k, v);
  return response;
}

/**
 * Host to tenant resolution (F-066) and session refresh (F-132).
 *
 * Reads the request host, works out which tenant it belongs to and passes
 * that down as headers. Admin, studio and console routes are only ever
 * served on the Akana apex. A white-label host gets its tenant site and
 * Akana's locked pages, nothing else (lib/tenant-resolve.ts tenantSiteRoute). Then the Supabase session is refreshed so Server
 * Components always see a live user, with the cookies kept __Host- scoped.
 *
 * The lookup is the config map by default and tenant_domains when
 * TENANT_DB_LOOKUP=1 (lib/tenant-resolve.ts, docs/TENANT_RESOLUTION.md).
 * Sign-in and the adults-only gate are decided in the (reader) layout, which
 * can read the profile; the proxy only refreshes.
 *
 * Session scope (F-133): the refresh also checks that the session belongs
 * on this host. A tenant-scoped session is removed on the marketplace; on a
 * tenant host only that tenant's own scoped session is let through, and only
 * to the reader routes. docs/TENANT_SIGN_IN.md.
 */
export async function proxy(request: NextRequest) {
  // Read before any session cookie is stripped from the request.
  const cookieNames = request.cookies.getAll().map((c) => c.name);
  const host = request.headers.get("host") ?? "";
  const tenant = await resolveRequestTenant(host);
  const path = request.nextUrl.pathname;

  // Unknown host: never fall through to the marketplace. Staff paths on a tenant host: 404.
  if (routeDecision(tenant, path) === "not_found" || !tenant) {
    return new NextResponse("Not found", { status: 404 });
  }

  // Only the proxy may set x-akana-* headers. Anything the client sent with that prefix is dropped (L4).
  const headers = proxyRequestHeaders(request.headers, tenant, path + request.nextUrl.search);

  // A white-label host serves the tenant site and Akana's locked pages only
  // (F-068, F-069). With reader sign-in on for the tenant (F-133) it also
  // serves the reader routes, and only those ever see a session.
  if (tenant.kind === "white_label") {
    const signIn = await tenantSignInEnabled(tenant);
    const site = tenantSiteRoute(path, { signIn });
    if (site.action === "not_found") return new NextResponse("Not found", { status: 404 });
    // Nothing about sign-in is passed down as a header. The pages work out the
    // tenant, the host and the switch from the Host again (lib/tenant-reader.ts, L4).
    const url = site.action === "rewrite" ? request.nextUrl.clone() : undefined;
    if (url && site.action === "rewrite") url.pathname = site.to;
    if (site.session) {
      const { response } = await refreshSession(request, headers, { kind: "white_label", tenantId: tenant.id }, url);
      return response;
    }
    // The catalogue and the locked pages never see a session.
    stripSessionCookies(request, headers);
    const plain = url ? NextResponse.rewrite(url, { request: { headers } }) : NextResponse.next({ request: { headers } });
    return withEdgeCache(request, plain, "white_label", cookieNames, tenant.id ?? undefined);
  }
  // The tenant site's own pages exist only behind that rewrite.
  if (isTenantSiteInternalPath(path)) return new NextResponse("Not found", { status: 404 });

  const { response } = await refreshSession(request, headers, { kind: "marketplace", tenantId: tenant.id });
  return withEdgeCache(request, response, "marketplace", cookieNames);
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|icons/|fonts/|manifest.webmanifest).*)"],
};
