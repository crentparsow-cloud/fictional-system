-- 0081 Fast at scale. The rewritten policies show exactly the rows the old
-- per-row checks showed, for every kind of caller; the time zone list, the
-- reminder pick, the code index, the roll-up and the foreign key indexes
-- work. Each block raises on a failure. Everything is rolled back.
\set ON_ERROR_STOP on

begin;

-- ---------------------------------------------------------------------------
-- Fixture. Org P (publisher) owns workbooks w1 to w6; org Q owns w7.
--   w1 live, w2 live, w3 live (listed by tenant A but not visible), w4 draft,
--   w5 live demo, w6 live demo hidden by its own demo_visible flag, w7 live.
-- Tenant A (white label, sign-in on) lists w1, w3 (hidden) and w5.
-- Tenant B (white label, sign-in on) lists w2 and w7.
-- Readers: r1 (marketplace w1 with a purchase, tenant A w1), r2 (marketplace
-- w2, a membership), r3 (tenant B w2), r4 (no enrolment). po: owner of org
-- P. st: support staff. Each enrolment has answers and progress.
-- ---------------------------------------------------------------------------
insert into auth.users (id, email) values
  ('b8100000-0000-0000-0000-000000000001', 'r1@t81.test'),
  ('b8100000-0000-0000-0000-000000000002', 'r2@t81.test'),
  ('b8100000-0000-0000-0000-000000000003', 'r3@t81.test'),
  ('b8100000-0000-0000-0000-000000000004', 'r4@t81.test'),
  ('b8100000-0000-0000-0000-000000000005', 'po@t81.test'),
  ('b8100000-0000-0000-0000-000000000006', 'st@t81.test');
insert into public.profiles (user_id)
  select id from auth.users where email like '%@t81.test' on conflict (user_id) do nothing;
insert into public.organisations (id, code, kind, legal_name, display_name, slug, country) values
  ('b8100000-0000-0000-0000-0000000000a1', 'PB-T81PA', 'publisher', 'Org P Ltd', 'Org P', 'org-81p', 'GB'),
  ('b8100000-0000-0000-0000-0000000000a2', 'PB-T81QA', 'publisher', 'Org Q Ltd', 'Org Q', 'org-81q', 'GB');
insert into public.org_members (org_id, user_id, role) values
  ('b8100000-0000-0000-0000-0000000000a1', 'b8100000-0000-0000-0000-000000000005', 'owner');
insert into public.tenants (id, slug, kind, org_id, name, plan) values
  ('b8100000-0000-0000-0000-0000000000b1', 'org-81a', 'white_label', 'b8100000-0000-0000-0000-0000000000a1', 'Org 81A Books', 'pro'),
  ('b8100000-0000-0000-0000-0000000000b2', 'org-81b', 'white_label', 'b8100000-0000-0000-0000-0000000000a2', 'Org 81B Books', 'pro');
insert into public.books (id, org_id, slug, title) values
  ('b8100000-0000-0000-0000-0000000000c1', 'b8100000-0000-0000-0000-0000000000a1', 'book-81p', 'Book 81P'),
  ('b8100000-0000-0000-0000-0000000000c2', 'b8100000-0000-0000-0000-0000000000a2', 'book-81q', 'Book 81Q');
insert into public.workbooks (id, code, book_id, org_id, slug, title, card_line, genre_id, depth, status, badge, is_demo)
select ('b8100000-0000-0000-0000-0000000000d' || g)::uuid, 'AK-T81W' || g,
       case when g = 7 then 'b8100000-0000-0000-0000-0000000000c2' else 'b8100000-0000-0000-0000-0000000000c1' end::uuid,
       case when g = 7 then 'b8100000-0000-0000-0000-0000000000a2' else 'b8100000-0000-0000-0000-0000000000a1' end::uuid,
       'wb-81-' || g, 'Workbook 81 ' || g, 'Card', 'productivity', 'full',
       case when g = 4 then 'draft' else 'live' end, case when g in (5, 6) then 'demo' else 'official' end, g in (5, 6)
  from generate_series(1, 7) g;
insert into public.workbook_versions (id, workbook_id, semver, content, content_hash)
select ('b8100000-0000-0000-0000-0000000000e' || g)::uuid, ('b8100000-0000-0000-0000-0000000000d' || g)::uuid, '1.0.0',
       '{"structure":{"unit":"week","count":2}}'::jsonb, repeat(g::text, 64)
  from generate_series(1, 7) g;
update public.workbooks w set current_version_id = ('b8100000-0000-0000-0000-0000000000e' || right(w.id::text, 1))::uuid
 where w.id::text like 'b8100000-0000-0000-0000-0000000000d%';
insert into public.workbook_sections (version_id, kind, unit_number, body, free)
select ('b8100000-0000-0000-0000-0000000000e' || g)::uuid, k.kind, k.unit, '{}'::jsonb, k.free
  from generate_series(1, 7) g,
       (values ('listing', null::int, false), ('unit', 1, true), ('unit', 2, false), ('unit', 3, false)) k(kind, unit, free);
-- A demo listed on a real tenant is refused by a trigger (guard_tenant_listing);
-- it is forced in here so the tenant policy's demo clause is compared too.
set local session_replication_role = replica;
insert into public.tenant_listings (tenant_id, workbook_id, visible) values
  ('b8100000-0000-0000-0000-0000000000b1', 'b8100000-0000-0000-0000-0000000000d1', true),
  ('b8100000-0000-0000-0000-0000000000b1', 'b8100000-0000-0000-0000-0000000000d3', false),
  ('b8100000-0000-0000-0000-0000000000b1', 'b8100000-0000-0000-0000-0000000000d5', true),
  ('b8100000-0000-0000-0000-0000000000b2', 'b8100000-0000-0000-0000-0000000000d2', true),
  ('b8100000-0000-0000-0000-0000000000b2', 'b8100000-0000-0000-0000-0000000000d7', true);
set local session_replication_role = origin;
insert into public.feature_flags (key, scope, scope_id, enabled) values
  ('demo_visible', 'workbook', 'b8100000-0000-0000-0000-0000000000d6', false);

insert into public.enrolments (id, user_id, tenant_id, workbook_id, version_id) values
  ('b8100000-0000-0000-0000-0000000000f1', 'b8100000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000a', 'b8100000-0000-0000-0000-0000000000d1', 'b8100000-0000-0000-0000-0000000000e1'),
  ('b8100000-0000-0000-0000-0000000000f2', 'b8100000-0000-0000-0000-000000000001', 'b8100000-0000-0000-0000-0000000000b1', 'b8100000-0000-0000-0000-0000000000d1', 'b8100000-0000-0000-0000-0000000000e1'),
  ('b8100000-0000-0000-0000-0000000000f3', 'b8100000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-00000000000a', 'b8100000-0000-0000-0000-0000000000d2', 'b8100000-0000-0000-0000-0000000000e2'),
  ('b8100000-0000-0000-0000-0000000000f4', 'b8100000-0000-0000-0000-000000000003', 'b8100000-0000-0000-0000-0000000000b2', 'b8100000-0000-0000-0000-0000000000d2', 'b8100000-0000-0000-0000-0000000000e2'),
  ('b8100000-0000-0000-0000-0000000000f5', 'b8100000-0000-0000-0000-000000000003', 'b8100000-0000-0000-0000-0000000000b1', 'b8100000-0000-0000-0000-0000000000d5', 'b8100000-0000-0000-0000-0000000000e5');
insert into public.entitlements (user_id, tenant_id, workbook_id, source, status, starts_at) values
  ('b8100000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000a', 'b8100000-0000-0000-0000-0000000000d1', 'purchase', 'active', now() - interval '1 day'),
  ('b8100000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-00000000000a', null, 'membership', 'active', now() - interval '1 day');
insert into public.answers (enrolment_id, field, sealed, key_id)
select e.id, 'exercise:' || g, 'v1.x', 'k1'
  from public.enrolments e, generate_series(1, 3) g where e.id::text like 'b8100000-0000-0000-0000-0000000000f%';
insert into public.progress_events (enrolment_id, kind, ref, at)
select e.id, 'step_done', 's' || g, now() - (g || ' hours')::interval
  from public.enrolments e, generate_series(1, 4) g where e.id::text like 'b8100000-0000-0000-0000-0000000000f%';

-- Tenant sessions, written as the 0073 test writes them.
select set_config('akana.tenant_sign_in_switch', 'on', true);
insert into public.feature_flags (key, scope, scope_id, enabled, reason) values
  ('tenant_sign_in', 'tenant', 'b8100000-0000-0000-0000-0000000000b1', true, 'test'),
  ('tenant_sign_in', 'tenant', 'b8100000-0000-0000-0000-0000000000b2', true, 'test')
on conflict do nothing;
select set_config('akana.tenant_sign_in_switch', '', true);
insert into auth.sessions (id, user_id) values
  ('b8100000-0000-0000-0000-000000005e01', 'b8100000-0000-0000-0000-000000000001'),
  ('b8100000-0000-0000-0000-000000005e02', 'b8100000-0000-0000-0000-000000000003'),
  ('b8100000-0000-0000-0000-000000005e03', 'b8100000-0000-0000-0000-000000000003');
select public.register_tenant_session('b8100000-0000-0000-0000-000000005e01', 'b8100000-0000-0000-0000-000000000001', 'b8100000-0000-0000-0000-0000000000b1', 'books.a81.example');
select public.register_tenant_session('b8100000-0000-0000-0000-000000005e02', 'b8100000-0000-0000-0000-000000000003', 'b8100000-0000-0000-0000-0000000000b2', 'books.b81.example');
select public.register_tenant_session('b8100000-0000-0000-0000-000000005e03', 'b8100000-0000-0000-0000-000000000003', 'b8100000-0000-0000-0000-0000000000b1', 'books.a81.example');

-- ---------------------------------------------------------------------------
-- 1. Same rows. As each caller, the rows the new policies show are compared
--    with the rows the old per-row checks pass, worked out as postgres with
--    the same claims. Run in both demo states.
-- ---------------------------------------------------------------------------
\set same 'declare k text := coalesce(nullif(current_setting(''request.jwt.claims'', true), '''')::jsonb ->> ''role'', ''anon''); r text := current_user; a1 text[]; a2 text[]; p1 text[]; p2 text[]; s1 text[]; s2 text[]; begin if k <> ''anon'' then select coalesce(array_agg(id::text order by id::text), ''{}'') into a1 from public.answers; select coalesce(array_agg(id::text order by id::text), ''{}'') into p1 from public.progress_events; end if; select coalesce(array_agg(id::text order by id::text), ''{}'') into s1 from public.workbook_sections; execute ''set local role postgres''; if k = ''tenant_reader'' then select coalesce(array_agg(id::text order by id::text), ''{}'') into a2 from public.answers where tenant_scope.owns_enrolment(enrolment_id); select coalesce(array_agg(id::text order by id::text), ''{}'') into p2 from public.progress_events where tenant_scope.owns_enrolment(enrolment_id); select coalesce(array_agg(id::text order by id::text), ''{}'') into s2 from public.workbook_sections where tenant_scope.section_open(version_id, kind, free); else select coalesce(array_agg(id::text order by id::text), ''{}'') into a2 from public.answers where app.enrolment_owner(enrolment_id); select coalesce(array_agg(id::text order by id::text), ''{}'') into p2 from public.progress_events where app.enrolment_owner(enrolment_id); select coalesce(array_agg(id::text order by id::text), ''{}'') into s2 from public.workbook_sections where (((kind = ''listing'' or free) and app.workbook_is_public(app.version_workbook(version_id))) or app.can_read_workbook(app.version_workbook(version_id)) or app.has_entitlement(app.uid(), app.version_tenant(version_id), app.version_workbook(version_id), unit_number) or app.demo_open_to_reader(app.version_workbook(version_id))); end if; if k = ''anon'' then a1 := a2; p1 := p2; end if; if a1 is distinct from a2 then raise exception ''% answers differ: new % old %'', k, cardinality(a1), cardinality(a2); end if; if p1 is distinct from p2 then raise exception ''% progress differs: new % old %'', k, cardinality(p1), cardinality(p2); end if; if s1 is distinct from s2 then raise exception ''% sections differ: new % old %'', k, cardinality(s1), cardinality(s2); end if; perform set_config(''t81.seen'', current_setting(''t81.seen'', true) || format(''%s:%s/%s/%s '', coalesce(current_setting(''t81.who'', true), k), cardinality(a2), cardinality(p2), cardinality(s2)), true); execute format(''set local role %I'', r); end'
select set_config('t81.seen', '', true);

create function pg_temp.round(p_demo boolean) returns void language plpgsql as $$
begin
  -- app.demo_fully_open() is the demo switch (0070); swap it for this round.
  execute format('create or replace function app.demo_fully_open() returns boolean language sql immutable security definer set search_path = '''' as $f$ select %s $f$', case when p_demo then 'true' else 'false' end);
end $$;

select pg_temp.round(true);
select set_config('t81.who', 'anon', true); select set_config('request.jwt.claims', '{"role":"anon"}', true); set local role anon; do :'same'; reset role;
select set_config('t81.who', 'r1', true); select test_as('b8100000-0000-0000-0000-000000000001'); do :'same'; reset role;
select set_config('t81.who', 'r2', true); select test_as('b8100000-0000-0000-0000-000000000002'); do :'same'; reset role;
select set_config('t81.who', 'r3', true); select test_as('b8100000-0000-0000-0000-000000000003'); do :'same'; reset role;
select set_config('t81.who', 'r4', true); select test_as('b8100000-0000-0000-0000-000000000004'); do :'same'; reset role;
select set_config('t81.who', 'po', true); select test_as('b8100000-0000-0000-0000-000000000005'); do :'same'; reset role;
select set_config('t81.who', 'st', true); select test_as('b8100000-0000-0000-0000-000000000006', array['support']); do :'same'; reset role;
select set_config('t81.who', 'trA1', true); select test_as_tenant_reader('b8100000-0000-0000-0000-000000000001', 'b8100000-0000-0000-0000-0000000000b1'); do :'same'; reset role;
select set_config('t81.who', 'trB3', true); select test_as_tenant_reader('b8100000-0000-0000-0000-000000000003', 'b8100000-0000-0000-0000-0000000000b2'); do :'same'; reset role;
select set_config('t81.who', 'trA3', true); select test_as_tenant_reader('b8100000-0000-0000-0000-000000000003', 'b8100000-0000-0000-0000-0000000000b1'); do :'same'; reset role;
-- A tenant token naming a tenant the session is not scoped to.
select set_config('t81.who', 'trX', true); select test_as_tenant_reader('b8100000-0000-0000-0000-000000000003', 'b8100000-0000-0000-0000-0000000000b2', 'b8100000-0000-0000-0000-000000005e03'); do :'same'; reset role;
select pg_temp.round(false);
select set_config('t81.who', 'anon-', true); select set_config('request.jwt.claims', '{"role":"anon"}', true); set local role anon; do :'same'; reset role;
select set_config('t81.who', 'r3-', true); select test_as('b8100000-0000-0000-0000-000000000003'); do :'same'; reset role;
select set_config('t81.who', 'trA3-', true); select test_as_tenant_reader('b8100000-0000-0000-0000-000000000003', 'b8100000-0000-0000-0000-0000000000b1'); do :'same'; reset role;
select pg_temp.round(true);

-- The comparison was not empty: the expected counts per caller
-- (answers/progress/sections; 0 means none of theirs).
do $$ declare v text := current_setting('t81.seen'); begin
  raise notice 'visible rows: %', v;
  if position('r1:6/8/' in v) = 0 or position('trA1:3/4/' in v) = 0 or position('trB3:3/4/' in v) = 0
     or position('trA3:3/4/' in v) = 0 or position('r4:0/0/' in v) = 0 or position('trX:0/0/0 ' in v) = 0 then
    raise exception 'unexpected visible rows: %', v;
  end if;
  -- Sections differ between callers (the sets are not all the same).
  -- The org owner reads all 24 sections of org P's six workbooks, plus the
  -- listing and free unit of org Q's public w7.
  if position('po:0/0/26 ' in v) = 0 then raise exception 'org owner should read 26 sections: %', v; end if;
end $$;

-- The insert policies: own enrolment yes, another reader's no.
select test_as('b8100000-0000-0000-0000-000000000001');
insert into public.progress_events (enrolment_id, kind, ref) values ('b8100000-0000-0000-0000-0000000000f1', 'unit_opened', '1');
do $$ begin
  insert into public.progress_events (enrolment_id, kind, ref) values ('b8100000-0000-0000-0000-0000000000f3', 'unit_opened', '1');
  raise exception 'a reader wrote progress to another reader''s enrolment';
exception when insufficient_privilege then null; end $$;
reset role;
select test_as_tenant_reader('b8100000-0000-0000-0000-000000000001', 'b8100000-0000-0000-0000-0000000000b1');
insert into public.progress_events (enrolment_id, kind, ref) values ('b8100000-0000-0000-0000-0000000000f2', 'unit_opened', '1');
do $$ begin
  insert into public.progress_events (enrolment_id, kind, ref) values ('b8100000-0000-0000-0000-0000000000f1', 'unit_opened', '2');
  raise exception 'a tenant reader wrote progress to a marketplace enrolment';
exception when insufficient_privilege then null; end $$;
reset role;

-- The policies no longer call the per-row functions (the sections policy
-- keeps one, has_entitlement, for rows nothing else opened).
do $$ declare v text; begin
  select string_agg(policyname, ', ') into v from pg_policies
   where tablename in ('answers', 'progress_events', 'workbook_sections')
     and (coalesce(qual, '') || coalesce(with_check, '')) ~ '(enrolment_owner|owns_enrolment|section_open|can_read_workbook|demo_open_to_reader|workbook_is_public)';
  if v is not null then raise exception 'policies still check per row: %', v; end if;
end $$;

-- ---------------------------------------------------------------------------
-- 2. Time zones from the table.
-- ---------------------------------------------------------------------------
do $$ begin
  if (select count(*) from app.timezone_names) < 300 then raise exception 'time zone list not filled'; end if;
  if not app.valid_timezone('Europe/London') or not app.valid_timezone('America/New_York') then raise exception 'a real zone was refused'; end if;
  if app.valid_timezone('Mars/Olympus') or app.valid_timezone(null) or app.valid_timezone('') then raise exception 'a false zone was accepted'; end if;
  if exists (select 1 from pg_timezone_names t where length(t.name) <= 64 and not app.valid_timezone(t.name)) then raise exception 'a zone Postgres knows was refused'; end if;
  if position('pg_timezone_names' in pg_get_functiondef('app.valid_timezone(text)'::regprocedure)) > 0 then raise exception 'valid_timezone still scans pg_timezone_names'; end if;
end $$;

-- ---------------------------------------------------------------------------
-- 3. Reminder targets picked in SQL. r1 and r2 have reminders every day at
--    the current local hour; r2 was already reminded today; r3 at a time
--    eight hours away. Clients cannot call it.
-- ---------------------------------------------------------------------------
insert into public.today_settings (enrolment_id, user_id, reminders_on, reminder_days, reminder_time, timezone) values
  ('b8100000-0000-0000-0000-0000000000f1', 'b8100000-0000-0000-0000-000000000001', true, '{1,2,3,4,5,6,7}', date_trunc('hour', now() at time zone 'Europe/London')::time, 'Europe/London'),
  ('b8100000-0000-0000-0000-0000000000f3', 'b8100000-0000-0000-0000-000000000002', true, '{1,2,3,4,5,6,7}', date_trunc('hour', now() at time zone 'Asia/Tokyo')::time, 'Asia/Tokyo'),
  ('b8100000-0000-0000-0000-0000000000f4', 'b8100000-0000-0000-0000-000000000003', true, '{1,2,3,4,5,6,7}', (date_trunc('hour', now() at time zone 'Europe/London') + interval '8 hours')::time, 'Europe/London');
insert into public.reminder_log (user_id, enrolment_id, kind, ref, local_date) values
  ('b8100000-0000-0000-0000-000000000002', 'b8100000-0000-0000-0000-0000000000f3', 'step', 's9', (now() at time zone 'Asia/Tokyo')::date);
select test_as('b8100000-0000-0000-0000-000000000001');
do $$ begin
  perform * from public.reminder_targets_due(10);
  raise exception 'a reader called reminder_targets_due';
exception when insufficient_privilege then null; end $$;
reset role;
set local role service_role;
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
do $$ declare v text; one text; begin
  select string_agg(right(enrolment_id::text, 2) || ':' || sent_today, ',' order by enrolment_id) into v
    from public.reminder_targets_due(10) where enrolment_id::text like 'b8100000%';
  if v is distinct from 'f1:false,f3:true' then raise exception 'reminder_targets_due picked %', v; end if;
  -- Unsent readers come first, and the cap counts readers.
  select string_agg(right(enrolment_id::text, 2), ',') into one from public.reminder_targets_due(1) where enrolment_id::text like 'b8100000%';
  if one is distinct from 'f1' then raise exception 'with a cap of one reader, picked %', one; end if;
  -- Same columns as reminder_targets for the same enrolment.
  if exists (
    select 1 from public.reminder_targets() a join public.reminder_targets_due(10) b using (enrolment_id)
     where (a.user_id, a.email, a.workbook_id, a.version_id, a.safety_tier, a.last_opened_at, a.last_activity, a.sent_since_activity,
            a.reminder_days, a.reminder_time, a.timezone, a.pickup_on, a.pace, a.last_step_day, a.steps_in_last_week, a.last_reminder_day, a.last_active_day)
       is distinct from
           (b.user_id, b.email, b.workbook_id, b.version_id, b.safety_tier, b.last_opened_at, b.last_activity, b.sent_since_activity,
            b.reminder_days, b.reminder_time, b.timezone, b.pickup_on, b.pace, b.last_step_day, b.steps_in_last_week, b.last_reminder_day, b.last_active_day)) then
    raise exception 'reminder_targets_due differs from reminder_targets';
  end if;
end $$;
reset role;

-- ---------------------------------------------------------------------------
-- 4. Indexes: code expiry and the foreign keys of the large tables.
-- ---------------------------------------------------------------------------
do $$ declare missing text; begin
  select string_agg(x, ', ') into missing from unnest(array[
    'tenant_sign_in_codes_expires_idx', 'enrolments_tenant_idx', 'entitlements_tenant_idx', 'purchases_tenant_idx',
    'purchases_price_point_idx', 'royalty_lines_tenant_idx', 'royalty_lines_created_by_idx', 'org_seats_join_link_idx',
    'org_seats_entitlement_idx', 'org_seats_invitation_idx', 'gift_memberships_entitlement_idx', 'progress_events_milestone_at_idx']) x
   where to_regclass('public.' || x) is null;
  if missing is not null then raise exception 'missing indexes: %', missing; end if;
end $$;

-- ---------------------------------------------------------------------------
-- 5. Publisher roll-up: the same numbers before and after the refresh, with
--    milestones in past months and this one. Clients cannot refresh.
-- ---------------------------------------------------------------------------
insert into public.progress_events (enrolment_id, kind, ref, at) values
  ('b8100000-0000-0000-0000-0000000000f1', 'checkin_done', '1', date_trunc('month', now()) - interval '40 days'),
  ('b8100000-0000-0000-0000-0000000000f1', 'finished', null, date_trunc('month', now()) - interval '10 days'),
  ('b8100000-0000-0000-0000-0000000000f2', 'checkin_done', '1', date_trunc('month', now()) - interval '70 days'),
  ('b8100000-0000-0000-0000-0000000000f3', 'checkin_done', '1', date_trunc('month', now()) + interval '1 hour'),
  ('b8100000-0000-0000-0000-0000000000f5', 'checkin_done', '1', date_trunc('month', now()) - interval '5 days'),
  ('b8100000-0000-0000-0000-0000000000f5', 'finished', 'x', now());
create temp table t81_before as
  select * from app.dashboard_raw('b8100000-0000-0000-0000-0000000000a1', (now() - interval '6 months')::date, now()::date);
select test_as('b8100000-0000-0000-0000-000000000005');
do $$ begin
  perform public.refresh_publisher_rollup();
  raise exception 'a client refreshed the roll-up';
exception when insufficient_privilege then null; end $$;
reset role;
set local role service_role;
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
select public.refresh_publisher_rollup();
reset role;
do $$ declare d int; c int; begin
  if (select through from public.publisher_rollup_state) <> date_trunc('month', now() at time zone 'utc')::date then raise exception 'roll-up state not set'; end if;
  select count(*) into c from public.publisher_progress_months where workbook_id::text like 'b8100000%';
  if c < 3 then raise exception 'roll-up holds % rows for the fixture', c; end if;
  select count(*) into d from (
    (select * from t81_before except all
     select * from app.dashboard_raw('b8100000-0000-0000-0000-0000000000a1', (now() - interval '6 months')::date, now()::date))
    union all
    (select * from app.dashboard_raw('b8100000-0000-0000-0000-0000000000a1', (now() - interval '6 months')::date, now()::date)
     except all select * from t81_before)) x;
  if d <> 0 then raise exception 'dashboard_raw differs after the refresh (% rows)', d; end if;
  if (select sum(n) from t81_before where metric in ('finished_week_one', 'finished_final_week')) <> 6 then
    raise exception 'expected 6 milestones in the window, got %', (select sum(n) from t81_before where metric in ('finished_week_one', 'finished_final_week'));
  end if;
end $$;

rollback;
