import { NextResponse, type NextRequest } from "next/server";
import { countingOptedOut } from "@/lib/funnel";
import { clientIp } from "@/lib/leads";
import { eventAllowed } from "@/lib/limits";
import { PAGE_VIEW_BODY_MAX_BYTES, parsePageViewBody, utmBucket } from "@/lib/page-views";
import { readBoundedJson } from "@/lib/request-body";
import { createAdminClient } from "@/lib/supabase/admin";

/**
 * POST /api/count/page { page, source, utm } counts one view of a public
 * page (PR-14) through public.record_page_view (0082). The body is exactly
 * those three keys, from lib/page-views.ts, read with a hard byte cap.
 * Nothing about the visitor is read or stored: no address, no hash, no
 * user. The opt-out cookie, Global Privacy Control and Do Not Track stop
 * the count. Always 204 for a good body, so the page learns nothing about
 * whether counting is on.
 *
 * RX2-3 (migration 0084): record_page_view is the service role's only, so
 * the per-address limit here cannot be stepped round by calling it through
 * the Data API, and a utm tag outside the fixed list is counted as "other".
 */
export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const H = { "Cache-Control": "no-store" } as const;

export async function POST(request: NextRequest) {
  const site = request.headers.get("sec-fetch-site");
  if (site && site !== "same-origin") return new NextResponse(null, { status: 403, headers: H });
  if (!eventAllowed("event", clientIp(request.headers))) return new NextResponse(null, { status: 429, headers: { ...H, "Retry-After": "600" } });
  const read = await readBoundedJson(request, PAGE_VIEW_BODY_MAX_BYTES);
  if (!read.ok) return new NextResponse(null, { status: read.status, headers: H });
  const body = parsePageViewBody(read.value);
  if (!body) return new NextResponse(null, { status: 400, headers: H });
  if (!countingOptedOut(request.headers, request.cookies)) {
    try {
      const admin = createAdminClient();
      const { error } = await admin.rpc("record_page_view", { p_page: body.page, p_source: body.source, p_utm: utmBucket(body.utm) || null });
      if (error) console.error("page_view_failed", error.code ?? "");
    } catch {
      console.error("page_view_failed", "client");
    }
  }
  return new NextResponse(null, { status: 204, headers: H });
}
