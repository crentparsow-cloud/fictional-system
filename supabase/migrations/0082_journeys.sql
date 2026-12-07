-- 0082 Journeys that sell (fix plan 2, batch 5; second Syracuse review).
--
-- What changes
--   1. PR-12: the launch toggles membership, white_label and live_payments
--      (seeded in 0001) are deleted. No code or function reads them, so
--      switching them did nothing. Membership and payments are gated by
--      their Stripe price ids and keys; white-label sites by the tenants
--      table.
--   2. PR-16: church plans are withdrawn from sale. The four church bands in
--      public.org_plan_prices (0060) are set off sale. A church joins as an
--      organisation on the small
--      organisation plan instead. Provisioning already refuses a plan that
--      is off sale (0060), and the app refuses church bands outright
--      (lib/org-plans.ts). The rows stay, so past audit rows, an existing
--      church subscription and any Stripe price made from them still resolve.
--   3. Akana for groups: a new global flag, group_self_serve, seeded off.
--      While it is off, /for-groups explains and sells nothing. When on, the
--      six-place group licence (0060, group_licence_six) can be bought there
--      by friends, book clubs and study groups without setting up an
--      organisation first. public.group_self_serve_open() answers for pages.
--   4. PR-14: public.page_view_counts, a daily count of views of a few
--      public pages (home, pricing, organisations, publish, groups, gift,
--      book clubs and the sign-up steps) with a coarse source: a referrer
--      bucket (direct, internal, search, social, email, other) and the
--      utm_source tag, lower case. No address, no visitor hash, no full
--      referrer, no user id. Written only through public.record_page_view;
--      read by staff through public.page_view_summary. Kept 13 months, as the
--      funnel totals: each write clears days older than that.
--
-- Safe in both orders (0073 before or after 0074 to 0077): nothing here
-- touches tenant sign-in or the review migrations.

-- ===========================================================================
-- 1. Dead launch toggles (PR-12)
-- ===========================================================================
delete from public.feature_flags where key in ('membership', 'white_label', 'live_payments');

-- ===========================================================================
-- 2. Church plans off sale (PR-16)
-- ===========================================================================
update public.org_plan_prices set active = false where plan_id like 'church\_band\_%' and active;

-- ===========================================================================
-- 3. Akana for groups (group_self_serve, seeded off)
-- ===========================================================================
insert into public.feature_flags (key, scope, enabled, reason) values
  ('group_self_serve', 'global', false,
   'Akana for groups: sell the six-place group licence on /for-groups without an organisation. Off until Crent switches it on.')
on conflict (key, scope, scope_id) do nothing;

create or replace function app.group_self_serve_open() returns boolean
language sql stable security definer set search_path = '' as $$ select app.flag('group_self_serve') $$;

create or replace function public.group_self_serve_open() returns boolean
language sql stable security invoker set search_path = '' as $$ select app.group_self_serve_open() $$;

revoke execute on function app.group_self_serve_open(), public.group_self_serve_open() from public;
grant execute on function app.group_self_serve_open(), public.group_self_serve_open() to anon, authenticated, service_role;

-- ===========================================================================
-- 4. Page views with a coarse source (PR-14)
-- ===========================================================================
create or replace function app.page_view_pages() returns text[]
language sql immutable set search_path = '' as $$
  select array['home', 'pricing', 'organisations', 'publish', 'for_groups', 'book_clubs', 'gift', 'sign_in', 'welcome', 'terms']::text[]
$$;

create or replace function app.page_view_sources() returns text[]
language sql immutable set search_path = '' as $$
  select array['direct', 'internal', 'search', 'social', 'email', 'other']::text[]
$$;
grant execute on function app.page_view_pages(), app.page_view_sources() to anon, authenticated, service_role;

create table if not exists public.page_view_counts (
  day         date not null,
  page        text not null check (page = any (app.page_view_pages())),
  source      text not null check (source = any (app.page_view_sources())),
  -- The utm_source tag, lower case, letters, digits, dot, dash and underscore, or '' for none.
  utm_source  text not null default '' check (utm_source ~ '^[a-z0-9._-]{0,40}$'),
  n           bigint not null default 0 check (n >= 0),
  primary key (day, page, source, utm_source)
);

alter table public.page_view_counts enable row level security;
revoke all on public.page_view_counts from anon, authenticated;
-- No policy for anon or authenticated: rows are written by record_page_view and read by page_view_summary.

create or replace function public.record_page_view(p_page text, p_source text, p_utm text default null) returns void
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_utm text := coalesce(lower(p_utm), '');
begin
  if p_page is null or not (p_page = any (app.page_view_pages())) then
    raise exception 'unknown page' using errcode = 'invalid_parameter_value';
  end if;
  if p_source is null or not (p_source = any (app.page_view_sources())) then
    raise exception 'unknown source' using errcode = 'invalid_parameter_value';
  end if;
  if v_utm !~ '^[a-z0-9._-]{0,40}$' then
    raise exception 'utm_source must be a short tag' using errcode = 'invalid_parameter_value';
  end if;
  insert into public.page_view_counts (day, page, source, utm_source, n)
  values ((now() at time zone 'utc')::date, p_page, p_source, v_utm, 1)
  on conflict (day, page, source, utm_source) do update set n = public.page_view_counts.n + 1;
  -- Kept 13 months, as the funnel totals (/counting). The key starts with the day, so this is a short range scan.
  delete from public.page_view_counts where day < ((now() at time zone 'utc') - interval '13 months')::date;
end $$;
revoke execute on function public.record_page_view(text, text, text) from public;
grant execute on function public.record_page_view(text, text, text) to anon, authenticated, service_role;

-- Staff read: totals per page and source between two days. Owners, editors and finance, as the funnel.
create or replace function public.page_view_summary(p_from date, p_to date)
returns table (page text, source text, utm_source text, n bigint)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not app.is_platform(array['owner', 'editor', 'finance']) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  return query
    select c.page, c.source, c.utm_source, sum(c.n)::bigint
      from public.page_view_counts c
     where c.day between p_from and p_to
     group by c.page, c.source, c.utm_source
     order by c.page, sum(c.n) desc;
end $$;
revoke execute on function public.page_view_summary(date, date) from public, anon;
grant execute on function public.page_view_summary(date, date) to authenticated, service_role;
