-- 0083 Checkout on tenant hosts (fix plan 2, batch 6). docs/TENANT_CHECKOUT.md.
--
-- A reader signed in on a white-label site (F-133, 0073) may buy a listed
-- workbook, or an Akana membership, without leaving the site. Akana is the
-- seller of record: the Stripe Checkout Session is Akana's, the price comes
-- from the database, and the entitlement is the reader's Akana account
-- entitlement, exactly as for a sale on the Akana site. What is new:
--
--   1. purchases, royalty_receipts and royalty_lines record the site the
--      sale was made on (sale_tenant_id). The receipt and the line take it
--      from the purchase in the database; no caller supplies it.
--   2. A purchase on a tenant site is checked in the database when it is
--      written: an active white-label tenant that Akana sells for, with
--      checkout on, a live title it lists, at the price it lists it at, not
--      a demo title and not a faith title. Its royalty channel is set here too: the author's own-link
--      rate when the title's publisher owns that tenant, otherwise the
--      normal sale rate. The app cannot choose either.
--   3. The tenant_checkout flag. Off everywhere. Changed per tenant only
--      through public.set_tenant_checkout: platform owners, a second factor
--      and a reason, audited, like set_tenant_sign_in (0073). Checkout is
--      on for a tenant only while reader sign-in is on for it as well.
--   4. Three service role functions for the tenant checkout server action:
--      record and link the immediate-access consent for a reader the server
--      has already verified, and what the reader holds for a listed title.
--
-- tenant_reader gains nothing. Every function here is revoked from public
-- (which tenant_reader inherits) and granted by name. The 0073 test block 1
-- checks the catalogue and still passes; the 0083 test checks again.
--
-- Error codes:
--   AKT01  not a tenant Akana sells on, or checkout is off for it
--   AKT02  the title cannot be sold on this site (not listed, not live,
--          demo, faith, or not the workbook's own tenant)
--   AKT03  the account cannot buy on a tenant site (two-step sign-in, or
--          read only while a deletion is pending)
--   AKC01, AKC02, AKC03, AKC29 as in 0019
--
-- Safe to run twice. Works after 0073 in either order of 0073 and 0074 to
-- 0077: it needs 0073's tenant_sign_in_enabled and 0019's consent tables.

-- ---------------------------------------------------------------------------
-- 1. The site a sale was made on
-- ---------------------------------------------------------------------------
alter table public.purchases add column if not exists sale_tenant_id uuid references public.tenants(id);
alter table public.royalty_receipts add column if not exists sale_tenant_id uuid references public.tenants(id);
alter table public.royalty_lines add column if not exists sale_tenant_id uuid references public.tenants(id);
create index if not exists purchases_sale_tenant_idx on public.purchases(sale_tenant_id, user_id) where sale_tenant_id is not null;
create index if not exists royalty_lines_sale_tenant_idx on public.royalty_lines(sale_tenant_id) where sale_tenant_id is not null;

comment on column public.purchases.sale_tenant_id is
  'The white-label site the sale was made on (0083). Null for a sale on the Akana site. tenant_id stays the tenant the entitlement belongs to.';

-- ---------------------------------------------------------------------------
-- 2. The flag and its public read
-- ---------------------------------------------------------------------------
create or replace function app.guard_tenant_checkout_flag() returns trigger
language plpgsql set search_path = '' as $$
begin
  if not ((tg_op <> 'INSERT' and old.key = 'tenant_checkout') or (tg_op <> 'DELETE' and new.key = 'tenant_checkout')) then
    if tg_op = 'DELETE' then return old; end if;
    return new;
  end if;
  if coalesce(current_setting('akana.tenant_checkout_switch', true), '') <> 'on' then
    raise exception 'tenant_checkout changes only through public.set_tenant_checkout' using errcode = 'insufficient_privilege';
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end $$;
revoke execute on function app.guard_tenant_checkout_flag() from public, anon, authenticated;

drop trigger if exists feature_flags_tenant_checkout_guard on public.feature_flags;
create trigger feature_flags_tenant_checkout_guard
  before insert or update or delete on public.feature_flags
  for each row execute function app.guard_tenant_checkout_flag();

do $$ begin
  perform set_config('akana.tenant_checkout_switch', 'on', true);
  insert into public.feature_flags (key, scope, enabled, reason) values
    ('tenant_checkout', 'global', false, 'Fix plan 2: checkout on tenant hosts, Akana as seller of record. Per tenant. Needs tenant_sign_in.')
  on conflict (key, scope, scope_id) do nothing;
  perform set_config('akana.tenant_checkout_switch', '', true);
end $$;

-- True when a reader on this tenant's site may buy: sign-in is on for it
-- (0073: an active white-label tenant with its flag), checkout is on for it,
-- Akana is its seller of record, and it is not a demo site (nothing on a
-- demo site is for sale, F-074).
create or replace function public.tenant_checkout_enabled(p_tenant uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select p_tenant is not null
     and public.tenant_sign_in_enabled(p_tenant)
     and app.flag('tenant_checkout', p_tenant)
     and exists (select 1 from public.tenants t
                  where t.id = p_tenant and t.kind = 'white_label' and t.status = 'active' and t.seller_of_record = 'akana'
                    and not t.is_demo)
$$;
revoke execute on function public.tenant_checkout_enabled(uuid) from public;
grant execute on function public.tenant_checkout_enabled(uuid) to anon, authenticated, service_role;

-- The switch, for /admin/white-label/[id]. Platform owners only, with a
-- second factor in the session and a reason, audited. Switching off stops
-- new checkouts at once; a session already paid for is still fulfilled.
create or replace function public.set_tenant_checkout(p_tenant uuid, p_enabled boolean, p_reason text default null)
returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  v_before boolean;
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
begin
  if not app.is_platform(array['owner']) then
    raise exception 'only platform owners change feature flags' using errcode = 'insufficient_privilege';
  end if;
  perform app.require_role_mfa(null);
  if p_enabled is null then
    raise exception 'say whether checkout is on' using errcode = 'invalid_parameter_value';
  end if;
  if v_reason is null then
    raise exception 'give a reason' using errcode = 'check_violation';
  end if;
  if length(v_reason) > 500 then
    raise exception 'a reason of 500 characters or fewer' using errcode = 'check_violation';
  end if;
  if not exists (select 1 from public.tenants t where t.id = p_tenant and t.kind = 'white_label') then
    raise exception 'not a white-label tenant' using errcode = 'no_data_found';
  end if;
  select f.enabled into v_before from public.feature_flags f
   where f.key = 'tenant_checkout' and f.scope = 'tenant' and f.scope_id = p_tenant::text for update;
  perform set_config('akana.tenant_checkout_switch', 'on', true);
  insert into public.feature_flags (key, scope, scope_id, enabled, reason, updated_by, updated_at)
  values ('tenant_checkout', 'tenant', p_tenant::text, p_enabled, v_reason, app.uid(), now())
  on conflict (key, scope, scope_id) do update
    set enabled = excluded.enabled, reason = coalesce(excluded.reason, public.feature_flags.reason),
        updated_by = excluded.updated_by, updated_at = excluded.updated_at;
  perform set_config('akana.tenant_checkout_switch', '', true);
  perform app.audit('flag.changed', 'flag:tenant_checkout', v_reason, p_tenant, null,
    jsonb_build_object('enabled', coalesce(v_before, false)), jsonb_build_object('enabled', p_enabled));
  return p_enabled;
end $$;
revoke execute on function public.set_tenant_checkout(uuid, boolean, text) from public, anon;
grant execute on function public.set_tenant_checkout(uuid, boolean, text) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 3. Which titles a tenant site may sell, and what a reader holds
-- ---------------------------------------------------------------------------
-- The price point a tenant site sells a title at: the listing's own, else
-- the workbook's, as public.tenant_catalogue shows it (0023). Null when the
-- site may not sell the title: not listed visibly by that tenant, not live
-- and public, a demo title, a faith title (faith consent is not taken on a
-- tenant site, F-150), or no active price point.
create or replace function app.tenant_sale_price_point(p_tenant uuid, p_workbook uuid) returns text
language sql stable security definer set search_path = '' as $$
  select pp.id
    from public.tenant_listings l
    join public.workbooks w on w.id = l.workbook_id
    join public.price_points pp on pp.id = coalesce(l.price_point_id, w.price_point_id) and pp.active and pp.kind = 'workbook'
   where l.tenant_id = p_tenant and l.workbook_id = p_workbook and l.visible
     and w.status = 'live' and not w.is_demo and app.workbook_is_public(w.id)
     and not app.is_faith_workbook(w.id)
$$;
revoke execute on function app.tenant_sale_price_point(uuid, uuid) from public, anon, authenticated;

create or replace function app.tenant_may_sell(p_tenant uuid, p_workbook uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select p_tenant is not null and p_workbook is not null and app.tenant_sale_price_point(p_tenant, p_workbook) is not null
$$;
revoke execute on function app.tenant_may_sell(uuid, uuid) from public, anon, authenticated;

-- What a reader holds for a title a tenant lists, for the tenant read page
-- and the checkout action. Service role only: the server passes the reader
-- its scope check verified. Entitlements are account entitlements, kept
-- against the workbook's own tenant (0004), so a title bought on either
-- site opens on both.
--   listed  the tenant lists the title visibly
--   opens   an entitlement opens it now (app.has_entitlement: a purchase, a
--           membership that covers it, a gift, a team seat)
--   owns    the same, without team seats: buying is refused only for this,
--           as on the Akana site (an organisation seat ends with the licence)
create or replace function public.tenant_checkout_reader_state(p_user uuid, p_tenant uuid, p_workbook uuid)
returns table (listed boolean, opens boolean, owns boolean)
language plpgsql stable security definer set search_path = '' as $$
declare
  w public.workbooks%rowtype;
  v_listed boolean;
begin
  if not app.is_service_role() then
    raise exception 'only the service role reads this' using errcode = 'insufficient_privilege';
  end if;
  select * into w from public.workbooks x where x.id = p_workbook;
  v_listed := found and exists (select 1 from public.tenant_listings l where l.tenant_id = p_tenant and l.workbook_id = p_workbook and l.visible);
  if not v_listed or p_user is null then
    return query select coalesce(v_listed, false), false, false;
    return;
  end if;
  return query select true,
    app.has_entitlement(p_user, w.tenant_id, w.id),
    exists (select 1 from public.entitlements e
             where e.user_id = p_user and e.tenant_id = w.tenant_id
               and e.source <> 'team_seat' and e.status = 'active'
               and e.starts_at <= now() and (e.ends_at is null or e.ends_at > now())
               and (e.workbook_id = w.id
                    or (e.workbook_id is null and (e.source not in ('membership', 'gift') or app.workbook_in_membership(w.id)))));
end $$;
revoke execute on function public.tenant_checkout_reader_state(uuid, uuid, uuid) from public, anon, authenticated;
grant execute on function public.tenant_checkout_reader_state(uuid, uuid, uuid) to service_role;

-- ---------------------------------------------------------------------------
-- 4. The purchase row: checked, and its channel set, in the database
-- ---------------------------------------------------------------------------
create or replace function app.purchases_sale_tenant_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  t public.tenants%rowtype;
  w public.workbooks%rowtype;
begin
  if tg_op = 'UPDATE' then
    if new.sale_tenant_id is distinct from old.sale_tenant_id then
      raise exception 'the site a sale was made on does not change' using errcode = 'insufficient_privilege';
    end if;
    if old.sale_tenant_id is not null and new.channel is distinct from old.channel then
      raise exception 'the channel of a tenant sale does not change' using errcode = 'insufficient_privilege';
    end if;
    return new;
  end if;

  if new.sale_tenant_id is null then return new; end if;
  select * into t from public.tenants x where x.id = new.sale_tenant_id;
  if not found or not public.tenant_checkout_enabled(new.sale_tenant_id) then
    raise exception 'checkout is not open on this site' using errcode = 'AKT01';
  end if;
  if new.kind = 'workbook' then
    select * into w from public.workbooks x where x.id = new.workbook_id;
    if not found or new.tenant_id is distinct from w.tenant_id
       or app.tenant_sale_price_point(new.sale_tenant_id, w.id) is null
       or new.price_point_id is distinct from app.tenant_sale_price_point(new.sale_tenant_id, w.id) then
      raise exception 'this title is not sold on this site' using errcode = 'AKT02';
    end if;
    -- Fix plan 2, for Crent to confirm: a sale on a site the title's own
    -- publisher runs earns the author's own-link rate; any other tenant site
    -- earns the normal sale rate. record_sale_receipt (0039) reads the channel.
    -- Today a real tenant lists its own organisation's titles only (0023), so
    -- every tenant sale is an own-link sale; the other branch is for the day
    -- that rule changes.
    new.channel := case when t.org_id is not null and t.org_id = w.org_id then 'author_link' else 'marketplace' end;
  else
    -- An Akana membership, held on the marketplace tenant.
    if new.tenant_id is distinct from '00000000-0000-0000-0000-00000000000a'::uuid then
      raise exception 'a membership bought on a tenant site is an Akana membership' using errcode = 'AKT02';
    end if;
    new.channel := null;
  end if;
  return new;
end $$;
revoke execute on function app.purchases_sale_tenant_guard() from public, anon, authenticated;

drop trigger if exists purchases_sale_tenant_guard on public.purchases;
create trigger purchases_sale_tenant_guard
  before insert or update on public.purchases
  for each row execute function app.purchases_sale_tenant_guard();

-- ---------------------------------------------------------------------------
-- 5. The receipt and the royalty line take the site from the purchase
-- ---------------------------------------------------------------------------
-- Always derived, never taken from the caller. A sale and its refunds and
-- disputes carry the purchase's site; a membership receipt carries the site
-- of the checkout that started the subscription.
create or replace function app.royalty_receipt_sale_tenant() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v uuid;
begin
  if new.purchase_id is not null then
    select p.sale_tenant_id into v from public.purchases p where p.id = new.purchase_id;
  elsif new.original_receipt_id is not null then
    select r.sale_tenant_id into v from public.royalty_receipts r where r.id = new.original_receipt_id;
  elsif new.subscription_invoice_id is not null then
    select p.sale_tenant_id into v
      from public.subscription_invoices i
      join public.purchases p on p.kind = 'membership' and p.stripe_subscription_id = i.stripe_subscription_id
     where i.id = new.subscription_invoice_id
     order by p.created_at
     limit 1;
  end if;
  new.sale_tenant_id := v;
  return new;
end $$;
revoke execute on function app.royalty_receipt_sale_tenant() from public, anon, authenticated;

drop trigger if exists royalty_receipts_sale_tenant on public.royalty_receipts;
create trigger royalty_receipts_sale_tenant
  before insert on public.royalty_receipts
  for each row execute function app.royalty_receipt_sale_tenant();

create or replace function app.royalty_line_sale_tenant() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v uuid;
begin
  if new.receipt_id is not null then
    select r.sale_tenant_id into v from public.royalty_receipts r where r.id = new.receipt_id;
  elsif new.reverses_line_id is not null then
    select l.sale_tenant_id into v from public.royalty_lines l where l.id = new.reverses_line_id;
  end if;
  new.sale_tenant_id := v;
  return new;
end $$;
revoke execute on function app.royalty_line_sale_tenant() from public, anon, authenticated;

drop trigger if exists royalty_lines_sale_tenant on public.royalty_lines;
create trigger royalty_lines_sale_tenant
  before insert on public.royalty_lines
  for each row execute function app.royalty_line_sale_tenant();

-- ---------------------------------------------------------------------------
-- 6. The immediate-access consent, for a tenant reader
-- ---------------------------------------------------------------------------
-- The Akana site records the consent through app.record_checkout_consent as
-- the signed-in reader (0019, 0046). A tenant session has no grant on that
-- function and gets none: the server action records it with the service
-- role, for the reader its scope check verified, and the database checks the
-- rest. Same register, same wording rule, same row. tenant_id is the site.
-- Refused for an account with two-step sign-in (as tenant sign-in is, 0073)
-- and while a deletion is pending. At most 10 a reader an hour, which also
-- bounds the Checkout Sessions a reader can open from tenant sites (F-143).
create or replace function public.record_tenant_checkout_consent(
  p_user uuid, p_tenant uuid, p_kind text, p_version text, p_workbook uuid default null, p_plan text default null
) returns bigint
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_at    timestamptz := now();
  v_count int;
  v_id    bigint;
begin
  if not app.is_service_role() then
    raise exception 'only the service role records a tenant checkout consent' using errcode = 'insufficient_privilege';
  end if;
  if p_user is null or not exists (select 1 from auth.users u where u.id = p_user) then
    raise exception 'sign in to start checkout' using errcode = 'AKC01';
  end if;
  if not public.tenant_checkout_enabled(p_tenant) then
    raise exception 'checkout is not open on this site' using errcode = 'AKT01';
  end if;
  if exists (select 1 from auth.mfa_factors f where f.user_id = p_user and f.status::text = 'verified')
     or app.account_read_only(p_user) then
    raise exception 'this account cannot buy on this site' using errcode = 'AKT03';
  end if;
  if p_kind is null or p_kind not in ('workbook', 'membership') then
    raise exception 'consent_invalid: kind' using errcode = 'AKC03';
  end if;
  if not exists (select 1 from public.checkout_consent_wordings w where w.kind = p_kind and w.version = p_version) then
    raise exception 'unknown checkout consent wording' using errcode = 'AKC02';
  end if;
  if p_kind = 'workbook' then
    if p_plan is not null then
      raise exception 'consent_invalid: plan' using errcode = 'AKC03';
    end if;
    if not app.tenant_may_sell(p_tenant, p_workbook) then
      raise exception 'this title is not sold on this site' using errcode = 'AKT02';
    end if;
  else
    -- The single-person plans. A shared plan is set up on the Akana site.
    if p_plan is null or p_plan not in ('member_month', 'member_year') then
      raise exception 'consent_invalid: plan' using errcode = 'AKC03';
    end if;
    if p_workbook is not null then
      raise exception 'consent_invalid: workbook' using errcode = 'AKC03';
    end if;
  end if;

  perform pg_advisory_xact_lock(hashtextextended('tenant_checkout:' || p_user::text, 0));
  select count(*) into v_count from public.checkout_consents c
   where c.user_id = p_user and c.consented_at > v_at - interval '1 hour';
  if v_count >= 10 then
    raise exception 'too many checkouts, try again later' using errcode = 'AKC29';
  end if;

  insert into public.checkout_consents (user_id, kind, version, tenant_id, workbook_id, plan, consented_at)
  values (p_user, p_kind, p_version, p_tenant, p_workbook, p_plan, v_at)
  returning id into v_id;
  return v_id;
end $$;

-- Links the consent to its Checkout Session: the reader's own unlinked row,
-- given on this site within the hour.
create or replace function public.link_tenant_checkout_consent(p_user uuid, p_tenant uuid, p_id bigint, p_session text) returns boolean
language plpgsql volatile security definer set search_path = '' as $$
begin
  if not app.is_service_role() then
    raise exception 'only the service role links a tenant checkout consent' using errcode = 'insufficient_privilege';
  end if;
  if p_session is null or p_session !~ '^cs_[A-Za-z0-9_]{1,250}$' then
    raise exception 'consent_invalid: session' using errcode = 'AKC03';
  end if;
  update public.checkout_consents c
     set stripe_checkout_session_id = p_session, linked_at = now()
   where c.id = p_id
     and c.user_id = p_user
     and c.tenant_id = p_tenant
     and c.stripe_checkout_session_id is null
     and c.consented_at > now() - interval '1 hour';
  if not found then
    raise exception 'no open consent to link' using errcode = 'AKC01';
  end if;
  return true;
end $$;

revoke execute on function public.record_tenant_checkout_consent(uuid, uuid, text, text, uuid, text),
  public.link_tenant_checkout_consent(uuid, uuid, bigint, text) from public, anon, authenticated;
grant execute on function public.record_tenant_checkout_consent(uuid, uuid, text, text, uuid, text),
  public.link_tenant_checkout_consent(uuid, uuid, bigint, text) to service_role;
