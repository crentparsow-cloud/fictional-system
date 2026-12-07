-- 0078 Close the doors. One block per finding; the proofs from the second
-- review (syr2/access/proofs, syr2/redteam/proofs) are ported here. Each
-- block fails on 5b21d6a and passes with 0078.
\set ON_ERROR_STOP on

-- ---------------------------------------------------------------------------
-- AC-04. No default privilege in public grants to anon or authenticated.
-- ---------------------------------------------------------------------------
do $$ declare v text; begin
  select string_agg(distinct a.grantee::regrole::text || ':' || d.defaclobjtype::text, ', ') into v
    from pg_default_acl d, aclexplode(d.defaclacl) a
   where d.defaclnamespace = 'public'::regnamespace and a.grantee in ('anon'::regrole, 'authenticated'::regrole);
  if v is not null then raise exception 'AC-04: default privileges in public still grant to %', v; end if;
end $$;
-- A table made now gets nothing for the client roles.
begin;
create table public.t78_new_table (id int);
do $$ begin
  if has_table_privilege('anon', 'public.t78_new_table', 'select') or has_table_privilege('authenticated', 'public.t78_new_table', 'insert') then
    raise exception 'AC-04: a new table in public was open to a client role';
  end if;
end $$;
rollback;

-- ---------------------------------------------------------------------------
-- AS-02. Sign-in code tries: five per code window, IP limit, service role only.
-- ---------------------------------------------------------------------------
begin;
do $$ begin
  begin perform public.signin_code_try(repeat('a', 64), null); raise exception 'AS-02: a non-service caller counted a try';
  exception when insufficient_privilege then null; end;
end $$;
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
set local role service_role;
do $$ declare i int; ok boolean; begin
  perform public.signin_code_window(repeat('a', 64));
  for i in 1..5 loop
    if not public.signin_code_try(repeat('a', 64), repeat('1', 64)) then raise exception 'AS-02: try % refused too early', i; end if;
  end loop;
  if public.signin_code_try(repeat('a', 64), repeat('1', 64)) then raise exception 'AS-02: a sixth try for one code went through'; end if;
  -- A new code opens a new window of five.
  perform public.signin_code_window(repeat('a', 64));
  if not public.signin_code_try(repeat('a', 64), repeat('1', 64)) then raise exception 'AS-02: a new code did not open a new window'; end if;
  -- The right code clears the count.
  perform public.signin_code_passed(repeat('a', 64));
  if exists (select 1 from public.signin_code_tries where key_hash = repeat('a', 64)) then raise exception 'AS-02: the count stayed after the right code'; end if;
  -- An address with no code asked for still gets five, then no more.
  for i in 1..5 loop perform public.signin_code_try(repeat('b', 64), null); end loop;
  if public.signin_code_try(repeat('b', 64), null) then raise exception 'AS-02: an address without a window took a sixth try'; end if;
  -- One IP across many addresses: 20 an hour (the existing sign-in limit per IP).
  for i in 1..20 loop
    ok := public.signin_code_try(lpad(to_hex(i), 64, 'c'), repeat('2', 64));
    if not ok then raise exception 'AS-02: IP refused at try %', i; end if;
  end loop;
  if public.signin_code_try(lpad(to_hex(99), 64, 'c'), repeat('2', 64)) then raise exception 'AS-02: one IP went past its hourly limit'; end if;
  -- A stale window starts again.
  update public.signin_code_tries set window_started_at = now() - interval '2 hours' where key_hash = repeat('b', 64);
  if not public.signin_code_try(repeat('b', 64), null) then raise exception 'AS-02: a window older than an hour still counted'; end if;
end $$;
reset role;
do $$ begin
  if has_table_privilege('anon', 'public.signin_code_tries', 'select') or has_table_privilege('authenticated', 'public.signin_code_tries', 'select') then
    raise exception 'AS-02: a client role can read signin_code_tries';
  end if;
end $$;
rollback;

-- ---------------------------------------------------------------------------
-- AC-07 (AS-03). Clearing recovery codes needs aal2, except on the recovery path.
-- ---------------------------------------------------------------------------
begin;
insert into auth.users (id, email) values
  ('ac070000-0000-0000-0000-000000000001', 'ac07@test'),
  ('ac070000-0000-0000-0000-000000000002', 'ac07b@test');
insert into auth.mfa_factors (user_id, factor_type, status) values ('ac070000-0000-0000-0000-000000000001', 'totp', 'verified');
insert into public.profiles (user_id) values ('ac070000-0000-0000-0000-000000000001'), ('ac070000-0000-0000-0000-000000000002') on conflict do nothing;
select test_as('ac070000-0000-0000-0000-000000000001');
select public.mfa_recovery_codes_issue(array(select encode(sha256(('c' || g)::bytea), 'hex') from generate_series(1, 10) g));
reset role;
select test_as('ac070000-0000-0000-0000-000000000002');
select public.mfa_recovery_codes_issue(array(select encode(sha256(('d' || g)::bytea), 'hex') from generate_series(1, 10) g));
reset role;
select set_config('request.jwt.claims', '{"sub":"ac070000-0000-0000-0000-000000000001","role":"authenticated","aal":"aal1","amr":[{"method":"otp"}]}', true);
select set_config('request.jwt.claim.sub', '', true);
set local role authenticated;
do $$ declare n int; begin
  begin
    n := public.mfa_recovery_codes_clear();
    raise exception 'AC-07: a first-factor (aal1) session deleted % recovery codes', n;
  exception when sqlstate 'AKR04' then null; end;
end $$;
reset role;
-- The recovery path: the factor is already gone, so aal1 may clear.
select set_config('request.jwt.claims', '{"sub":"ac070000-0000-0000-0000-000000000002","role":"authenticated","aal":"aal1","amr":[{"method":"otp"}]}', true);
set local role authenticated;
do $$ begin
  if public.mfa_recovery_codes_clear() <> 10 then raise exception 'AC-07: the recovery path could not clear the codes'; end if;
end $$;
reset role;
-- At aal2 the reader with a factor clears as before.
select test_as('ac070000-0000-0000-0000-000000000001');
do $$ begin
  if public.mfa_recovery_codes_clear() <> 10 then raise exception 'AC-07: an aal2 session could not clear the codes'; end if;
end $$;
rollback;

-- ---------------------------------------------------------------------------
-- AC-01. Only Akana staff make a book public domain.
-- ---------------------------------------------------------------------------
begin;
insert into auth.users (id, email) values
  ('ac010000-0000-0000-0000-000000000001', 'ac01@test'),
  ('ac010000-0000-0000-0000-000000000002', 'ac01-staff@test');
insert into public.profiles (user_id) values ('ac010000-0000-0000-0000-000000000001') on conflict do nothing;
insert into public.organisations (id, code, kind, legal_name, display_name, slug, country)
  values ('ac010000-0000-0000-0000-0000000000a1', 'PB-AC01A', 'publisher', 'AC01 Ltd', 'AC01', 'ac01', 'GB');
insert into public.org_members (org_id, user_id, role) values ('ac010000-0000-0000-0000-0000000000a1', 'ac010000-0000-0000-0000-000000000001', 'editor');
insert into public.books (id, org_id, slug, title) values ('ac010000-0000-0000-0000-0000000000b1', 'ac010000-0000-0000-0000-0000000000a1', 'ac01-book', 'In copyright');
insert into public.workbooks (id, code, book_id, org_id, slug, title, card_line, genre_id, depth, status, badge, is_demo)
  values ('ac010000-0000-0000-0000-0000000000c1', 'AK-AC01A', 'ac010000-0000-0000-0000-0000000000b1', 'ac010000-0000-0000-0000-0000000000a1',
          'ac01-wb', 'AC01', 'Card', 'productivity', 'full', 'draft', 'official', false);
create temp table t78_ids (k text primary key, v uuid);
grant all on t78_ids to authenticated;

select test_as('ac010000-0000-0000-0000-000000000001');
-- The direct update through the Data API is ignored for this column.
update public.books set rights_status = 'public_domain' where id = 'ac010000-0000-0000-0000-0000000000b1';
-- book_save: a new book asked to be public domain is stored as licensed.
insert into t78_ids
select 'new', public.book_save('ac010000-0000-0000-0000-0000000000a1', null, 'New title', null, null, null, null, 'en', '[]'::jsonb, null, null, null,
                               null, null, 'public_domain', null, false, null);
-- The publisher still says "I wrote it".
select public.book_save('ac010000-0000-0000-0000-0000000000a1', 'ac010000-0000-0000-0000-0000000000b1', 'In copyright', null, null, null, null, 'en', '[]'::jsonb,
                        null, null, null, null, null, 'own_work', null, false, null);
reset role;
do $$ begin
  if app.workbook_licence_exempt('ac010000-0000-0000-0000-0000000000c1') or app.licence_allows_membership('ac010000-0000-0000-0000-0000000000c1') then
    raise exception 'AC-01: a publisher editor made the workbook licence exempt';
  end if;
  if (select rights_status from public.books where id = (select v from t78_ids where k = 'new')) <> 'licensed' then
    raise exception 'AC-01: book_save stored public domain for a publisher';
  end if;
  if (select rights_status from public.books where id = 'ac010000-0000-0000-0000-0000000000b1') <> 'own_work' then
    raise exception 'AC-01: the publisher could not set own work';
  end if;
end $$;
-- Akana staff (platform editor) set it, and a publisher cannot undo it.
select test_as('ac010000-0000-0000-0000-000000000002', array['editor']);
update public.books set rights_status = 'public_domain' where id = 'ac010000-0000-0000-0000-0000000000b1';
reset role;
select test_as('ac010000-0000-0000-0000-000000000001');
update public.books set rights_status = 'licensed' where id = 'ac010000-0000-0000-0000-0000000000b1';
reset role;
do $$ begin
  if (select rights_status from public.books where id = 'ac010000-0000-0000-0000-0000000000b1') <> 'public_domain' then
    raise exception 'AC-01: staff could not set public domain, or the publisher undid it';
  end if;
end $$;
rollback;

-- ---------------------------------------------------------------------------
-- RT-01 and RT-02. Seat invitations and join links.
-- ---------------------------------------------------------------------------
begin;
insert into auth.users (id, email) values
  ('b7800000-0000-0000-0000-000000000001','owner78@biz.example'),
  ('b7800000-0000-0000-0000-000000000002','alice78@biz.example'),
  ('b7800000-0000-0000-0000-000000000003','mallory78@elsewhere.example'),
  ('b7800000-0000-0000-0000-000000000004','staff78@akana.example'),
  ('b7800000-0000-0000-0000-000000000005','carol78@biz.example'),
  ('b7800000-0000-0000-0000-000000000006','dan78@biz.example');
insert into public.profiles (user_id, display_name, adult_confirmed_at)
select id, email, now() from auth.users where id::text like 'b7800000%'
on conflict (user_id) do update set adult_confirmed_at = now();
create temp table t78_org (k text primary key, v uuid);
grant all on t78_org to authenticated;
select test_as('b7800000-0000-0000-0000-000000000004', array['editor']);
do $$ declare o uuid; l uuid; begin
  o := public.create_customer_organisation('business','Biz 78','Biz 78 Ltd','GB','biz-78',null,null,null,null,null,null,null);
  l := public.org_licence_create(o,'teams','membership',5, now()-interval '1 day', now()+interval '300 days', null, null);
  insert into t78_org values ('org',o),('lic',l);
end $$;
reset role;
insert into public.org_members (org_id, user_id, role) select v, 'b7800000-0000-0000-0000-000000000001', 'owner' from t78_org where k='org';

select test_as('b7800000-0000-0000-0000-000000000001');
select public.org_seat_invite((select v from t78_org where k='lic'), 'alice78@biz.example', repeat('a',64));
reset role;
select test_as('b7800000-0000-0000-0000-000000000003');
do $$ begin
  begin
    perform public.org_seat_claim(repeat('a',64), true);
    raise exception 'RT-01: a seat invitation for alice78@ was claimed by mallory78@';
  exception when sqlstate 'AKO15' then null; end;
end $$;
reset role;
select test_as('b7800000-0000-0000-0000-000000000002');
do $$ declare r record; begin
  select * into r from public.org_seat_claim(repeat('a',64), true);
  if r.seat_id is null or r.already then raise exception 'RT-01: the invited address could not claim'; end if;
end $$;
reset role;

-- RT-02. Carol joins by link, the owner removes her, the same link refuses her.
select test_as('b7800000-0000-0000-0000-000000000001');
select public.org_join_link_create((select v from t78_org where k='lic'), repeat('b',64), 30, 5, 'biz.example');
reset role;
select test_as('b7800000-0000-0000-0000-000000000005');
select seat_id from public.org_join_link_claim(repeat('b',64), true);
reset role;
select test_as('b7800000-0000-0000-0000-000000000001');
select public.org_seat_release((select id from public.org_seats where user_id='b7800000-0000-0000-0000-000000000005' and released_at is null));
reset role;
select test_as('b7800000-0000-0000-0000-000000000005');
do $$ begin
  begin
    perform * from public.org_join_link_claim(repeat('b',64), true);
    raise exception 'RT-02: a member the organisation removed took a seat again with the same join link';
  exception when sqlstate 'AKO16' then null; end;
end $$;
reset role;
-- Dan joins, leaves by himself, and may come back with the link.
select test_as('b7800000-0000-0000-0000-000000000006');
select seat_id from public.org_join_link_claim(repeat('b',64), true);
select public.org_seat_release((select id from public.org_seats where user_id='b7800000-0000-0000-0000-000000000006' and released_at is null));
do $$ declare r record; begin
  select * into r from public.org_join_link_claim(repeat('b',64), true);
  if r.seat_id is null then raise exception 'RT-02: someone who left by themselves could not come back'; end if;
end $$;
reset role;
-- The organisation can still bring Carol back with an invitation.
select test_as('b7800000-0000-0000-0000-000000000001');
select public.org_seat_invite((select v from t78_org where k='lic'), 'carol78@biz.example', repeat('c',64));
reset role;
select test_as('b7800000-0000-0000-0000-000000000005');
do $$ declare r record; begin
  select * into r from public.org_seat_claim(repeat('c',64), true);
  if r.seat_id is null then raise exception 'RT-02: an invitation could not bring a removed member back'; end if;
end $$;
reset role;
rollback;

-- ---------------------------------------------------------------------------
-- AC-02. A withdrawal recorded only in consent_history still holds on a tenant site.
-- ---------------------------------------------------------------------------
begin;
insert into auth.users (id, email) values ('ac020000-0000-0000-0000-000000000001', 'ac02@test');
insert into public.profiles (user_id, adult_confirmed_at) values ('ac020000-0000-0000-0000-000000000001', now()) on conflict do nothing;
insert into public.organisations (id, code, kind, legal_name, display_name, slug, country)
  values ('ac020000-0000-0000-0000-0000000000a1', 'PB-AC02A', 'publisher', 'AC02 Ltd', 'AC02', 'ac02', 'GB');
insert into public.tenants (id, slug, kind, org_id, name, plan)
  values ('ac020000-0000-0000-0000-0000000000b1', 'ac02', 'white_label', 'ac020000-0000-0000-0000-0000000000a1', 'AC02 Books', 'pro');
select set_config('akana.tenant_sign_in_switch', 'on', true);
insert into public.feature_flags (key, scope, scope_id, enabled, reason)
  values ('tenant_sign_in', 'tenant', 'ac020000-0000-0000-0000-0000000000b1', true, 'test');
select set_config('akana.tenant_sign_in_switch', '', true);
insert into auth.sessions (id, user_id) values ('ac020000-0000-0000-0000-0000000000e1', 'ac020000-0000-0000-0000-000000000001');
insert into public.tenant_session_scopes (session_id, user_id, tenant_id, host)
  values ('ac020000-0000-0000-0000-0000000000e1', 'ac020000-0000-0000-0000-000000000001', 'ac020000-0000-0000-0000-0000000000b1', 'books.ac02.example');
update public.profiles set health_consent_at = now(), health_consent_version = (select value #>> '{}' from public.app_config where key = 'health_consent_version')
 where user_id = 'ac020000-0000-0000-0000-000000000001';
update public.profiles set health_consent_at = null, health_consent_version = null where user_id = 'ac020000-0000-0000-0000-000000000001';
-- As on production for a withdrawal made after 0076 and before 0073.
delete from public.health_consent_withdrawals where user_id = 'ac020000-0000-0000-0000-000000000001';
do $$ begin
  if not exists (select 1 from public.consent_history where user_id = 'ac020000-0000-0000-0000-000000000001' and kind = 'health' and action = 'withdrawn') then
    raise exception 'fixture: consent_history did not record the withdrawal';
  end if;
end $$;
select set_config('t78.health_version', (select value #>> '{}' from public.app_config where key = 'health_consent_version'), true);
select test_as_tenant_reader('ac020000-0000-0000-0000-000000000001', 'ac020000-0000-0000-0000-0000000000b1');
do $$ declare ok boolean; begin
  begin
    ok := public.tenant_reader_set_health_consent(current_setting('t78.health_version'));
  exception when sqlstate 'AKH09' then ok := false; end;
  if ok then raise exception 'AC-02: a tenant session re-recorded health consent although consent_history holds a withdrawal'; end if;
end $$;
reset role;
rollback;

-- ---------------------------------------------------------------------------
-- AC-05. feature_flags: values public, who and why not.
-- ---------------------------------------------------------------------------
begin;
do $$ begin
  if has_column_privilege('anon', 'public.feature_flags', 'updated_by', 'select')
     or has_column_privilege('anon', 'public.feature_flags', 'reason', 'select')
     or has_column_privilege('authenticated', 'public.feature_flags', 'updated_by', 'select')
     or has_column_privilege('authenticated', 'public.feature_flags', 'reason', 'select') then
    raise exception 'AC-05: a client role can read feature_flags.updated_by or reason';
  end if;
  if not has_column_privilege('anon', 'public.feature_flags', 'enabled', 'select') then
    raise exception 'AC-05: anon can no longer read whether a flag is on';
  end if;
end $$;
insert into auth.users (id, email) values ('ac050000-0000-0000-0000-000000000001', 'ac05@test'), ('ac050000-0000-0000-0000-000000000002', 'ac05-staff@test');
select test_as('ac050000-0000-0000-0000-000000000001');
do $$ begin
  begin perform public.staff_feature_flags(array['demo_visible']); raise exception 'AC-05: a reader read the flag reasons';
  exception when insufficient_privilege then null; end;
end $$;
reset role;
select test_as('ac050000-0000-0000-0000-000000000002', array['owner']);
do $$ begin
  if (select count(*) from public.staff_feature_flags(array['demo_visible'])) <> 1 then raise exception 'AC-05: staff could not read the flag'; end if;
end $$;
reset role;
rollback;

-- ---------------------------------------------------------------------------
-- AC-06. Finished only by progress; Explore counts need the social proof minimum.
-- ---------------------------------------------------------------------------
begin;
insert into auth.users (id, email) values ('ac060000-0000-0000-0000-000000000001', 'ac06@test');
insert into public.profiles (user_id) values ('ac060000-0000-0000-0000-000000000001') on conflict do nothing;
insert into public.books (id, org_id, slug, title) values ('ac060000-0000-0000-0000-0000000000b1', '00000000-0000-0000-0000-000000000001', 'ac06-book', 'AC06');
insert into public.workbooks (id, code, book_id, org_id, tenant_id, slug, title, card_line, genre_id, depth, status, badge, is_demo)
  values ('ac060000-0000-0000-0000-0000000000c1', 'AK-AC06A', 'ac060000-0000-0000-0000-0000000000b1', '00000000-0000-0000-0000-000000000001',
          '00000000-0000-0000-0000-00000000000a', 'ac06-wb', 'AC06', 'Card', 'productivity', 'full', 'draft', 'official', false);
insert into public.workbook_versions (id, workbook_id, semver, content, content_hash)
  values ('ac060000-0000-0000-0000-0000000000d1', 'ac060000-0000-0000-0000-0000000000c1', '1.0.0', '{}'::jsonb, repeat('e', 64));
update public.workbooks set status = 'live', current_version_id = 'ac060000-0000-0000-0000-0000000000d1' where id = 'ac060000-0000-0000-0000-0000000000c1';
insert into public.enrolments (id, user_id, tenant_id, workbook_id, version_id)
  values ('ac060000-0000-0000-0000-0000000000e1', 'ac060000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000a',
          'ac060000-0000-0000-0000-0000000000c1', 'ac060000-0000-0000-0000-0000000000d1');
select test_as('ac060000-0000-0000-0000-000000000001');
do $$ begin
  begin
    update public.enrolments set status = 'finished', finished_at = now() where id = 'ac060000-0000-0000-0000-0000000000e1';
    raise exception 'AC-06: a reader marked a workbook finished with no progress';
  exception when insufficient_privilege then null; end;
  begin
    update public.enrolments set finished_at = now() where id = 'ac060000-0000-0000-0000-0000000000e1';
    raise exception 'AC-06: a reader set finished_at with no progress';
  exception when insufficient_privilege then null; end;
  -- Pausing is still the reader's own choice.
  update public.enrolments set status = 'paused' where id = 'ac060000-0000-0000-0000-0000000000e1';
  update public.enrolments set status = 'active' where id = 'ac060000-0000-0000-0000-0000000000e1';
end $$;
reset role;
-- One reader is below the minimum: the title shows no counts.
do $$ begin
  if exists (select 1 from public.explore_signals('00000000-0000-0000-0000-00000000000a') where workbook_id = 'ac060000-0000-0000-0000-0000000000c1') then
    raise exception 'AC-06: explore_signals showed counts below social_proof_min';
  end if;
end $$;
-- The 'finished' progress event marks the enrolment finished.
insert into public.progress_events (enrolment_id, kind) values ('ac060000-0000-0000-0000-0000000000e1', 'finished');
do $$ begin
  if (select status from public.enrolments where id = 'ac060000-0000-0000-0000-0000000000e1') <> 'finished'
     or (select finished_at from public.enrolments where id = 'ac060000-0000-0000-0000-0000000000e1') is null then
    raise exception 'AC-06: the finished event did not mark the enrolment';
  end if;
end $$;
update public.app_config set value = '1' where key = 'social_proof_min';
do $$ declare r record; begin
  select * into r from public.explore_signals('00000000-0000-0000-0000-00000000000a') where workbook_id = 'ac060000-0000-0000-0000-0000000000c1';
  if r.starts is distinct from 1::bigint or r.finishes is distinct from 1::bigint then raise exception 'AC-06: counts at the minimum are wrong: % %', r.starts, r.finishes; end if;
end $$;
rollback;

-- ---------------------------------------------------------------------------
-- AC-09. A domain pass comes only from the server.
-- ---------------------------------------------------------------------------
begin;
insert into auth.users (id, email) values ('ac090000-0000-0000-0000-000000000001', 'ac09@test');
insert into public.organisations (id, code, kind, legal_name, display_name, slug, country)
  values ('ac090000-0000-0000-0000-0000000000a1', 'PB-AC09A', 'publisher', 'AC09 Ltd', 'AC09', 'ac09', 'GB');
insert into public.tenants (id, slug, kind, org_id, name, plan)
  values ('ac090000-0000-0000-0000-0000000000b1', 'ac09', 'white_label', 'ac090000-0000-0000-0000-0000000000a1', 'AC09 Books', 'pro');
insert into public.tenant_domains (host, tenant_id) values ('books.ac09.example', 'ac090000-0000-0000-0000-0000000000b1');
select test_as('ac090000-0000-0000-0000-000000000001', array['owner']);
do $$ begin
  begin
    perform public.record_tenant_domain_check('books.ac09.example', 'ok');
    raise exception 'AC-09: a staff session recorded a pass for a host';
  exception when sqlstate 'AKD07' then null; end;
  perform public.record_tenant_domain_check('books.ac09.example', 'missing');
  begin
    perform public.record_tenant_domain_check_server('books.ac09.example', 'ok', 'staff check');
    raise exception 'AC-09: a staff session called the server path';
  exception when insufficient_privilege then null; end;
end $$;
reset role;
do $$ begin
  if (select verified_at from public.tenant_domains where host = 'books.ac09.example') is not null then
    raise exception 'AC-09: the host was verified without the server check';
  end if;
end $$;
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
set local role service_role;
do $$ begin
  if not (public.record_tenant_domain_check_server('books.ac09.example', 'ok', 'staff check') ->> 'verified')::boolean then
    raise exception 'AC-09: the server check did not verify';
  end if;
  begin
    perform public.record_tenant_domain_check_server('books.ac09.example', 'ok', 'anything');
    raise exception 'AC-09: an unknown source was accepted';
  exception when sqlstate 'AKD06' then null; end;
end $$;
reset role;
rollback;
