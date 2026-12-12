import "server-only";
import { marketFor } from "@/lib/markets";
import { MEMBERSHIP_PLAN_POINT, membershipPriceId, type SubscriptionRow } from "@/lib/membership";
import { formatMinor } from "@/lib/membership-email";
import { PAYMENT_ACK } from "@/lib/checkout-consent";
import { trialConfigFrom, TRIAL_CONFIG_KEYS } from "@/lib/membership-trial";
import { checkoutCurrencyFor, isPlaceholder, marketPriceFor, PRICE_LADDER, pricePointFromRow, type PricePoint } from "@/lib/pricing";
import type { SectionRow } from "@/lib/rebuild-workbook";
import { settleOpenCheckouts } from "@/lib/checkout-open";
import { getScopedUser } from "@/lib/session-scope-server";
import { getStripe } from "@/lib/stripe";
import { createAdminClient } from "@/lib/supabase/admin";
import { createAnonClient } from "@/lib/supabase/anon";
import { MARKETPLACE_TENANT_ID } from "@/lib/tenant";
import type { TenantCheckoutDeps, ReaderHoldings } from "@/lib/tenant-checkout-flow";
import { loadTenantGates, tenantRequest } from "@/lib/tenant-reader";
import { getTenantSite, tenantListing } from "@/lib/tenant-site";

/**
 * The effects behind lib/tenant-checkout-flow.ts, and the reads the tenant
 * pages need about what a reader has bought (fix plan 2, batch 6).
 *
 * Who reads what with which client:
 *   anon      the switch (public.tenant_checkout_enabled), the site, the
 *             listing, workbook facts, the trial lengths: public facts
 *   reader    the gates, through the reader's tenant-scoped session (0073)
 *   service   the consent (record and link), the pending purchase, what the
 *             reader holds, the reader's market and subscriptions, and the
 *             paid sections of a title the reader holds. Always for the user
 *             the central scope check verified (lib/session-scope-server.ts)
 *             and the tenant the Host resolved to, never for an id from the
 *             browser. tenant_reader itself is granted nothing new.
 */

/** The deployment switch. Blank means no tenant host sells anything, whatever the flag says. */
export function tenantCheckoutConfigured(): boolean {
  return process.env.TENANT_CHECKOUT === "1";
}

/** Is checkout open on this tenant's site? Off, unknown or unreachable is "no". */
export async function tenantCheckoutOpen(tenantId: string | null | undefined): Promise<boolean> {
  if (!tenantCheckoutConfigured() || !tenantId) return false;
  try {
    const { data, error } = await createAnonClient().rpc("tenant_checkout_enabled", { p_tenant: tenantId });
    return !error && data === true;
  } catch {
    return false;
  }
}

/** What a reader holds for a title this tenant lists (public.tenant_checkout_reader_state, 0083). Null when it could not be read. */
export async function tenantReaderHoldings(userId: string, tenantId: string, workbookId: string): Promise<ReaderHoldings | null> {
  try {
    const { data, error } = await createAdminClient().rpc("tenant_checkout_reader_state", { p_user: userId, p_tenant: tenantId, p_workbook: workbookId });
    if (error) return null;
    const row = (Array.isArray(data) ? data[0] : data) as { listed?: boolean; opens?: boolean; owns?: boolean } | null | undefined;
    if (!row) return null;
    return { listed: row.listed === true, opens: row.opens === true, owns: row.owns === true };
  } catch {
    return null;
  }
}

/**
 * Every section of a pinned version, for a reader the caller has checked
 * holds the title (tenantReaderHoldings opens) on a tenant with checkout
 * open. The tenant session's own read opens only the free part (0073).
 */
export async function paidSectionsFor(versionId: string): Promise<SectionRow[] | null> {
  try {
    const { data, error } = await createAdminClient().from("workbook_sections").select("kind, unit_number, body, free").eq("version_id", versionId);
    if (error) return null;
    return (data ?? []) as SectionRow[];
  } catch {
    return null;
  }
}

export interface TenantPurchaseLine {
  id: string;
  kind: "workbook" | "membership";
  workbookId: string | null;
  status: "paid" | "refunded";
  currency: string;
  amountMinor: number;
  paidAt: string | null;
}

/** The reader's purchases made on this site, newest first. Paid and refunded only. Null when they could not be read. */
export async function tenantPurchases(userId: string, tenantId: string): Promise<TenantPurchaseLine[] | null> {
  try {
    const { data, error } = await createAdminClient()
      .from("purchases")
      .select("id, kind, workbook_id, status, currency, amount_minor, paid_at")
      .eq("user_id", userId)
      .eq("sale_tenant_id", tenantId)
      .in("status", ["paid", "refunded"])
      .order("created_at", { ascending: false })
      .limit(100);
    if (error) return null;
    return ((data ?? []) as { id: string; kind: "workbook" | "membership"; workbook_id: string | null; status: "paid" | "refunded"; currency: string; amount_minor: number; paid_at: string | null }[]).map((r) => ({
      id: r.id,
      kind: r.kind,
      workbookId: r.workbook_id,
      status: r.status,
      currency: r.currency,
      amountMinor: r.amount_minor,
      paidAt: r.paid_at,
    }));
  } catch {
    return null;
  }
}

/** The reader's market, from the country on the account (service role: a tenant session cannot read profiles). */
async function readerMarket(userId: string) {
  const { data } = await createAdminClient().from("profiles").select("country").eq("user_id", userId).maybeSingle();
  return marketFor((data as { country?: string | null } | null)?.country ?? null);
}

async function pricePoint(id: string): Promise<PricePoint | null> {
  const { data, error } = await createAdminClient().from("price_points").select("id, kind, amounts, stripe_price_id, active").eq("id", id).maybeSingle();
  if (error || !data) return null;
  return pricePointFromRow(data as { id: string; kind: string; amounts: unknown; stripe_price_id: string | null; active: boolean });
}

/** The real effects. Each refuses (null, false) rather than throws. */
export function tenantCheckoutDeps(): TenantCheckoutDeps {
  return {
    async request() {
      const req = await tenantRequest();
      return req ? { tenantId: req.tenantId, host: req.host, signIn: req.signIn } : null;
    },
    checkoutOpen: tenantCheckoutOpen,
    async scopedUser() {
      const scoped = await getScopedUser();
      if (!scoped) return null;
      const factors = (scoped.user as { factors?: { status?: string }[] }).factors ?? [];
      return {
        userId: scoped.user.id,
        email: scoped.user.email ?? null,
        claims: scoped.claims,
        scope: scoped.scope,
        tenantId: scoped.tenantId,
        twoStep: factors.some((f) => f.status === "verified"),
      };
    },
    async siteName(tenantId) {
      const site = await getTenantSite().catch(() => null);
      return site && site.id === tenantId ? site.name : null;
    },
    async gates() {
      const scoped = await getScopedUser();
      if (!scoped) return null;
      return loadTenantGates(scoped.supabase);
    },
    async listing(tenantId, slug) {
      const card = await tenantListing(tenantId, slug).catch(() => null);
      return card ? { workbookId: card.workbookId, code: card.code, slug: card.slug, isDemo: card.isDemo, pricePointId: card.pricePointId } : null;
    },
    async workbookFacts(workbookId) {
      const { data, error } = await createAnonClient().from("workbooks").select("tenant_id, status, is_demo, genre_id, themes(shelf_id)").eq("id", workbookId).maybeSingle();
      if (error || !data) return null;
      const row = data as unknown as { tenant_id: string; status: string; is_demo: boolean; genre_id: string | null; themes: { shelf_id: string | null } | null };
      return { tenantId: row.tenant_id, status: row.status, isDemo: row.is_demo, genreId: row.genre_id, shelfId: row.themes?.shelf_id ?? null };
    },
    holdings: tenantReaderHoldings,
    async workbookPrice(pricePointId, userId) {
      try {
        const [point, market] = await Promise.all([pricePoint(pricePointId), readerMarket(userId)]);
        if (!point || !point.active) return null;
        return marketPriceFor({ pricePointId: point.id, isDemo: false }, market, { [point.id]: point });
      } catch {
        return null;
      }
    },
    async recordConsent(i) {
      try {
        const { data, error } = await createAdminClient().rpc("record_tenant_checkout_consent", {
          p_user: i.userId,
          p_tenant: i.tenantId,
          p_kind: i.kind,
          p_version: i.version,
          p_workbook: i.workbookId,
          p_plan: i.plan,
        });
        if (error) {
          console.error("tenant_checkout_consent_failed", error.code ?? "");
          return error.code === "AKC29" ? "busy" : null;
        }
        const id = Number(data);
        return Number.isSafeInteger(id) && id > 0 ? id : null;
      } catch {
        return null;
      }
    },
    async linkConsent(i) {
      try {
        const { data, error } = await createAdminClient().rpc("link_tenant_checkout_consent", { p_user: i.userId, p_tenant: i.tenantId, p_id: i.id, p_session: i.sessionId });
        if (error) console.error("tenant_checkout_link_failed", error.code ?? "");
        return !error && data === true;
      } catch {
        return false;
      }
    },
    async createSession(params, idempotencyKey) {
      try {
        const s = await getStripe().checkout.sessions.create(params, { idempotencyKey });
        return { id: s.id, url: s.url };
      } catch (err) {
        const code = err instanceof Error && "code" in err ? String((err as { code?: unknown }).code ?? "") : "";
        console.error("tenant_checkout_stripe_refused", { code });
        return null;
      }
    },
    // RX2-5: as the Akana site's checkout (MO-03). A lookup failure never blocks: the webhook refunds a duplicate.
    async settleOpenSessions(i) {
      try {
        const since = new Date(Date.now() - 25 * 3600 * 1000).toISOString();
        const { data, error } = await createAdminClient()
          .from("purchases")
          .select("stripe_checkout_session_id")
          .eq("user_id", i.userId)
          .eq("tenant_id", i.entitlementTenantId)
          .eq("workbook_id", i.workbookId)
          .eq("kind", "workbook")
          .eq("status", "pending")
          .gte("created_at", since);
        if (error) throw new Error(error.code ?? "unknown");
        const ids = ((data ?? []) as { stripe_checkout_session_id: string | null }[]).map((r) => r.stripe_checkout_session_id).filter((x): x is string => Boolean(x));
        if (!ids.length) return "clear";
        const stripe = getStripe();
        return await settleOpenCheckouts({ retrieve: (id) => stripe.checkout.sessions.retrieve(id), expire: (id) => stripe.checkout.sessions.expire(id) }, ids);
      } catch (err) {
        console.error("tenant_checkout_open_sessions_failed", err instanceof Error ? err.message : "unknown");
        return "clear";
      }
    },
    async expireSession(id) {
      try {
        await getStripe().checkout.sessions.expire(id);
      } catch {
        // the session expires on its own within 24 hours
      }
    },
    async insertPurchase(row) {
      try {
        // The database checks the row again and sets the royalty channel (0083).
        const { error } = await createAdminClient().from("purchases").insert({
          user_id: row.userId,
          tenant_id: row.entitlementTenantId,
          sale_tenant_id: row.saleTenantId,
          workbook_id: row.workbookId,
          kind: row.kind,
          price_point_id: row.pricePointId,
          stripe_checkout_session_id: row.sessionId,
          currency: row.currency,
          amount_minor: row.amountMinor,
          status: "pending",
        });
        if (error) console.error("tenant_checkout_purchase_failed", error.code ?? "");
        return !error;
      } catch {
        return false;
      }
    },
    membershipPriceId: (plan) => membershipPriceId(plan),
    async subscriptions(userId) {
      try {
        const { data, error } = await createAdminClient()
          .from("subscriptions")
          .select("status, plan, current_period_end, cancel_at_period_end, ended_at, stripe_customer_id, updated_at")
          .eq("user_id", userId)
          .eq("tenant_id", MARKETPLACE_TENANT_ID);
        return error ? null : ((data ?? []) as SubscriptionRow[]);
      } catch {
        return null;
      }
    },
    async holdsSharedSeat(userId) {
      try {
        const { data, error } = await createAdminClient().from("membership_seats").select("id").eq("member_user_id", userId).eq("tenant_id", MARKETPLACE_TENANT_ID).eq("status", "active").limit(1);
        return error ? null : (data ?? []).length > 0;
      } catch {
        return null;
      }
    },
    async trialConfig() {
      try {
        const { data, error } = await createAnonClient().from("app_config").select("key, value").in("key", Object.values(TRIAL_CONFIG_KEYS));
        return trialConfigFrom(error ? null : ((data ?? []) as { key: string; value: unknown }[]));
      } catch {
        return trialConfigFrom(null);
      }
    },
    async membershipPrice(plan, userId) {
      try {
        const id = MEMBERSHIP_PLAN_POINT[plan];
        const [row, market] = await Promise.all([pricePoint(id), readerMarket(userId)]);
        const point = row && !isPlaceholder(row) ? row : PRICE_LADDER[id];
        const currency = checkoutCurrencyFor(point, market);
        const minor = (point.amounts as Record<string, number | undefined>)[currency];
        const ok = typeof minor === "number" && minor > 0;
        return { currency, renewal: ok ? (formatMinor(minor, currency) ?? null) : null, renewalMinor: ok ? minor : null };
      } catch {
        return null;
      }
    },
    async recordPaymentAck(i) {
      try {
        const { data, error } = await createAdminClient().rpc("record_subscription_payment_ack", {
          p_user: i.userId,
          p_consent: i.consentId,
          p_version: PAYMENT_ACK.version,
          p_plan: i.plan,
          p_amount_minor: i.amountMinor,
          p_currency: i.currency,
          p_interval: i.interval,
          p_wording: i.text,
        });
        if (error || data === null || data === undefined) {
          console.error("tenant_payment_ack_failed", error?.code ?? "no_id");
          return false;
        }
        return true;
      } catch {
        console.error("tenant_payment_ack_failed", "unavailable");
        return false;
      }
    },
    now: () => new Date(),
    marketplaceTenantId: MARKETPLACE_TENANT_ID,
  };
}
