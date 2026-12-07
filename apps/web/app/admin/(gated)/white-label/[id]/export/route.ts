import { NextResponse, type NextRequest } from "next/server";
import { exportFileName } from "@/lib/admin/tenant-offboarding";
import { createUserClient } from "@/lib/supabase/server";

/**
 * GET /admin/white-label/<id>/export: the tenant's catalogue, domains and
 * reader list as JSON, for its owner (AC-08). The database decides who may
 * (0080 public.staff_tenant_export: platform owners with a second factor)
 * and audits each download. No answers or progress are in it. No-store.
 */
export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const NO_STORE = { "Cache-Control": "no-store" } as const;

export async function GET(_req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  if (!UUID.test(id)) return NextResponse.json({ error: "invalid" }, { status: 400, headers: NO_STORE });
  const supabase = await createUserClient();
  const { data: claims } = await supabase.auth.getClaims();
  if (!claims?.claims?.sub) return NextResponse.json({ error: "sign_in" }, { status: 401, headers: NO_STORE });
  const { data, error } = await supabase.rpc("staff_tenant_export", { p_tenant: id });
  if (error) {
    const status = error.code === "42501" ? 403 : error.code === "P0002" ? 404 : 500;
    return NextResponse.json({ error: status === 403 ? "denied" : status === 404 ? "not_found" : "failed" }, { status, headers: NO_STORE });
  }
  const slug = typeof (data as { tenant?: { slug?: unknown } })?.tenant?.slug === "string" ? (data as { tenant: { slug: string } }).tenant.slug : "tenant";
  return new NextResponse(JSON.stringify(data, null, 2), {
    status: 200,
    headers: {
      ...NO_STORE,
      "Content-Type": "application/json; charset=utf-8",
      "Content-Disposition": `attachment; filename="${exportFileName(slug, new Date())}"`,
      "X-Content-Type-Options": "nosniff",
    },
  });
}
