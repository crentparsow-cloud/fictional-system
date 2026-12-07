-- 0082 Journeys that sell (fix plan 2, batch 5).
--   PR-12: the dead launch toggles are gone.
--   PR-16: church bands are off sale and cannot be provisioned.
--   Groups: group_self_serve exists, is off, and answers for anon.
--   PR-14: page views are counted with a coarse source and no personal data;
--          only staff read them.
begin;

insert into auth.users (id, email) values
  ('a0820000-0000-0000-0000-000000000001', 'buyer82@example.test'),
  ('a0820000-0000-0000-0000-000000000011', 'owner82@example.test'),
  ('a0820000-0000-0000-0000-000000000012', 'reader82@example.test');
insert into public.platform_roles (user_id, role) values ('a0820000-0000-0000-0000-000000000011', 'owner');

create or replace function pg_temp.as_anon() returns void
language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', '', true);
  perform set_config('request.jwt.claims', '{"role": "anon"}', true);
  execute 'set local role anon';
end $$;
create or replace function pg_temp.as_service() returns void
language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', '', true);
  perform set_config('request.jwt.claims', '{"role": "service_role"}'::text, true);
  execute 'set local role service_role';
end $$;

-- ---------------------------------------------------------------------------
-- PR-12: membership, white_label and live_payments are not seeded any more.
-- ---------------------------------------------------------------------------
do $$ begin
  if exists (select 1 from public.feature_flags where key in ('membership', 'white_label', 'live_payments')) then
    raise exception 'a dead launch toggle is still seeded';
  end if;
  -- demo_visible, seeded beside them in 0001, stays.
  if not exists (select 1 from public.feature_flags where key = 'demo_visible') then raise exception 'demo_visible went too'; end if;
end $$;

-- ---------------------------------------------------------------------------
-- PR-16: church bands off sale; the public sees none; provisioning refuses.
-- ---------------------------------------------------------------------------
do $$ begin
  if exists (select 1 from public.org_plan_prices where plan_id like 'church\_band\_%' and active) then
    raise exception 'a church band is still on sale';
  end if;
  if (select count(*) from public.org_plan_prices where plan_id like 'church\_band\_%') <> 4 then
    raise exception 'the church rows were deleted, not taken off sale';
  end if;
  if not exists (select 1 from public.org_plan_prices where plan_id = 'small_org_year' and active) then raise exception 'small organisations went off sale'; end if;
  if not exists (select 1 from public.org_plan_prices where plan_id = 'group_licence_six' and active) then raise exception 'the group licence went off sale'; end if;
end $$;

select pg_temp.as_anon();
do $$ begin
  if exists (select 1 from public.org_plan_prices where plan_id like 'church\_band\_%') then raise exception 'anon sees a church price'; end if;
end $$;
reset role;

-- Self-serve open, so the refusal is the plan being off sale and nothing else.
update public.feature_flags set enabled = true where key = 'org_self_serve' and scope = 'global';
select pg_temp.as_service();
do $$ begin
  begin
    perform public.org_self_serve_provision('a0820000-0000-0000-0000-000000000001', 'church_band_2', 'church', 'St Eighty Two', 'GB', null, 'sub_C82', 1);
    raise exception 'a church band was provisioned';
  exception when sqlstate 'AKO02' then null; end;
end $$;
reset role;

-- ---------------------------------------------------------------------------
-- Akana for groups: the flag is seeded off and anyone can ask whether it is open.
-- ---------------------------------------------------------------------------
do $$ begin
  if (select enabled from public.feature_flags where key = 'group_self_serve' and scope = 'global') is distinct from false then
    raise exception 'group_self_serve is not seeded off';
  end if;
end $$;
select pg_temp.as_anon();
do $$ begin
  if public.group_self_serve_open() is distinct from false then raise exception 'groups self-serve answered open while off'; end if;
end $$;
reset role;
update public.feature_flags set enabled = true where key = 'group_self_serve' and scope = 'global';
select pg_temp.as_anon();
do $$ begin
  if public.group_self_serve_open() is distinct from true then raise exception 'groups self-serve did not follow its flag'; end if;
end $$;
reset role;
update public.feature_flags set enabled = false where key = 'group_self_serve' and scope = 'global';

-- ---------------------------------------------------------------------------
-- PR-14: page views, a coarse source, staff-only reads.
-- ---------------------------------------------------------------------------
insert into public.page_view_counts (day, page, source, utm_source, n) values (current_date - interval '14 months', 'home', 'direct', '', 9);
-- 0084 (RX2-3): only the service role counts a view; the route calls it.
select set_config('request.jwt.claims', '{"role": "service_role"}', true);
set local role service_role;
do $$ begin
  perform public.record_page_view('pricing', 'search', null);
  perform public.record_page_view('pricing', 'search', null);
  perform public.record_page_view('pricing', 'social', 'Newsletter');
  perform public.record_page_view('for_groups', 'direct', '');
  begin perform public.record_page_view('w/some-title', 'direct', null); raise exception 'an unknown page was counted';
  exception when invalid_parameter_value then null; end;
  begin perform public.record_page_view('pricing', 'www.google.com', null); raise exception 'a referrer host was stored';
  exception when invalid_parameter_value then null; end;
  begin perform public.record_page_view('pricing', 'other', 'someone@example.com'); raise exception 'an email went in as utm_source';
  exception when invalid_parameter_value then null; end;
end $$;
reset role;
select pg_temp.as_anon();
do $$ begin
  begin perform 1 from public.page_view_counts; raise exception 'anon read the counts';
  exception when insufficient_privilege then null; end;
  begin perform public.page_view_summary(current_date, current_date); raise exception 'anon read the summary';
  exception when insufficient_privilege then null; end;
end $$;
reset role;

do $$ begin
  if (select n from public.page_view_counts where page = 'pricing' and source = 'search' and utm_source = '') <> 2 then raise exception 'pricing from search was not 2'; end if;
  if (select n from public.page_view_counts where page = 'pricing' and source = 'social' and utm_source = 'newsletter') <> 1 then raise exception 'utm_source was not lower-cased'; end if;
  if exists (select 1 from public.page_view_counts where day < current_date - interval '13 months') then raise exception 'counts older than 13 months were kept'; end if;
  -- Only these columns exist: nothing personal can be stored.
  if (select array_agg(column_name::text order by ordinal_position) from information_schema.columns where table_schema = 'public' and table_name = 'page_view_counts')
     <> array['day', 'page', 'source', 'utm_source', 'n'] then
    raise exception 'page_view_counts has more columns than the counting rules allow';
  end if;
end $$;

select test_as('a0820000-0000-0000-0000-000000000012');
do $$ begin
  begin perform public.page_view_summary(current_date, current_date); raise exception 'a reader read the summary';
  exception when insufficient_privilege then null; end;
end $$;
reset role;

select test_as('a0820000-0000-0000-0000-000000000011', array['owner']);
do $$ declare v bigint; begin
  select sum(n) into v from public.page_view_summary(current_date - 1, current_date + 1) where page = 'pricing';
  if v <> 3 then raise exception 'the owner saw % pricing views, not 3', v; end if;
end $$;
reset role;

rollback;
