-- 0084 Retest fixes (fix plan 2, after the independent retest).
--
--   1. RX2-1  erasure of anyone who appears in an append-only ledger. The
--             ledgers link to auth.users with ON DELETE SET NULL, and the
--             append-only triggers refused that update, so deleting the
--             auth user of any buyer (or of staff who wrote a ledger row,
--             a terms version or an approved guide) failed. Now the one
--             change allowed is a link to a person going to null, nothing
--             else changing, and only once that person is no longer in
--             auth.users (that is, while the delete cascades). Every other
--             change is still refused.
--   2. AC-03  the licence block of the organisation report no longer shows
--             an exact "people started" when the number not started is
--             under the threshold. The monthly digest does the same.
--   3. RX2-2  a function created in public from here on is not executable
--             by PUBLIC (so not by anon or tenant_reader) until it is
--             granted by name: an event trigger revokes it.
--   4. RX2-3  record_page_view is the service role's only, and a utm tag
--             outside a fixed list is kept as "other".
--   5. RX2-5  a tenant sale completed after its site was suspended or its
--             checkout switched off is refused and refunded: the webhook
--             asks tenant_sale_open and closes the purchase with
--             purchase_refuse_tenant_sale.
--   6. AS-02  the sign-in code counter is bound to the code request: the
--             request carries a random token whose salted hash is stored
--             with the window, and a try that does not carry it is refused
--             without spending a try.
--
-- Safe to run twice. Works in both orders of 0073 and 0074 to 0077: it
-- needs only objects from 0021 to 0083.

-- ===========================================================================
-- 1. RX2-1. Erasure through append-only ledgers.
-- ===========================================================================
-- True when new differs from old only in the named columns, and each of
-- those either did not change or went from a person to null after that
-- person was removed from auth.users. During the ON DELETE SET NULL cascade
-- the deleted row is already gone from the deleting transaction's view, so
-- the check holds then and at no other time: nulling the link of a person
-- who still has an account is refused.
create or replace function app.erasure_only_unlinks(p_old jsonb, p_new jsonb, p_cols text[]) returns boolean
language plpgsql stable security definer set search_path = '' as $$
declare
  c text;
  v_changed boolean := false;
begin
  if p_cols is null or cardinality(p_cols) = 0 then return false; end if;
  if (p_old - p_cols) is distinct from (p_new - p_cols) then return false; end if;
  foreach c in array p_cols loop
    if (p_old ->> c) is not distinct from (p_new ->> c) then continue; end if;
    if (p_new ->> c) is not null or (p_old ->> c) is null then return false; end if;
    if exists (select 1 from auth.users u where u.id::text = (p_old ->> c)) then return false; end if;
    v_changed := true;
  end loop;
  return v_changed;
end $$;
revoke execute on function app.erasure_only_unlinks(jsonb, jsonb, text[]) from public;

-- 0021's refuse_change, with one exception: when the trigger names the
-- columns that link to a person, an erasure may set those to null.
create or replace function app.refuse_change() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'UPDATE' and tg_nargs > 0
     and app.erasure_only_unlinks(to_jsonb(old), to_jsonb(new), tg_argv::text[]) then
    return new;
  end if;
  raise exception '% is append-only: add a correcting row instead', tg_table_name using errcode = 'insufficient_privilege';
end $$;

create or replace function app.terms_append_only() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'UPDATE' and tg_nargs > 0
     and app.erasure_only_unlinks(to_jsonb(old), to_jsonb(new), tg_argv::text[]) then
    return new;
  end if;
  raise exception '% is append only', tg_table_name using errcode = 'insufficient_privilege';
end $$;

drop trigger if exists royalty_receipts_append_only on public.royalty_receipts;
create trigger royalty_receipts_append_only before update or delete on public.royalty_receipts
  for each row execute function app.refuse_change('user_id');
drop trigger if exists royalty_lines_append_only on public.royalty_lines;
create trigger royalty_lines_append_only before update or delete on public.royalty_lines
  for each row execute function app.refuse_change('created_by');
drop trigger if exists royalty_config_append_only on public.royalty_config;
create trigger royalty_config_append_only before update or delete on public.royalty_config
  for each row execute function app.refuse_change('created_by');
drop trigger if exists terms_versions_append_only on public.terms_versions;
create trigger terms_versions_append_only before update or delete on public.terms_versions
  for each row execute function app.terms_append_only('created_by');
-- statements and marketing_pool_ledger link to no person and keep the
-- trigger with no columns: nothing about them may change.

-- An approved facilitator guide keeps its approver, unless the approver's
-- account has been erased. Otherwise as 0028.
create or replace function app.guard_facilitator_guide() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if old.status in ('approved','withdrawn') then
    if new.content is distinct from old.content or new.content_hash is distinct from old.content_hash
       or new.version_id is distinct from old.version_id or new.workbook_id is distinct from old.workbook_id
       or new.approved_at is distinct from old.approved_at then
      raise exception 'an approved facilitator guide cannot be changed' using errcode = 'AKG08';
    end if;
    if new.approved_by is distinct from old.approved_by then
      if not app.erasure_only_unlinks(jsonb_build_object('approved_by', old.approved_by), jsonb_build_object('approved_by', new.approved_by), array['approved_by']) then
        raise exception 'an approved facilitator guide cannot be changed' using errcode = 'AKG08';
      end if;
    end if;
  end if;
  if old.status = 'withdrawn' and new.status <> 'withdrawn' then
    raise exception 'a withdrawn facilitator guide stays withdrawn' using errcode = 'AKG08';
  end if;
  return new;
end $$;

-- ===========================================================================
-- 2. AC-03. The licence figures in the organisation report.
-- ===========================================================================
-- As 0028, with the licence block banded as the group block already is:
-- "people started" is held back as nearly_all when the seats held during
-- the month minus the starters is under the threshold, so the organisation
-- cannot work out that one named seat holder did not start.
create or replace function app.org_monthly_report(p_org uuid, p_month date)
returns table (scope text, licence_id uuid, group_id uuid, group_name text, metric text, value int, shown text, threshold int)
language plpgsql stable security definer set search_path = '' as $$
declare
  v_t      int := app.org_group_threshold();
  v_from   timestamptz;
  v_to     timestamptz;
  v_this   date := date_trunc('month', app.london_today())::date;
  r        record;
  g        record;
  v_n      int;
  v_held   int;
  v_total  int;
  v_members int;
  v_choice text;
begin
  if app.uid() is null or p_org is null or not (app.org_can(p_org, 'reports', 'read') or app.is_staff()) then
    raise exception 'not allowed' using errcode = 'AKG01';
  end if;
  if p_month is null or p_month <> date_trunc('month', p_month)::date or p_month >= v_this or p_month < (v_this - interval '24 months')::date then
    raise exception 'group_invalid: month (a complete month in the last two years)' using errcode = 'AKG02';
  end if;
  v_from := (p_month::timestamp) at time zone 'Europe/London';
  v_to   := ((p_month + interval '1 month')::timestamp) at time zone 'Europe/London';

  for r in select l.* from public.org_licences l
            where l.org_id = p_org and l.starts_at < v_to and l.ends_at > v_from
            order by l.starts_at loop
    -- Seats live at the end of the month.
    select count(*) into v_n from public.org_seats s
     where s.licence_id = r.id and s.claimed_at < v_to and (s.released_at is null or s.released_at >= v_to);
    return query select 'licence'::text, r.id, null::uuid, null::text, 'seats_taken'::text, v_n, 'exact'::text, v_t;

    -- People who held a seat at any time in the month: the starters are counted among them.
    select count(distinct s.user_id) into v_held from public.org_seats s
     where s.licence_id = r.id and s.claimed_at < v_to and (s.released_at is null or s.released_at >= v_from);
    v_held := greatest(v_held, v_n);
    select count(distinct s.user_id) into v_n from public.org_seats s
     where s.licence_id = r.id and s.claimed_at < v_to and (s.released_at is null or s.released_at >= v_from)
       and exists (select 1 from public.enrolments e
                    where e.user_id = s.user_id and e.tenant_id = r.tenant_id
                      and e.started_at >= greatest(s.claimed_at, v_from) and e.started_at < v_to
                      and app.org_licence_scope_has(r.id, e.workbook_id));
    return query select 'licence'::text, r.id, null::uuid, null::text, 'people_started'::text,
      case when v_n >= v_t and v_held - v_n >= v_t then v_n end,
      case when v_n < v_t then 'fewer_than' when v_held - v_n < v_t then 'nearly_all' else 'exact' end, v_t;

    for g in select x.* from public.org_groups x where x.licence_id = r.id and x.created_at < v_to order by x.created_at loop
      select count(*) into v_members from public.org_group_members m
       where m.group_id = g.id and m.accepted_at is not null and m.accepted_at < v_to and (m.left_at is null or m.left_at >= v_to);
      if v_members < v_t then
        return query select 'group'::text, r.id, g.id, g.name, x.metric, null::int, 'hidden'::text, v_t
          from unnest(array['members','members_started','checkins_doing_fine','checkins_found_it_hard','checkins_missed_this_week']) as x(metric);
        continue;
      end if;
      return query select 'group'::text, r.id, g.id, g.name, 'members'::text, v_members, 'exact'::text, v_t;

      select count(*) into v_n from public.org_group_members m
       where m.group_id = g.id and m.accepted_at is not null and m.accepted_at < v_to and (m.left_at is null or m.left_at >= v_to)
         and exists (select 1 from public.enrolments e where e.user_id = m.user_id and e.workbook_id = g.workbook_id and e.started_at < v_to);
      -- Hide the count when it, or the number not started, is under the threshold.
      return query select 'group'::text, r.id, g.id, g.name, 'members_started'::text,
        case when v_n >= v_t and v_members - v_n >= v_t then v_n end,
        case when v_n < v_t then 'fewer_than' when v_members - v_n < v_t then 'nearly_all' else 'exact' end, v_t;

      select count(*) into v_total from public.org_group_checkins c
       where c.group_id = g.id and c.counted and c.at >= v_from and c.at < v_to;
      foreach v_choice in array array['doing_fine','found_it_hard','missed_this_week'] loop
        select count(*) into v_n from public.org_group_checkins c
         where c.group_id = g.id and c.counted and c.at >= v_from and c.at < v_to and c.choice = v_choice;
        return query select 'group'::text, r.id, g.id, g.name, ('checkins_' || v_choice)::text,
          case when v_total >= v_t and v_n >= v_t then v_n end,
          case when v_total < v_t then 'hidden' when v_n >= v_t then 'exact' else 'fewer_than' end, v_t;
      end loop;
    end loop;
  end loop;
end $$;

-- The monthly digest email (0061) carried the same pair of exact figures.
create or replace function app.org_report_digest(p_month date)
returns table (org_id uuid, organisation_name text, seats_taken int, people_started int, started_shown text, groups_meeting int, threshold int)
language plpgsql stable security definer set search_path = '' as $$
declare
  v_t    int := app.org_group_threshold();
  v_this date := date_trunc('month', app.london_today())::date;
  v_from timestamptz;
  v_to   timestamptz;
  o      record;
  v_seats int;
  v_held  int;
  v_start int;
  v_groups int;
begin
  if not app.is_service_role() then
    raise exception 'only the service role builds the monthly digest' using errcode = 'AKO01';
  end if;
  if p_month is null or p_month <> date_trunc('month', p_month)::date or p_month >= v_this then
    raise exception 'org_invalid: month (a complete month)' using errcode = 'AKO02';
  end if;
  v_from := (p_month::timestamp) at time zone 'Europe/London';
  v_to   := ((p_month + interval '1 month')::timestamp) at time zone 'Europe/London';

  for o in
    select og.id, og.display_name from public.organisations og
      join public.org_profiles p on p.org_id = og.id
     where app.is_customer_org(og.id) and og.status not in ('suspended','closed') and p.monthly_report
       and exists (select 1 from public.org_licences l where l.org_id = og.id and l.starts_at < v_to and l.ends_at > v_from)
     order by og.created_at, og.id
  loop
    select count(*) into v_seats from public.org_seats s
      join public.org_licences l on l.id = s.licence_id
     where l.org_id = o.id and s.claimed_at < v_to and (s.released_at is null or s.released_at >= v_to);

    select count(distinct s.user_id) into v_held from public.org_seats s
      join public.org_licences l on l.id = s.licence_id
     where l.org_id = o.id and s.claimed_at < v_to and (s.released_at is null or s.released_at >= v_from);
    v_held := greatest(v_held, v_seats);

    select count(distinct s.user_id) into v_start from public.org_seats s
      join public.org_licences l on l.id = s.licence_id
     where l.org_id = o.id and s.claimed_at < v_to and (s.released_at is null or s.released_at >= v_from)
       and exists (select 1 from public.enrolments e
                    where e.user_id = s.user_id and e.tenant_id = l.tenant_id
                      and e.started_at >= greatest(s.claimed_at, v_from) and e.started_at < v_to
                      and app.org_licence_scope_has(l.id, e.workbook_id));

    select count(*) into v_groups from public.org_groups g
     where g.org_id = o.id and g.created_at < v_to and g.status <> 'archived'
       and (select count(*) from public.org_group_members m
             where m.group_id = g.id and m.accepted_at is not null and m.accepted_at < v_to
               and (m.left_at is null or m.left_at >= v_to)) >= v_t;

    return query select o.id, o.display_name, v_seats,
      case when v_start >= v_t and v_held - v_start >= v_t then v_start end,
      case when v_start < v_t then 'fewer_than' when v_held - v_start < v_t then 'nearly_all' else 'exact' end,
      v_groups, v_t;
  end loop;
end $$;

-- ===========================================================================
-- 3. RX2-2. Functions created in public from here on.
-- ===========================================================================
-- 0078 took anon and authenticated out of the defaults, but Postgres still
-- gives EXECUTE on every new function to PUBLIC, and anon, authenticated
-- and tenant_reader all inherit PUBLIC. ALTER DEFAULT PRIVILEGES cannot
-- take that away for one schema (a per-schema default only adds to the
-- global one), and taking it away globally would also close every app.*
-- helper and the tests' own temporary functions. So an event trigger does
-- it for public alone: each function created in public loses PUBLIC's
-- EXECUTE as the statement ends, and runs only for the roles the migration
-- then grants it to by name, as every migration since 0074 already does.
-- Every function the app or a role needs today is granted by name; the
-- 0084 test lists the ones anon and tenant_reader may run and fails on any
-- other, so a miss is caught even where the event trigger cannot be made.
create or replace function app.revoke_public_execute_in_public() returns event_trigger
language plpgsql set search_path = '' as $$
declare
  c record;
begin
  for c in select * from pg_event_trigger_ddl_commands()
            where object_type in ('function', 'procedure') and schema_name = 'public' loop
    execute format('revoke execute on %s %s from public', c.object_type, c.object_identity);
  end loop;
end $$;
revoke execute on function app.revoke_public_execute_in_public() from public;

do $$ begin
  begin
    drop event trigger if exists akana_public_functions_not_public;
    create event trigger akana_public_functions_not_public on ddl_command_end
      when tag in ('CREATE FUNCTION', 'CREATE PROCEDURE')
      execute function app.revoke_public_execute_in_public();
  exception when insufficient_privilege then
    raise notice '0084: the event trigger could not be made from this role; the 0084 test still checks every function in public';
  end;
end $$;

-- ===========================================================================
-- 4. RX2-3. Page views.
-- ===========================================================================
-- The utm_source tags kept as they are. Any other tag is kept as "other",
-- so one caller cannot add rows without bound.
create or replace function app.page_view_utm_sources() returns text[]
language sql immutable set search_path = '' as $$
  select array['newsletter', 'email', 'google', 'bing', 'duckduckgo', 'facebook', 'instagram', 'linkedin', 'twitter', 'x',
               'threads', 'bluesky', 'mastodon', 'reddit', 'tiktok', 'youtube', 'pinterest', 'whatsapp', 'substack',
               'podcast', 'partner', 'author', 'publisher', 'other']::text[]
$$;
revoke execute on function app.page_view_utm_sources() from public;
grant execute on function app.page_view_utm_sources() to service_role;

create or replace function public.record_page_view(p_page text, p_source text, p_utm text default null) returns void
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_utm text := coalesce(lower(btrim(p_utm)), '');
begin
  if app.is_service_role() is not true then
    raise exception 'only the service role counts page views' using errcode = 'insufficient_privilege';
  end if;
  if p_page is null or not (p_page = any (app.page_view_pages())) then
    raise exception 'unknown page' using errcode = 'invalid_parameter_value';
  end if;
  if p_source is null or not (p_source = any (app.page_view_sources())) then
    raise exception 'unknown source' using errcode = 'invalid_parameter_value';
  end if;
  if v_utm !~ '^[a-z0-9._-]{0,40}$' then
    raise exception 'utm_source must be a short tag' using errcode = 'invalid_parameter_value';
  end if;
  if v_utm <> '' and not (v_utm = any (app.page_view_utm_sources())) then
    v_utm := 'other';
  end if;
  insert into public.page_view_counts (day, page, source, utm_source, n)
  values ((now() at time zone 'utc')::date, p_page, p_source, v_utm, 1)
  on conflict (day, page, source, utm_source) do update set n = public.page_view_counts.n + 1;
  delete from public.page_view_counts where day < ((now() at time zone 'utc') - interval '13 months')::date;
end $$;
revoke execute on function public.record_page_view(text, text, text) from public, anon, authenticated;
grant execute on function public.record_page_view(text, text, text) to service_role;

-- ===========================================================================
-- 5. RX2-5. A tenant sale completed after its site closed.
-- ===========================================================================
-- Is checkout still open on the site a sale was made on? The webhook asks
-- before it grants anything.
create or replace function public.tenant_sale_open(p_tenant uuid) returns boolean
language plpgsql stable security definer set search_path = '' as $$
begin
  if app.is_service_role() is not true then
    raise exception 'only the service role checks a tenant sale' using errcode = 'insufficient_privilege';
  end if;
  return coalesce(public.tenant_checkout_enabled(p_tenant), false);
end $$;
revoke execute on function public.tenant_sale_open(uuid) from public, anon, authenticated;
grant execute on function public.tenant_sale_open(uuid) to service_role;

-- The webhook has refunded the payment (or closed the membership): the
-- purchase is closed as refunded without ever granting. Only a pending
-- tenant sale. True when it changed the row, false when it was already
-- closed this way.
create or replace function public.purchase_refuse_tenant_sale(p_purchase uuid, p_payment_intent text default null) returns boolean
language plpgsql volatile security definer set search_path = '' as $$
declare
  p public.purchases%rowtype;
begin
  if app.is_service_role() is not true then
    raise exception 'only the service role closes a tenant sale' using errcode = 'insufficient_privilege';
  end if;
  select * into p from public.purchases x where x.id = p_purchase for update;
  if not found or p.sale_tenant_id is null then
    raise exception 'not a tenant sale' using errcode = 'AKT02';
  end if;
  if p.status = 'refunded' then return false; end if;
  if p.status <> 'pending' then
    raise exception 'only a pending tenant sale can be refused' using errcode = 'AKT01';
  end if;
  update public.purchases x
     set status = 'refunded',
         stripe_payment_intent_id = coalesce(x.stripe_payment_intent_id, p_payment_intent)
   where x.id = p_purchase;
  perform app.audit('commerce.tenant_sale_refused', 'purchase:' || p_purchase::text, null, p.tenant_id, null, null,
    jsonb_build_object('sale_tenant_id', p.sale_tenant_id, 'kind', p.kind));
  return true;
end $$;
revoke execute on function public.purchase_refuse_tenant_sale(uuid, text) from public, anon, authenticated;
grant execute on function public.purchase_refuse_tenant_sale(uuid, text) to service_role;

-- ===========================================================================
-- 6. AS-02. The sign-in code counter is bound to the code request.
-- ===========================================================================
-- The address the code is for comes from a cookie the browser holds. Before
-- this, anyone could send a cookie naming another person's address and
-- spend that person's five tries. Now requesting a code also gives the
-- browser a random token; its salted hash is stored with the window, and a
-- try counts (and reaches Supabase) only when it carries that token. A try
-- without it is refused and spends nothing.
alter table public.signin_code_tries add column if not exists request_hash text
  check (request_hash is null or request_hash ~ '^[0-9a-f]{64}$');

create or replace function public.signin_code_window_for(p_email_hash text, p_request_hash text) returns boolean
language plpgsql volatile security definer set search_path = '' as $$
begin
  if app.is_service_role() is not true then
    raise exception 'only the service role counts sign-in codes' using errcode = 'insufficient_privilege';
  end if;
  if p_email_hash is null or p_email_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'signin_code_invalid: key' using errcode = 'AKX02';
  end if;
  if p_request_hash is null or p_request_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'signin_code_invalid: request' using errcode = 'AKX02';
  end if;
  delete from public.signin_code_tries t where t.window_started_at < now() - interval '1 day';
  insert into public.signin_code_tries as t (key_hash, window_started_at, tries, request_hash) values (p_email_hash, now(), 0, p_request_hash)
  on conflict (key_hash) do update set window_started_at = now(), tries = 0, request_hash = excluded.request_hash;
  return true;
end $$;

-- One try for the request that asked for the code. False when the request
-- token is not the one stored for the address (nothing is counted), when
-- the five tries are used, or when the IP is over its hourly limit.
create or replace function public.signin_code_try_for(p_email_hash text, p_request_hash text, p_ip_hash text) returns boolean
language plpgsql volatile security definer set search_path = '' as $$
declare
  t public.signin_code_tries%rowtype;
begin
  if app.is_service_role() is not true then
    raise exception 'only the service role counts sign-in codes' using errcode = 'insufficient_privilege';
  end if;
  if p_email_hash is null or p_email_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'signin_code_invalid: key' using errcode = 'AKX02';
  end if;
  if p_request_hash is null or p_request_hash !~ '^[0-9a-f]{64}$' then
    return false;
  end if;
  if p_ip_hash is not null and p_ip_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'signin_code_invalid: ip' using errcode = 'AKX02';
  end if;
  select * into t from public.signin_code_tries x where x.key_hash = p_email_hash for update;
  -- No code was asked for from this browser: nothing to spend.
  if not found or t.request_hash is null or t.request_hash <> p_request_hash then
    return false;
  end if;
  -- Supabase codes last an hour at most: an older window is spent.
  if t.window_started_at <= now() - interval '1 hour' then
    return false;
  end if;
  if t.tries >= 5 then
    return false;
  end if;
  if p_ip_hash is not null and not app.rate_hit('signin_code_ip', p_ip_hash) then
    return false;
  end if;
  update public.signin_code_tries x set tries = x.tries + 1 where x.key_hash = p_email_hash;
  return true;
end $$;

-- The right code: the count goes, for that request only.
create or replace function public.signin_code_passed_for(p_email_hash text, p_request_hash text) returns boolean
language plpgsql volatile security definer set search_path = '' as $$
begin
  if app.is_service_role() is not true then
    raise exception 'only the service role counts sign-in codes' using errcode = 'insufficient_privilege';
  end if;
  delete from public.signin_code_tries t where t.key_hash = p_email_hash and t.request_hash = p_request_hash;
  return true;
end $$;

-- 0078's try without a request token: from here it works only on a window
-- opened without one (0078's own signin_code_window). A window opened for
-- a request is never spent through it.
create or replace function public.signin_code_try(p_email_hash text, p_ip_hash text) returns boolean
language plpgsql volatile security definer set search_path = '' as $$
declare
  t public.signin_code_tries%rowtype;
begin
  if app.is_service_role() is not true then
    raise exception 'only the service role counts sign-in codes' using errcode = 'insufficient_privilege';
  end if;
  if p_email_hash is null or p_email_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'signin_code_invalid: key' using errcode = 'AKX02';
  end if;
  if p_ip_hash is not null and p_ip_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'signin_code_invalid: ip' using errcode = 'AKX02';
  end if;
  insert into public.signin_code_tries (key_hash) values (p_email_hash) on conflict (key_hash) do nothing;
  select * into t from public.signin_code_tries x where x.key_hash = p_email_hash for update;
  if t.request_hash is not null then
    return false;
  end if;
  if t.window_started_at <= now() - interval '1 hour' then
    t.tries := 0;
    update public.signin_code_tries x set window_started_at = now(), tries = 0 where x.key_hash = p_email_hash;
  end if;
  if t.tries >= 5 then
    return false;
  end if;
  if p_ip_hash is not null and not app.rate_hit('signin_code_ip', p_ip_hash) then
    return false;
  end if;
  update public.signin_code_tries x set tries = x.tries + 1 where x.key_hash = p_email_hash;
  return true;
end $$;

revoke execute on function public.signin_code_window_for(text, text), public.signin_code_try_for(text, text, text),
  public.signin_code_passed_for(text, text) from public, anon, authenticated;
grant execute on function public.signin_code_window_for(text, text), public.signin_code_try_for(text, text, text),
  public.signin_code_passed_for(text, text) to service_role;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'tenant_reader') then
    execute 'revoke execute on function public.record_page_view(text, text, text), public.tenant_sale_open(uuid),
      public.purchase_refuse_tenant_sale(uuid, text), public.signin_code_window_for(text, text),
      public.signin_code_try_for(text, text, text), public.signin_code_passed_for(text, text) from tenant_reader';
  end if;
end $$;
