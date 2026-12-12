-- Business terms, licence end and the staff alert (0089).
--   1. The organisation terms and DPA are in the register, in force from 26 December 2026.
--   2. Signed out: nothing read from either new table, no function to run.
--   3. Self-serve acceptance: versions in force only, own rows only, link once.
--   4. Rows are append only; the webhook attaches the organisation (service role only).
--   5. A licence agreed in writing: staff only, with a note; status for the organisation.
--   6. Licence end: the sweep ends the licence, takes the live workbook off
--      sale and out of the membership, audits it; buyers still read it; no
--      route back on sale until a new licence is active.
--   7. Staff record an end by either side; checks on party, reason and date.
--   8. The licence_ended ops kind alerts at once.
-- Each block must raise or return the expected value; a failure aborts the script.
\set ON_ERROR_STOP on

begin;

create or replace function pg_temp.as_service() returns void
language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', '', true);
  perform set_config('request.jwt.claims', '{"role": "service_role"}'::text, true);
  execute 'set local role service_role';
end $$;
grant execute on function pg_temp.as_service() to public;

create or replace function pg_temp.as_anon() returns void
language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', '', true);
  perform set_config('request.jwt.claims', '{"role": "anon"}'::text, true);
  execute 'set local role anon';
end $$;
grant execute on function pg_temp.as_anon() to public;

-- U1 buyer of the organisation plan, U2 another reader, ED a platform editor,
-- OW the publisher owner, RB a reader who bought the workbook, RN a reader who did not.
insert into auth.users (id, email) values
  ('e8900000-0000-0000-0000-000000000001', 'buyer89@test.example'),
  ('e8900000-0000-0000-0000-000000000002', 'other89@test.example'),
  ('e8900000-0000-0000-0000-000000000003', 'editor89@test.example'),
  ('e8900000-0000-0000-0000-000000000004', 'owner89@test.example'),
  ('e8900000-0000-0000-0000-000000000005', 'reader89@test.example'),
  ('e8900000-0000-0000-0000-000000000006', 'nobuy89@test.example');

insert into public.organisations (id, code, kind, legal_name, display_name, slug, country) values
  ('e8900000-0000-0000-0000-0000000000a1', 'PB-RX89A', 'publisher', 'Org 89A Ltd', 'Org 89A', 'org-89a', 'GB'),
  ('e8900000-0000-0000-0000-0000000000a2', 'PB-RX89B', 'publisher', 'Customer 89 Ltd', 'Customer 89', 'customer-89', 'GB');
insert into public.org_members (org_id, user_id, role) values
  ('e8900000-0000-0000-0000-0000000000a1', 'e8900000-0000-0000-0000-000000000004', 'owner');

-- Versions in force for this test, newer than the real ones whatever the date.
insert into public.terms_versions (doc, version, summary, is_draft, published_at, effective_at) values
  ('org_terms', 'org-test-89', 'test', false, now() - interval '20 days', now() - interval '1 minute'),
  ('org_dpa', 'org-dpa-test-89', 'test', false, now() - interval '20 days', now() - interval '1 minute'),
  ('org_terms', 'org-old-89', 'test', false, now() - interval '40 days', now() - interval '20 days');

-- ---------------------------------------------------------------------------
-- 1. The register
-- ---------------------------------------------------------------------------
do $$ begin
  if (select count(*) from public.terms_versions
       where (doc, version) in (('org_terms', 'org-1.0'), ('org_dpa', 'org-dpa-1.0'))
         and not is_draft and published_at = '2026-12-11 00:00:00+00' and effective_at = '2026-12-26 00:00:00+00') <> 2 then
    raise exception '1: the organisation terms and DPA 1.0 are not in the register as expected';
  end if;
  if (select terms_version from app.org_terms_current()) <> 'org-test-89'
     or (select dpa_version from app.org_terms_current()) <> 'org-dpa-test-89' then
    raise exception '1: the pair in force is not the newest';
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 2. Signed out
-- ---------------------------------------------------------------------------
select pg_temp.as_anon();
do $$ begin
  begin
    perform 1 from public.org_terms_acceptances;
    raise exception '2: anon read org_terms_acceptances';
  exception when insufficient_privilege then null;
  end;
  begin
    perform 1 from public.licence_offsale;
    raise exception '2: anon read licence_offsale';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.record_org_terms_acceptance('org-test-89', 'org-dpa-test-89', 'X', 'small_org_year');
    raise exception '2: anon recorded an acceptance';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.licence_end_sweep();
    raise exception '2: anon ran the licence sweep';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;
select set_config('request.jwt.claims', '', true);

-- ---------------------------------------------------------------------------
-- 3. Self-serve acceptance
-- ---------------------------------------------------------------------------
select test_as('e8900000-0000-0000-0000-000000000001');
do $$
declare v_id bigint;
begin
  begin
    perform public.record_org_terms_acceptance('org-old-89', 'org-dpa-test-89', 'Team 89', 'small_org_year');
    raise exception '3: an older terms version was accepted';
  exception when sqlstate 'AKT02' then null;
  end;
  begin
    perform public.record_org_terms_acceptance('org-1.0', 'org-dpa-1.0', 'Team 89', 'small_org_year');
    raise exception '3: a version not in force now was accepted';
  exception when sqlstate 'AKT02' then null;
  end;
  begin
    perform public.record_org_terms_acceptance('org-test-89', 'org-dpa-test-89', 'Team 89', 'church_band_9');
    raise exception '3: an unknown plan was accepted';
  exception when sqlstate 'AKT03' then null;
  end;
  begin
    perform public.record_org_terms_acceptance('org-test-89', 'org-dpa-test-89', '<b>', 'small_org_year');
    raise exception '3: a name with markup was accepted';
  exception when sqlstate 'AKT03' then null;
  end;
  v_id := public.record_org_terms_acceptance('org-test-89', 'org-dpa-test-89', 'Team 89', 'small_org_year');
  perform set_config('test89.id', v_id::text, false);
  if (select count(*) from public.org_terms_acceptances where id = v_id and org_name = 'Team 89' and context = 'checkout'
        and terms_version = 'org-test-89' and dpa_version = 'org-dpa-test-89' and org_id is null) <> 1 then
    raise exception '3: the buyer cannot see their acceptance as written';
  end if;
  -- A group licence may leave its name blank.
  perform public.record_org_terms_acceptance('org-test-89', 'org-dpa-test-89', '', 'group_licence_six');
end $$;
reset role;
select set_config('request.jwt.claims', '', true);

select test_as('e8900000-0000-0000-0000-000000000002');
do $$ begin
  if (select count(*) from public.org_terms_acceptances) <> 0 then
    raise exception '3: another reader sees the buyer''s acceptance';
  end if;
  if public.link_org_terms_acceptance(current_setting('test89.id')::bigint, 'cs_test_89a') then
    raise exception '3: another reader linked the buyer''s acceptance';
  end if;
end $$;
reset role;
select set_config('request.jwt.claims', '', true);

select test_as('e8900000-0000-0000-0000-000000000001');
do $$ begin
  if not public.link_org_terms_acceptance(current_setting('test89.id')::bigint, 'cs_test_89a') then
    raise exception '3: the buyer could not link their acceptance';
  end if;
  if public.link_org_terms_acceptance(current_setting('test89.id')::bigint, 'cs_test_89b') then
    raise exception '3: an acceptance was linked twice';
  end if;
  begin
    update public.org_terms_acceptances set org_name = 'Changed' where id = current_setting('test89.id')::bigint;
    raise exception '3: a client updated an acceptance';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.org_terms_attach(current_setting('test89.id')::bigint, 'e8900000-0000-0000-0000-000000000001', 'cs_test_89a', gen_random_uuid());
    raise exception '3: a reader ran the webhook attach';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;
select set_config('request.jwt.claims', '', true);

-- ---------------------------------------------------------------------------
-- 4. Append only, and the webhook attaches the organisation
-- ---------------------------------------------------------------------------
do $$ begin
  begin
    update public.org_terms_acceptances set terms_version = 'org-old-89' where id = current_setting('test89.id')::bigint;
    raise exception '4: the owner changed an accepted version';
  exception when insufficient_privilege then null;
  end;
  begin
    delete from public.org_terms_acceptances where id = current_setting('test89.id')::bigint;
    raise exception '4: an acceptance was deleted';
  exception when insufficient_privilege then null;
  end;
end $$;

insert into public.org_licences (id, org_id, kind, title_scope, seats_purchased, starts_at, ends_at) values
  ('e8900000-0000-0000-0000-0000000000f1', 'e8900000-0000-0000-0000-0000000000a2', 'teams', 'membership', 5, now(), now() + interval '1 year');

select pg_temp.as_service();
do $$ begin
  if public.org_terms_attach(current_setting('test89.id')::bigint, 'e8900000-0000-0000-0000-000000000002', 'cs_test_89a', 'e8900000-0000-0000-0000-0000000000f1') then
    raise exception '4: an acceptance was attached for the wrong buyer';
  end if;
  if public.org_terms_attach(current_setting('test89.id')::bigint, 'e8900000-0000-0000-0000-000000000001', 'cs_test_89z', 'e8900000-0000-0000-0000-0000000000f1') then
    raise exception '4: an acceptance was attached for the wrong session';
  end if;
  if not public.org_terms_attach(current_setting('test89.id')::bigint, 'e8900000-0000-0000-0000-000000000001', 'cs_test_89a', 'e8900000-0000-0000-0000-0000000000f1') then
    raise exception '4: the webhook could not attach the organisation';
  end if;
end $$;
reset role;
select set_config('request.jwt.claims', '', true);

do $$ begin
  if (select org_id from public.org_terms_acceptances where id = current_setting('test89.id')::bigint) <> 'e8900000-0000-0000-0000-0000000000a2' then
    raise exception '4: the organisation was not attached';
  end if;
  if not exists (select 1 from public.audit_log where action = 'org_terms.attached' and org_id = 'e8900000-0000-0000-0000-0000000000a2') then
    raise exception '4: the attachment was not audited';
  end if;
  begin
    update public.org_terms_acceptances set org_id = 'e8900000-0000-0000-0000-0000000000a1' where id = current_setting('test89.id')::bigint;
    raise exception '4: an attached organisation was changed';
  exception when insufficient_privilege then null;
  end;
end $$;
-- Deleting the account keeps the record without the person.
delete from auth.users where id = 'e8900000-0000-0000-0000-000000000002';
update public.org_terms_acceptances set user_id = null where id = current_setting('test89.id')::bigint;
do $$ begin
  if (select user_id from public.org_terms_acceptances where id = current_setting('test89.id')::bigint) is not null then
    raise exception '4: the user could not be cleared';
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 5. A licence agreed in writing
-- ---------------------------------------------------------------------------
select test_as('e8900000-0000-0000-0000-000000000004');
do $$ begin
  begin
    perform public.record_org_terms_written('e8900000-0000-0000-0000-0000000000a2', 'Signed quote');
    raise exception '5: a non-staff account recorded agreed terms';
  exception when sqlstate 'AKT01' then null;
  end;
  begin
    perform public.org_terms_status('e8900000-0000-0000-0000-0000000000a2');
    raise exception '5: another organisation''s owner read its terms status';
  exception when sqlstate 'AKT01' then null;
  end;
end $$;
reset role;
select set_config('request.jwt.claims', '', true);

select test_as('e8900000-0000-0000-0000-000000000003', array['editor']);
do $$
declare s record;
begin
  begin
    perform public.record_org_terms_written('e8900000-0000-0000-0000-0000000000a2', '');
    raise exception '5: agreed terms were recorded without a note';
  exception when sqlstate 'AKT03' then null;
  end;
  perform public.record_org_terms_written('e8900000-0000-0000-0000-0000000000a2', 'Signed quote, 3 January 2027');
  select * into s from public.org_terms_status('e8900000-0000-0000-0000-0000000000a2');
  if s.context <> 'written' or not s.is_current or s.terms_version <> 'org-test-89' then
    raise exception '5: the organisation''s terms status is wrong: %', row_to_json(s);
  end if;
  select * into s from public.org_terms_status('e8900000-0000-0000-0000-0000000000a1');
  if s.is_current or s.terms_version is not null then
    raise exception '5: an organisation that accepted nothing shows as current';
  end if;
end $$;
reset role;
select set_config('request.jwt.claims', '', true);

-- ---------------------------------------------------------------------------
-- 6. Licence end and the sweep
-- ---------------------------------------------------------------------------
insert into public.licence_texts (version, title, status, is_placeholder, content_sha256, source_file, approved_at) values
  ('9.89.0', 'Test licence', 'approved', false, repeat('b', 64), 'docs/legal/author-licence.md', now());
insert into public.books (id, org_id, slug, title) values
  ('e8900000-0000-0000-0000-0000000000b1', 'e8900000-0000-0000-0000-0000000000a1', 'book-89a', 'Book 89A');
insert into public.licences (id, ref, book_id, org_id, text_version, text_sha256, method, status, term_months, starts_at, ends_at,
                             subscription_included, cover_rights, audio_rights, warranties, signer_name, signer_capacity) values
  ('e8900000-0000-0000-0000-0000000000c1', 'LIC-89AAA', 'e8900000-0000-0000-0000-0000000000b1', 'e8900000-0000-0000-0000-0000000000a1',
   '9.89.0', repeat('b', 64), 'clickwrap', 'active', 12, now() - interval '1 year', now() - interval '1 hour', true, false, false, '{}'::jsonb,
   'Owner 89', 'Director');
insert into public.workbooks (id, code, book_id, org_id, slug, title, card_line, genre_id, depth, status, badge, is_demo, in_membership) values
  ('e8900000-0000-0000-0000-0000000000d1', 'AK-RX891', 'e8900000-0000-0000-0000-0000000000b1', 'e8900000-0000-0000-0000-0000000000a1',
   'wb-89a', 'Workbook 89A', 'Card', 'productivity', 'full', 'live', 'official', false, true);
insert into public.purchases (id, user_id, tenant_id, workbook_id, kind, stripe_checkout_session_id, currency, amount_minor, status, paid_at) values
  ('e8900000-0000-0000-0000-000000000901', 'e8900000-0000-0000-0000-000000000005', '00000000-0000-0000-0000-00000000000a',
   'e8900000-0000-0000-0000-0000000000d1', 'workbook', 'cs_test_89p', 'GBP', 999, 'paid', now() - interval '1 month');
insert into public.entitlements (id, user_id, tenant_id, workbook_id, source, purchase_id) values
  ('e8900000-0000-0000-0000-000000000911', 'e8900000-0000-0000-0000-000000000005', '00000000-0000-0000-0000-00000000000a',
   'e8900000-0000-0000-0000-0000000000d1', 'purchase', 'e8900000-0000-0000-0000-000000000901');

select pg_temp.as_service();
do $$
declare r record; n int := 0;
begin
  for r in select * from public.licence_end_sweep() loop
    if r.licence_ref = 'LIC-89AAA' then
      n := n + 1;
      if r.workbooks_off <> 1 then raise exception '6: the sweep took % workbooks off sale, not 1', r.workbooks_off; end if;
    end if;
  end loop;
  if n <> 1 then raise exception '6: the sweep did not end the licence'; end if;
  if exists (select 1 from public.licence_end_sweep() x where x.licence_ref = 'LIC-89AAA') then
    raise exception '6: the sweep ended the same licence twice';
  end if;
end $$;
reset role;
select set_config('request.jwt.claims', '', true);

do $$ begin
  if (select status from public.licences where id = 'e8900000-0000-0000-0000-0000000000c1') <> 'ended'
     or (select end_party from public.licences where id = 'e8900000-0000-0000-0000-0000000000c1') <> 'term' then
    raise exception '6: the licence is not marked ended at the end of its term';
  end if;
  if (select status || ':' || in_membership from public.workbooks where id = 'e8900000-0000-0000-0000-0000000000d1') <> 'paused:false' then
    raise exception '6: the workbook is still on sale or in the membership';
  end if;
  if (select count(*) from public.licence_offsale where workbook_id = 'e8900000-0000-0000-0000-0000000000d1' and restored_at is null
        and prior_status = 'live' and prior_in_membership) <> 1 then
    raise exception '6: no open off-sale record';
  end if;
  if not exists (select 1 from public.audit_log where action = 'workbook.licence_offsale' and target = 'workbook:e8900000-0000-0000-0000-0000000000d1')
     or not exists (select 1 from public.audit_log where action = 'licence.ended' and target = 'licence:e8900000-0000-0000-0000-0000000000c1') then
    raise exception '6: the licence end was not audited';
  end if;
  if (select status from public.entitlements where id = 'e8900000-0000-0000-0000-000000000911') <> 'active' then
    raise exception '6: the buyer lost their entitlement';
  end if;
end $$;

select test_as('e8900000-0000-0000-0000-000000000005');
do $$ begin
  if (select count(*) from public.workbooks where id = 'e8900000-0000-0000-0000-0000000000d1') <> 1 then
    raise exception '6: the buyer cannot read the workbook after the licence ended';
  end if;
end $$;
reset role;
select set_config('request.jwt.claims', '', true);

select test_as('e8900000-0000-0000-0000-000000000006');
do $$ begin
  if (select count(*) from public.workbooks where id = 'e8900000-0000-0000-0000-0000000000d1') <> 0 then
    raise exception '6: a reader who did not buy can read the off-sale workbook';
  end if;
  if (select count(*) from public.licence_offsale) <> 0 then
    raise exception '6: a reader can read off-sale records';
  end if;
end $$;
reset role;
select set_config('request.jwt.claims', '', true);

select test_as('e8900000-0000-0000-0000-000000000004');
do $$ begin
  if (select count(*) from public.licence_offsale where workbook_id = 'e8900000-0000-0000-0000-0000000000d1') <> 1 then
    raise exception '6: the publisher cannot see why its workbook came off sale';
  end if;
end $$;
reset role;
select set_config('request.jwt.claims', '', true);

select test_as('e8900000-0000-0000-0000-000000000003', array['editor']);
do $$ begin
  begin
    perform public.set_workbook_paused('e8900000-0000-0000-0000-0000000000d1', false, 'try to resume');
    raise exception '6: a workbook whose licence ended was resumed';
  exception when sqlstate 'AKS08' then null;
  end;
end $$;
reset role;
select set_config('request.jwt.claims', '', true);

do $$ begin
  begin
    update public.workbooks set in_membership = true where id = 'e8900000-0000-0000-0000-0000000000d1';
    raise exception '6: a workbook whose licence ended went back in the membership';
  exception when sqlstate 'AKS08' then null;
  end;
end $$;

-- A new active licence lets it go back on sale, and closes the record.
insert into public.licences (id, ref, book_id, org_id, text_version, text_sha256, method, status, term_months, starts_at, ends_at,
                             subscription_included, cover_rights, audio_rights, warranties, signer_name, signer_capacity) values
  ('e8900000-0000-0000-0000-0000000000c2', 'LIC-89AAB', 'e8900000-0000-0000-0000-0000000000b1', 'e8900000-0000-0000-0000-0000000000a1',
   '9.89.0', repeat('b', 64), 'clickwrap', 'active', 12, now(), now() + interval '1 year', true, false, false, '{}'::jsonb,
   'Owner 89', 'Director');
select test_as('e8900000-0000-0000-0000-000000000003', array['editor']);
select public.set_workbook_paused('e8900000-0000-0000-0000-0000000000d1', false, 'new licence signed');
reset role;
select set_config('request.jwt.claims', '', true);
do $$ begin
  if (select status from public.workbooks where id = 'e8900000-0000-0000-0000-0000000000d1') <> 'live'
     or exists (select 1 from public.licence_offsale where workbook_id = 'e8900000-0000-0000-0000-0000000000d1' and restored_at is null) then
    raise exception '6: the workbook did not go back on sale under the new licence';
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 7. Staff record an end by either side
-- ---------------------------------------------------------------------------
select test_as('e8900000-0000-0000-0000-000000000004');
do $$ begin
  begin
    perform public.licence_end_record('e8900000-0000-0000-0000-0000000000c2', null, 'author', 'Author gave notice');
    raise exception '7: the publisher recorded the end directly';
  exception when sqlstate 'AKS01' then null;
  end;
end $$;
reset role;
select set_config('request.jwt.claims', '', true);

select test_as('e8900000-0000-0000-0000-000000000003', array['editor']);
do $$ begin
  begin
    perform public.licence_end_record('e8900000-0000-0000-0000-0000000000c2', null, 'reader', 'x');
    raise exception '7: an unknown party was accepted';
  exception when sqlstate 'AKS02' then null;
  end;
  begin
    perform public.licence_end_record('e8900000-0000-0000-0000-0000000000c2', null, 'author', '');
    raise exception '7: an end was recorded without a reason';
  exception when sqlstate 'AKS02' then null;
  end;
  begin
    perform public.licence_end_record('e8900000-0000-0000-0000-0000000000c2', now() + interval '2 years', 'author', 'Notice');
    raise exception '7: an end after the term was accepted';
  exception when sqlstate 'AKS02' then null;
  end;
  begin
    perform public.licence_end_record('e8900000-0000-0000-0000-0000000000c2', now() - interval '1 day', 'author', 'Notice');
    raise exception '7: an end in the past was accepted';
  exception when sqlstate 'AKS02' then null;
  end;
  if public.licence_end_record('e8900000-0000-0000-0000-0000000000c2', now() + interval '90 days', 'author', 'Author gave 90 days notice by email') <> 'scheduled' then
    raise exception '7: a future end was not scheduled';
  end if;
  if (select status from public.workbooks where id = 'e8900000-0000-0000-0000-0000000000d1') <> 'live' then
    raise exception '7: a scheduled end took the workbook off sale early';
  end if;
  if public.licence_end_record('e8900000-0000-0000-0000-0000000000c2', null, 'akana', 'Serious breach not put right in 30 days') <> 'ended' then
    raise exception '7: an end now did not end the licence';
  end if;
end $$;
reset role;
select set_config('request.jwt.claims', '', true);
do $$ begin
  if (select status || ':' || end_party from public.licences where id = 'e8900000-0000-0000-0000-0000000000c2') <> 'ended:akana'
     or (select status from public.workbooks where id = 'e8900000-0000-0000-0000-0000000000d1') <> 'paused' then
    raise exception '7: ending now did not take the workbook off sale';
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 8. The staff alert
-- ---------------------------------------------------------------------------
select pg_temp.as_service();
do $$
declare r record;
begin
  select * into r from public.record_ops_event('licence_ended', 'licence/lic-89aaa', 'LIC-89AAA');
  if r.alert_id is null or not r.notify then
    raise exception '8: a licence end did not open an alert at once';
  end if;
end $$;
reset role;
select set_config('request.jwt.claims', '', true);

rollback;
