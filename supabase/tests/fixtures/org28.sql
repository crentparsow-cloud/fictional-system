-- The organisation fixture of supabase/tests/0028_org_groups.sql, as the second review copied it
-- (syr2/access/proofs/_fixture_org28.sql). Included by 0084 with \ir; never run on its own.
\set ON_ERROR_STOP on

-- ---------------------------------------------------------------------------
-- Fixtures
-- ---------------------------------------------------------------------------
-- 001 business owner, 002 church owner, 003 leader L, 004 co-leader C,
-- 005 to 012 members M1 to M8, 013 outsider X (no seat), 014 platform
-- editor, 015 platform support, 016 church member F, 017 business viewer,
-- 018 seat holder not yet 18+ confirmed.
insert into auth.users (id, email)
select ('a0280000-0000-0000-0000-0000000000' || lpad(n::text, 2, '0'))::uuid, 'u28-' || n || '@test.example'
from generate_series(1, 18) n;
insert into public.profiles (user_id, display_name, adult_confirmed_at)
select ('a0280000-0000-0000-0000-0000000000' || lpad(n::text, 2, '0'))::uuid, 'Person ' || n, case when n = 18 then null else now() end
from generate_series(1, 18) n
on conflict (user_id) do update set adult_confirmed_at = excluded.adult_confirmed_at, display_name = excluded.display_name;

-- A publisher with three titles: p1 in the membership (three units), p2 a
-- faith title in the membership, p3 outside the membership.
insert into public.organisations (id, kind, legal_name, display_name, slug, country) values
  ('a0280000-0000-0000-0000-0000000000f1', 'publisher', 'Pub 28 Ltd', 'Pub 28', 'pub-28', 'GB');
insert into public.books (id, org_id, slug, title) values
  ('a0280000-0000-0000-0000-0000000000b1', 'a0280000-0000-0000-0000-0000000000f1', 'book-28', 'Book 28');
insert into public.workbooks (id, code, book_id, org_id, tenant_id, slug, title, card_line, genre_id, theme_id, depth, badge, is_demo, status, safety_tier, in_membership) values
  ('a0280000-0000-0000-0000-0000000000c1', 'AK-PTW81', 'a0280000-0000-0000-0000-0000000000b1', 'a0280000-0000-0000-0000-0000000000f1',
   '00000000-0000-0000-0000-00000000000a', 'wb28-one', 'Wb28 One', 'Card', 'productivity', null, 'full', 'official', false, 'live', 'none', true),
  ('a0280000-0000-0000-0000-0000000000c2', 'AK-PTW82', 'a0280000-0000-0000-0000-0000000000b1', 'a0280000-0000-0000-0000-0000000000f1',
   '00000000-0000-0000-0000-00000000000a', 'wb28-two', 'Wb28 Two', 'Card', 'personal_development', 'growing-in-faith', 'full', 'official', false, 'live', 'none', true),
  ('a0280000-0000-0000-0000-0000000000c3', 'AK-PTW83', 'a0280000-0000-0000-0000-0000000000b1', 'a0280000-0000-0000-0000-0000000000f1',
   '00000000-0000-0000-0000-00000000000a', 'wb28-three', 'Wb28 Three', 'Card', 'productivity', null, 'full', 'official', false, 'live', 'none', false);
insert into public.workbook_versions (id, workbook_id, semver, content, content_hash, published_at) values
  ('a0280000-0000-0000-0000-0000000000d1', 'a0280000-0000-0000-0000-0000000000c1', '1.0.0', '{"schema_version": "3.0"}'::jsonb, repeat('a', 64), now()),
  ('a0280000-0000-0000-0000-0000000000d2', 'a0280000-0000-0000-0000-0000000000c2', '1.0.0',
   '{"schema_version": "3.0", "units": [{"number": 1}, {"number": 2}]}'::jsonb, repeat('b', 64), now()),
  ('a0280000-0000-0000-0000-0000000000d3', 'a0280000-0000-0000-0000-0000000000c3', '1.0.0', '{"schema_version": "3.0"}'::jsonb, repeat('c', 64), now());
update public.workbooks set current_version_id = 'a0280000-0000-0000-0000-0000000000d1' where id = 'a0280000-0000-0000-0000-0000000000c1';
update public.workbooks set current_version_id = 'a0280000-0000-0000-0000-0000000000d2' where id = 'a0280000-0000-0000-0000-0000000000c2';
update public.workbooks set current_version_id = 'a0280000-0000-0000-0000-0000000000d3' where id = 'a0280000-0000-0000-0000-0000000000c3';
insert into public.workbook_sections (version_id, kind, unit_number, body, free) values
  ('a0280000-0000-0000-0000-0000000000d1', 'unit', 1, '{"number": 1}'::jsonb, true),
  ('a0280000-0000-0000-0000-0000000000d1', 'unit', 2, '{"number": 2}'::jsonb, false),
  ('a0280000-0000-0000-0000-0000000000d1', 'unit', 3, '{"number": 3}'::jsonb, false);

-- Ids made during the test, readable by every role inside this transaction.
create table public.t28_ids (k text primary key, v uuid not null);
grant select, insert on public.t28_ids to anon, authenticated, service_role;
create function public.t28(p text) returns uuid language sql stable as $$ select v from public.t28_ids where k = p $$;
grant execute on function public.t28(text) to anon, authenticated, service_role;
create function public.u28(n int) returns uuid language sql immutable as $$
  select ('a0280000-0000-0000-0000-0000000000' || lpad(n::text, 2, '0'))::uuid $$;
grant execute on function public.u28(int) to anon, authenticated, service_role;

-- Two customer organisations and a licence each, made by staff.
select test_as(public.u28(14), array['editor']);
do $$ declare v uuid; begin
  v := public.create_customer_organisation('business', 'Biz 28', 'Biz 28 Ltd', 'GB', 'biz-28');
  insert into public.t28_ids values ('biz', v);
  v := public.create_customer_organisation('church', 'St Twenty Eight', 'St 28 PCC', 'GB', 'st-28');
  insert into public.t28_ids values ('church', v);
  v := public.org_licence_create(public.t28('biz'), 'teams', 'membership', 30, now() - interval '70 days', now() + interval '300 days');
  insert into public.t28_ids values ('biz_lic', v);
  v := public.org_licence_create(public.t28('church'), 'church', 'membership', 30, now() - interval '70 days', now() + interval '300 days');
  insert into public.t28_ids values ('church_lic', v);
end $$;
reset role;

insert into public.org_members (org_id, user_id, role) values
  (public.t28('biz'), public.u28(1), 'owner'),
  (public.t28('biz'), public.u28(17), 'viewer'),
  (public.t28('church'), public.u28(2), 'owner');

-- Seats, as a claim would leave them: L, C, M1 to M8 and 018 on the
-- business licence; F and L on the church licence.
do $$ declare n int; v_ent uuid; v_lic uuid; v_seat uuid; begin
  for n in select unnest(array[3,4,5,6,7,8,9,10,11,12,18]) loop
    v_lic := public.t28('biz_lic');
    insert into public.entitlements (user_id, tenant_id, workbook_id, source, status, starts_at, ends_at, org_licence_id)
    values (public.u28(n), '00000000-0000-0000-0000-00000000000a', null, 'team_seat', 'active', now() - interval '70 days', now() + interval '300 days', v_lic)
    returning id into v_ent;
    insert into public.org_seats (licence_id, org_id, user_id, entitlement_id, roster_email)
    values (v_lic, public.t28('biz'), public.u28(n), v_ent, 'u28-' || n || '@test.example') returning id into v_seat;
    insert into public.t28_ids values ('seat' || n, v_seat);
  end loop;
  for n in select unnest(array[16, 3]) loop
    v_lic := public.t28('church_lic');
    insert into public.entitlements (user_id, tenant_id, workbook_id, source, status, starts_at, ends_at, org_licence_id)
    values (public.u28(n), '00000000-0000-0000-0000-00000000000a', null, 'team_seat', 'active', now() - interval '70 days', now() + interval '300 days', v_lic)
    returning id into v_ent;
    insert into public.org_seats (licence_id, org_id, user_id, entitlement_id, roster_email)
    values (v_lic, public.t28('church'), public.u28(n), v_ent, 'u28-' || n || '@test.example') returning id into v_seat;
    insert into public.t28_ids values ('cseat' || n, v_seat);
  end loop;
end $$;

-- M1's own work, which nobody else may reach.
insert into public.enrolments (id, user_id, tenant_id, workbook_id, version_id, started_at) values
  ('a0280000-0000-0000-0000-0000000000a1', public.u28(5), '00000000-0000-0000-0000-00000000000a',
   'a0280000-0000-0000-0000-0000000000c1', 'a0280000-0000-0000-0000-0000000000d1', now() - interval '40 days');
insert into public.answers (enrolment_id, field, sealed, key_id) values
  ('a0280000-0000-0000-0000-0000000000a1', 'exercise:ex_one.f_one', 'v2.k1.AAAA', 'k1');
insert into public.progress_events (enrolment_id, kind, ref) values
  ('a0280000-0000-0000-0000-0000000000a1', 'step_done', 'ex_one');
