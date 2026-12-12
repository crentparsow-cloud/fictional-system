-- Governance and safety (0091).
--   1. Signed out and plain readers: nothing read from the two new tables, no staff function runs.
--   2. Find: support staff look an account up by email or by report reference, with a reason, audited.
--   3. Remove a message: gift message, check-in note, partner reply. Logged and audited. Unknown ids refused.
--   4. Stop a feature: gift messages, check-in notes, replies from one partner. Enforced by the database.
--   5. Suspend and restore: owners and editors only; sessions end; staff accounts refused; idempotent.
--   6. The email stamp: service role only, once. The log is append only.
--   7. The contact form takes online_safety; report references are for the service role only.
--   8. Licence end notices: the owners of the licensee organisation, service role only.
--   9. Accepting a new organisation terms version from the console: owners only, the pair in force only.
--  10. Retention: erased_at is stamped by the trigger only; the prune removes payment
--      acknowledgements, organisation terms records and moderation records after the period,
--      and nothing under a legal hold.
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

-- R1 a reader who sent a gift and has a partner, R2 another reader, SU support,
-- ED editor, ST a staff account, OW an organisation owner, OF a finance member,
-- GO an account that will be deleted.
insert into auth.users (id, email) values
  ('e9100000-0000-0000-0000-000000000001', 'reader91@test.example'),
  ('e9100000-0000-0000-0000-000000000002', 'other91@test.example'),
  ('e9100000-0000-0000-0000-000000000003', 'support91@test.example'),
  ('e9100000-0000-0000-0000-000000000004', 'editor91@test.example'),
  ('e9100000-0000-0000-0000-000000000005', 'staff91@test.example'),
  ('e9100000-0000-0000-0000-000000000006', 'owner91@test.example'),
  ('e9100000-0000-0000-0000-000000000007', 'finance91@test.example'),
  ('e9100000-0000-0000-0000-000000000008', 'gone91@test.example');
insert into public.platform_roles (user_id, role) values ('e9100000-0000-0000-0000-000000000005', 'finance');
insert into auth.sessions (user_id) values ('e9100000-0000-0000-0000-000000000001'), ('e9100000-0000-0000-0000-000000000001');

insert into public.gift_memberships (id, tenant_id, buyer_id, recipient_email, sender_name, message, months, status, stripe_checkout_session_id, currency, claim_token) values
  ('e9100000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-00000000000a', 'e9100000-0000-0000-0000-000000000001',
   'friend91@test.example', 'Ray', 'A rude message', 3, 'paid', 'cs_rx91_gift', 'GBP', repeat('g', 40));
insert into public.partners (id, user_id, reader_name, partner_name, partner_email, email_hash, share_level, invite_expires_at, status, responded_at, note) values
  ('e9100000-0000-0000-0000-0000000000b1', 'e9100000-0000-0000-0000-000000000001', 'Ray', 'Sam', 'sam91@test.example', repeat('9', 64), 3,
   now() + interval '7 days', 'accepted', now(), 'A note to Sam');
insert into public.partner_replies (id, partner_id, body) values
  ('e9100000-0000-0000-0000-0000000000c1', 'e9100000-0000-0000-0000-0000000000b1', 'A bad reply'),
  ('e9100000-0000-0000-0000-0000000000c2', 'e9100000-0000-0000-0000-0000000000b1', 'A kind reply');

-- ---------------------------------------------------------------------------
-- 1. Signed out, and a plain reader
-- ---------------------------------------------------------------------------
set local role anon;
do $$ begin
  begin perform 1 from public.account_restrictions; raise exception '1: anon read account_restrictions';
  exception when insufficient_privilege then null; end;
  begin perform 1 from public.moderation_actions; raise exception '1: anon read moderation_actions';
  exception when insufficient_privilege then null; end;
  begin insert into public.moderation_actions (action, subject, note, reason_code) values ('restricted', 'account', 'anon wrote', 'spam');
    raise exception '1: anon wrote moderation_actions';
  exception when insufficient_privilege then null; end;
  begin perform public.staff_moderation_find('reader91@test.example', 'Report 91 check'); raise exception '1: anon ran find';
  exception when insufficient_privilege then null; end;
  begin perform public.staff_restrict('account', 'e9100000-0000-0000-0000-000000000001', 'spam', 'anon tries'); raise exception '1: anon ran restrict';
  exception when insufficient_privilege then null; end;
  begin perform public.licence_end_notices(); raise exception '1: anon read licence notices';
  exception when insufficient_privilege then null; end;
  begin perform public.gift_report_ref(repeat('g', 40)); raise exception '1: anon read a gift reference';
  exception when insufficient_privilege then null; end;
  begin perform public.accept_org_terms_update('e9100000-0000-0000-0000-0000000000a1', 'x', 'y'); raise exception '1: anon accepted terms';
  exception when insufficient_privilege then null; end;
end $$;
reset role;

select test_as('e9100000-0000-0000-0000-000000000002');
do $$ begin
  if (select count(*) from public.account_restrictions) + (select count(*) from public.moderation_actions) <> 0 then
    raise exception '1: a reader saw moderation rows';
  end if;
  begin perform public.staff_moderation_find('reader91@test.example', 'Report 91 check'); raise exception '1: a reader ran find';
  exception when sqlstate 'AKM01' then null; end;
  begin perform public.staff_remove_message('gift_message', 'e9100000-0000-0000-0000-0000000000f1', 'spam', 'reader tries'); raise exception '1: a reader removed a message';
  exception when sqlstate 'AKM01' then null; end;
  begin perform public.staff_restrict('gift_message', 'e9100000-0000-0000-0000-000000000001', 'spam', 'reader tries'); raise exception '1: a reader stopped a feature';
  exception when sqlstate 'AKM01' then null; end;
  begin perform public.staff_lift_restriction(1, 'reader tries'); raise exception '1: a reader lifted';
  exception when sqlstate 'AKM01' then null; end;
  begin perform public.moderation_notified(1); raise exception '1: a reader stamped an email';
  exception when insufficient_privilege then null; end;
end $$;
reset role;
select set_config('request.jwt.claims', '', true);

-- ---------------------------------------------------------------------------
-- 2. Find
-- ---------------------------------------------------------------------------
select test_as('e9100000-0000-0000-0000-000000000003', array['support']);
do $$
declare r jsonb;
begin
  begin perform public.staff_moderation_find('reader91@test.example', 'x'); raise exception '2: a find with no reason ran';
  exception when sqlstate 'AKM02' then null; end;
  begin perform public.staff_moderation_find('not a query', 'Report 91 check'); raise exception '2: a bad query ran';
  exception when sqlstate 'AKM02' then null; end;
  r := public.staff_moderation_find('READER91@test.example', 'Report 91 by email');
  if (r ->> 'found')::boolean is not true or r ->> 'user_id' <> 'e9100000-0000-0000-0000-000000000001' then raise exception '2: email find failed: %', r; end if;
  if jsonb_array_length(r -> 'gifts') <> 1 or r #>> '{gifts,0,message}' <> 'A rude message' then raise exception '2: the gift message is missing: %', r; end if;
  if r #>> '{partner,note}' <> 'A note to Sam' or jsonb_array_length(r -> 'replies') <> 2 then raise exception '2: partner details missing: %', r; end if;
  r := public.staff_moderation_find('reply:e9100000-0000-0000-0000-0000000000c1', 'Report 91 by reference');
  if r ->> 'user_id' <> 'e9100000-0000-0000-0000-000000000001' then raise exception '2: reference find failed: %', r; end if;
  r := public.staff_moderation_find('gift:e9100000-0000-0000-0000-0000000000f1', 'Report 91 by gift');
  if r ->> 'user_id' <> 'e9100000-0000-0000-0000-000000000001' then raise exception '2: gift find failed: %', r; end if;
  r := public.staff_moderation_find('nobody91@test.example', 'Report 91 unknown');
  if (r ->> 'found')::boolean is not false then raise exception '2: an unknown address was found'; end if;
end $$;
reset role;
select set_config('request.jwt.claims', '', true);
do $$ begin
  if (select count(*) from public.audit_log where action = 'moderation.lookup' and reason like 'Report 91%') <> 4 then
    raise exception '2: lookups were not audited';
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 3. Remove a message
-- ---------------------------------------------------------------------------
select test_as('e9100000-0000-0000-0000-000000000003', array['support']);
do $$
declare r jsonb;
begin
  begin perform public.staff_remove_message('gift_message', 'e9100000-0000-0000-0000-0000000000f1', 'rude', 'Report 91 gift'); raise exception '3: a bad reason code ran';
  exception when sqlstate 'AKM02' then null; end;
  begin perform public.staff_remove_message('gift_message', 'e9100000-0000-0000-0000-0000000000f1', 'unlawful', 'x'); raise exception '3: no note ran';
  exception when sqlstate 'AKM02' then null; end;
  begin perform public.staff_remove_message('workbook', 'e9100000-0000-0000-0000-0000000000f1', 'unlawful', 'Report 91 gift'); raise exception '3: a bad kind ran';
  exception when sqlstate 'AKM02' then null; end;
  r := public.staff_remove_message('gift_message', 'e9100000-0000-0000-0000-0000000000f1', 'unlawful', 'Report 91 gift message');
  if r ->> 'notify_user' <> 'e9100000-0000-0000-0000-000000000001' or r ->> 'notify_partner' is not null then raise exception '3: gift should notify the buyer: %', r; end if;
  begin perform public.staff_remove_message('gift_message', 'e9100000-0000-0000-0000-0000000000f1', 'unlawful', 'Report 91 again'); raise exception '3: removed twice';
  exception when sqlstate 'AKM04' then null; end;
  r := public.staff_remove_message('partner_reply', 'e9100000-0000-0000-0000-0000000000c1', 'sexual_hateful', 'Report 91 reply');
  if r ->> 'notify_partner' <> 'e9100000-0000-0000-0000-0000000000b1' or r ->> 'notify_user' is not null then raise exception '3: a reply should notify the partner: %', r; end if;
  r := public.staff_remove_message('partner_note', 'e9100000-0000-0000-0000-0000000000b1', 'private_info', 'Report 91 note');
  if r ->> 'notify_user' <> 'e9100000-0000-0000-0000-000000000001' then raise exception '3: a note should notify the reader: %', r; end if;
  begin perform public.staff_remove_message('certificate_link', 'e9100000-0000-0000-0000-0000000000f1', 'spam', 'Report 91 certificate'); raise exception '3: an unknown certificate was removed';
  exception when sqlstate 'AKM04' then null; end;
end $$;
reset role;
select set_config('request.jwt.claims', '', true);
do $$ begin
  if (select message from public.gift_memberships where id = 'e9100000-0000-0000-0000-0000000000f1') is not null then raise exception '3: the gift message stayed'; end if;
  if exists (select 1 from public.partner_replies where id = 'e9100000-0000-0000-0000-0000000000c1') then raise exception '3: the reply stayed'; end if;
  if not exists (select 1 from public.partner_replies where id = 'e9100000-0000-0000-0000-0000000000c2') then raise exception '3: the other reply went'; end if;
  if (select note from public.partners where id = 'e9100000-0000-0000-0000-0000000000b1') is not null then raise exception '3: the note stayed'; end if;
  if (select count(*) from public.moderation_actions where action = 'message_removed') <> 3 then raise exception '3: removals not logged'; end if;
  if (select count(*) from public.audit_log where action = 'moderation.message_removed') <> 3 then raise exception '3: removals not audited'; end if;
  if (select ref from public.moderation_actions where subject = 'partner_reply') <> 'reply:e9100000-0000-0000-0000-0000000000c1' then raise exception '3: wrong reference'; end if;
end $$;

-- ---------------------------------------------------------------------------
-- 4. Stop a feature
-- ---------------------------------------------------------------------------
select test_as('e9100000-0000-0000-0000-000000000003', array['support']);
do $$
declare r jsonb;
begin
  r := public.staff_restrict('gift_message', 'e9100000-0000-0000-0000-000000000001', 'spam', 'Report 91 stop gifts');
  if (r ->> 'already')::boolean or r ->> 'notify_user' <> 'e9100000-0000-0000-0000-000000000001' then raise exception '4: gift stop: %', r; end if;
  r := public.staff_restrict('gift_message', 'e9100000-0000-0000-0000-000000000001', 'spam', 'Report 91 stop gifts again');
  if not (r ->> 'already')::boolean then raise exception '4: a second stop made a new row'; end if;
  perform public.staff_restrict('partner_note', 'e9100000-0000-0000-0000-000000000001', 'private_info', 'Report 91 stop notes');
  r := public.staff_restrict('partner_reply', 'e9100000-0000-0000-0000-0000000000b1', 'sexual_hateful', 'Report 91 stop replies');
  if r ->> 'notify_partner' <> 'e9100000-0000-0000-0000-0000000000b1' then raise exception '4: reply stop should tell the partner: %', r; end if;
  begin perform public.staff_restrict('partner_reply', 'e9100000-0000-0000-0000-000000000001', 'spam', 'Report 91 wrong target'); raise exception '4: a user id as partner';
  exception when sqlstate 'AKM04' then null; end;
  -- Support cannot suspend a whole account.
  begin perform public.staff_restrict('account', 'e9100000-0000-0000-0000-000000000001', 'unlawful', 'Report 91 suspend'); raise exception '4: support suspended';
  exception when sqlstate 'AKM01' then null; end;
  if (select count(*) from public.account_restrictions where lifted_at is null) <> 3 then raise exception '4: support should see three stops'; end if;
end $$;
reset role;
select set_config('request.jwt.claims', '', true);

-- Enforced in the database, whoever writes.
do $$ begin
  begin
    insert into public.gift_memberships (tenant_id, buyer_id, recipient_email, message, months, status, stripe_checkout_session_id, currency)
    values ('00000000-0000-0000-0000-00000000000a', 'e9100000-0000-0000-0000-000000000001', 'x91@test.example', 'Hello again', 3, 'pending', 'cs_rx91_two', 'GBP');
    raise exception '4: a stopped buyer sent a gift message';
  exception when sqlstate 'AKX24' then null; end;
  -- A gift with no message still goes.
  insert into public.gift_memberships (tenant_id, buyer_id, recipient_email, months, status, stripe_checkout_session_id, currency)
  values ('00000000-0000-0000-0000-00000000000a', 'e9100000-0000-0000-0000-000000000001', 'x91@test.example', 3, 'pending', 'cs_rx91_three', 'GBP');
  begin
    update public.partners set note = 'Another note' where id = 'e9100000-0000-0000-0000-0000000000b1';
    raise exception '4: a stopped reader set a note';
  exception when sqlstate 'AKP03' then null; end;
  update public.partners set share_level = 2 where id = 'e9100000-0000-0000-0000-0000000000b1';
  begin
    insert into public.partner_replies (partner_id, body) values ('e9100000-0000-0000-0000-0000000000b1', 'More');
    raise exception '4: a stopped partner replied';
  exception when sqlstate 'AKP03' then null; end;
  -- Another buyer is not affected.
  insert into public.gift_memberships (tenant_id, buyer_id, recipient_email, message, months, status, stripe_checkout_session_id, currency)
  values ('00000000-0000-0000-0000-00000000000a', 'e9100000-0000-0000-0000-000000000002', 'x91@test.example', 'Hello', 3, 'pending', 'cs_rx91_four', 'GBP');
end $$;

-- ---------------------------------------------------------------------------
-- 5. Suspend and restore
-- ---------------------------------------------------------------------------
select test_as('e9100000-0000-0000-0000-000000000004', array['editor']);
do $$
declare r jsonb; v bigint;
begin
  begin perform public.staff_restrict('account', 'e9100000-0000-0000-0000-000000000005', 'unlawful', 'Report 91 staff'); raise exception '5: a staff account was suspended';
  exception when sqlstate 'AKM05' then null; end;
  begin perform public.staff_restrict('account', 'e9100000-0000-0000-0000-0000000000ff', 'unlawful', 'Report 91 nobody'); raise exception '5: an unknown account';
  exception when sqlstate 'AKM04' then null; end;
  r := public.staff_restrict('account', 'e9100000-0000-0000-0000-000000000001', 'unlawful', 'Report 91 suspend');
  if (r ->> 'already')::boolean or (r ->> 'sessions_ended')::boolean is not true then raise exception '5: suspend: %', r; end if;
  r := public.staff_restrict('account', 'e9100000-0000-0000-0000-000000000001', 'unlawful', 'Report 91 suspend again');
  if not (r ->> 'already')::boolean then raise exception '5: suspend twice made two rows'; end if;
  v := (r ->> 'restriction_id')::bigint;
  r := public.staff_lift_restriction(v, 'Appeal 91 upheld');
  if r ->> 'feature' <> 'account' or r ->> 'notify_user' <> 'e9100000-0000-0000-0000-000000000001' then raise exception '5: restore: %', r; end if;
  begin perform public.staff_lift_restriction(v, 'Appeal 91 twice'); raise exception '5: lifted twice';
  exception when sqlstate 'AKM04' then null; end;
end $$;
reset role;
select set_config('request.jwt.claims', '', true);
do $$ begin
  if exists (select 1 from auth.sessions where user_id = 'e9100000-0000-0000-0000-000000000001') then raise exception '5: sessions were not ended'; end if;
  if (select count(*) from public.account_restrictions where feature = 'account') <> 1
     or (select lifted_at from public.account_restrictions where feature = 'account') is null then raise exception '5: the suspension row is wrong'; end if;
  if not exists (select 1 from public.audit_log where action = 'moderation.lifted') then raise exception '5: restore not audited'; end if;
end $$;

-- Support may lift a stopped feature but not restore an account.
select test_as('e9100000-0000-0000-0000-000000000004', array['editor']);
do $$ begin perform public.staff_restrict('account', 'e9100000-0000-0000-0000-000000000002', 'spam', 'Report 91 suspend two'); end $$;
reset role;
select set_config('request.jwt.claims', '', true);
select test_as('e9100000-0000-0000-0000-000000000003', array['support']);
do $$
declare v bigint;
begin
  select id into v from public.account_restrictions where feature = 'account' and lifted_at is null;
  begin perform public.staff_lift_restriction(v, 'Support tries'); raise exception '5: support restored an account';
  exception when sqlstate 'AKM01' then null; end;
  select id into v from public.account_restrictions where feature = 'gift_message' and lifted_at is null;
  perform public.staff_lift_restriction(v, 'Report 91 gifts back');
end $$;
reset role;
select set_config('request.jwt.claims', '', true);
do $$ begin
  insert into public.gift_memberships (tenant_id, buyer_id, recipient_email, message, months, status, stripe_checkout_session_id, currency)
  values ('00000000-0000-0000-0000-00000000000a', 'e9100000-0000-0000-0000-000000000001', 'x91@test.example', 'Hello again', 3, 'pending', 'cs_rx91_five', 'GBP');
  -- The suspended account counts as stopped for every feature.
  begin
    insert into public.gift_memberships (tenant_id, buyer_id, recipient_email, message, months, status, stripe_checkout_session_id, currency)
    values ('00000000-0000-0000-0000-00000000000a', 'e9100000-0000-0000-0000-000000000002', 'x91@test.example', 'Hi', 3, 'pending', 'cs_rx91_six', 'GBP');
    raise exception '5: a suspended account sent a gift message';
  exception when sqlstate 'AKX24' then null; end;
end $$;

-- ---------------------------------------------------------------------------
-- 6. The email stamp, and the log is append only
-- ---------------------------------------------------------------------------
select pg_temp.as_service();
do $$
declare v bigint;
begin
  select min(id) into v from public.moderation_actions;
  if not public.moderation_notified(v) then raise exception '6: first stamp failed'; end if;
  if public.moderation_notified(v) then raise exception '6: stamped twice'; end if;
  if (select partner_email from public.moderation_partner_contact('e9100000-0000-0000-0000-0000000000b1')) <> 'sam91@test.example' then
    raise exception '6: partner contact';
  end if;
end $$;
reset role;
select set_config('request.jwt.claims', '', true);
do $$ begin
  begin update public.moderation_actions set note = 'changed later' where id = (select min(id) from public.moderation_actions);
    raise exception '6: the log was edited';
  exception when insufficient_privilege then null; end;
  begin update public.moderation_actions set notified_at = now() + interval '1 day' where notified_at is not null;
    raise exception '6: the stamp was moved';
  exception when insufficient_privilege then null; end;
end $$;

-- ---------------------------------------------------------------------------
-- 7. Contact topic and report references
-- ---------------------------------------------------------------------------
select pg_temp.as_service();
do $$
declare v uuid;
begin
  v := public.submit_support_message_as(null, 'online_safety', 'Jo', 'jo91@test.example', 'Reference gift:x. It is rude.', true, repeat('7', 64));
  if (select topic from public.support_messages where id = v) <> 'online_safety' then raise exception '7: topic not kept'; end if;
  if public.gift_report_ref(repeat('g', 40)) is not null then raise exception '7: a gift with no message has a reference'; end if;
  if public.gift_report_ref('short') is not null then raise exception '7: a short token gave a reference'; end if;
  if public.certificate_report_ref(repeat('0', 64)) is not null then raise exception '7: an unknown certificate gave a reference'; end if;
end $$;
reset role;
select set_config('request.jwt.claims', '', true);
update public.gift_memberships set message = 'Kind words' where id = 'e9100000-0000-0000-0000-0000000000f1';
select pg_temp.as_service();
do $$ begin
  if public.gift_report_ref(repeat('g', 40)) <> 'gift:e9100000-0000-0000-0000-0000000000f1' then raise exception '7: the gift reference is wrong'; end if;
end $$;
reset role;
select set_config('request.jwt.claims', '', true);
select test_as('e9100000-0000-0000-0000-000000000002');
do $$ begin
  begin perform public.gift_report_ref(repeat('g', 40)); raise exception '7: a reader read a gift reference';
  exception when insufficient_privilege then null; end;
end $$;
reset role;
select set_config('request.jwt.claims', '', true);

-- ---------------------------------------------------------------------------
-- 8. Licence end notices
-- ---------------------------------------------------------------------------
insert into public.organisations (id, code, kind, legal_name, display_name, slug, country) values
  ('e9100000-0000-0000-0000-0000000000a1', 'PB-RX91A', 'publisher', 'Org 91A Ltd', 'Org 91A', 'org-91a', 'GB'),
  ('e9100000-0000-0000-0000-0000000000a2', 'PB-RX91B', 'publisher', 'Org 91B Ltd', 'Org 91B', 'org-91b', 'GB');
insert into public.org_members (org_id, user_id, role) values
  ('e9100000-0000-0000-0000-0000000000a1', 'e9100000-0000-0000-0000-000000000006', 'owner'),
  ('e9100000-0000-0000-0000-0000000000a1', 'e9100000-0000-0000-0000-000000000007', 'finance');
insert into public.licence_texts (version, title, status, is_placeholder, content_sha256, source_file, approved_at) values
  ('9.91.0', 'Test licence', 'approved', false, repeat('b', 64), 'docs/legal/author-licence.md', now());
insert into public.books (id, org_id, slug, title) values
  ('e9100000-0000-0000-0000-0000000000d1', 'e9100000-0000-0000-0000-0000000000a1', 'book-91a', 'Book 91A');
insert into public.licences (id, ref, book_id, org_id, text_version, text_sha256, method, status, term_months, starts_at, ends_at,
                             subscription_included, cover_rights, audio_rights, warranties, signer_name, signer_capacity) values
  ('e9100000-0000-0000-0000-0000000000e1', 'LIC-91AAA', 'e9100000-0000-0000-0000-0000000000d1', 'e9100000-0000-0000-0000-0000000000a1',
   '9.91.0', repeat('b', 64), 'clickwrap', 'active', 12, now() - interval '1 year', now() - interval '1 hour', true, false, false, '{}'::jsonb,
   'Owner 91', 'Director');
select pg_temp.as_service();
do $$
declare r record; n int;
begin
  select count(*) into n from public.licence_end_notices() x where x.licence_ref = 'LIC-91AAA';
  if n <> 0 then raise exception '8: an active licence gave a notice'; end if;
  perform public.licence_end_sweep();
  select count(*) into n from public.licence_end_notices() x where x.licence_ref = 'LIC-91AAA';
  if n <> 1 then raise exception '8: expected one owner, got %', n; end if;
  select * into r from public.licence_end_notices() x where x.licence_ref = 'LIC-91AAA';
  if r.email <> 'owner91@test.example' or r.book_title <> 'Book 91A' or r.end_party <> 'term' or r.organisation_name <> 'Org 91A' then
    raise exception '8: wrong notice row: %', row_to_json(r);
  end if;
end $$;
reset role;
select set_config('request.jwt.claims', '', true);

-- ---------------------------------------------------------------------------
-- 9. Accepting a new version from the console
-- ---------------------------------------------------------------------------
insert into public.terms_versions (doc, version, summary, is_draft, published_at, effective_at) values
  ('org_terms', 'org-test-91', 'test', false, now() - interval '20 days', now() - interval '1 minute'),
  ('org_dpa', 'org-dpa-test-91', 'test', false, now() - interval '20 days', now() - interval '1 minute');
select test_as('e9100000-0000-0000-0000-000000000007');
do $$ begin
  begin perform public.accept_org_terms_update('e9100000-0000-0000-0000-0000000000a1', 'org-test-91', 'org-dpa-test-91'); raise exception '9: finance accepted';
  exception when sqlstate 'AKT01' then null; end;
end $$;
reset role;
select set_config('request.jwt.claims', '', true);
select test_as('e9100000-0000-0000-0000-000000000006');
do $$
declare v bigint; s record;
begin
  begin perform public.accept_org_terms_update('e9100000-0000-0000-0000-0000000000a2', 'org-test-91', 'org-dpa-test-91'); raise exception '9: an owner of another organisation accepted';
  exception when sqlstate 'AKT01' then null; end;
  begin perform public.accept_org_terms_update('e9100000-0000-0000-0000-0000000000a1', 'org-1.0', 'org-dpa-1.0'); raise exception '9: an old pair accepted';
  exception when sqlstate 'AKT02' then null; end;
  select * into s from public.org_terms_status('e9100000-0000-0000-0000-0000000000a1');
  if s.is_current then raise exception '9: current before acceptance'; end if;
  v := public.accept_org_terms_update('e9100000-0000-0000-0000-0000000000a1', 'org-test-91', 'org-dpa-test-91');
  if public.accept_org_terms_update('e9100000-0000-0000-0000-0000000000a1', 'org-test-91', 'org-dpa-test-91') <> v then raise exception '9: a second accept made a new row'; end if;
  select * into s from public.org_terms_status('e9100000-0000-0000-0000-0000000000a1');
  if not s.is_current or s.context <> 'console' then raise exception '9: status after acceptance: %', row_to_json(s); end if;
end $$;
reset role;
select set_config('request.jwt.claims', '', true);
do $$ begin
  if (select count(*) from public.org_terms_acceptances where org_id = 'e9100000-0000-0000-0000-0000000000a1' and context = 'console'
        and user_id = 'e9100000-0000-0000-0000-000000000006' and attached_at is not null) <> 1 then
    raise exception '9: the console row is wrong';
  end if;
  if not exists (select 1 from public.audit_log where action = 'org_terms.accepted') then raise exception '9: not audited'; end if;
end $$;
-- Staff see the status.
select test_as('e9100000-0000-0000-0000-000000000004', array['editor']);
do $$ begin
  if not (select is_current from public.org_terms_status('e9100000-0000-0000-0000-0000000000a1')) then raise exception '9: staff do not see it current'; end if;
end $$;
reset role;
select set_config('request.jwt.claims', '', true);

-- ---------------------------------------------------------------------------
-- 10. Retention
-- ---------------------------------------------------------------------------
do $$ begin
  if (select months from public.retention_periods where key = 'org_terms_records') <> 72
     or (select months from public.retention_periods where key = 'moderation_records') <> 72 then
    raise exception '10: periods not set';
  end if;
  begin update public.org_terms_acceptances set erased_at = now() where org_id = 'e9100000-0000-0000-0000-0000000000a1';
    raise exception '10: erased_at was set by hand';
  exception when insufficient_privilege then null; end;
  begin delete from public.org_terms_acceptances where org_id = 'e9100000-0000-0000-0000-0000000000a1';
    raise exception '10: a live record was deleted';
  exception when insufficient_privilege then null; end;
end $$;

-- GO accepts at checkout (never completed) and takes a membership with a payment acknowledgement.
insert into public.org_terms_acceptances (user_id, org_name, plan, terms_version, dpa_version, context) values
  ('e9100000-0000-0000-0000-000000000008', 'Gone Group', 'small_org_year', 'org-test-91', 'org-dpa-test-91', 'checkout');
insert into public.checkout_consents (user_id, kind, version, plan)
select 'e9100000-0000-0000-0000-000000000008', w.kind, w.version, 'member_month'
  from public.checkout_consent_wordings w where w.kind = 'membership' order by w.published_at desc limit 1;
insert into public.subscription_payment_acks (checkout_consent_id, version, plan, amount_minor, currency, billing_interval, wording)
select c.id, 'pay-until-cancel-2027-01', 'member_month', 799, 'GBP', 'month', 'I understand I will pay £7.99 every month until I cancel.'
  from public.checkout_consents c where c.user_id = 'e9100000-0000-0000-0000-000000000008';

delete from auth.users where id = 'e9100000-0000-0000-0000-000000000008';
do $$ begin
  if (select erased_at from public.org_terms_acceptances where org_name = 'Gone Group') is null then raise exception '10: account deletion did not start the period'; end if;
  if (select count(*) from public.subscription_payment_acks k join public.checkout_consents c on c.id = k.checkout_consent_id
       where c.erased_at is not null and c.user_id is null) < 1 then raise exception '10: the acknowledgement did not outlive the account'; end if;
  -- The organisation's row keeps no period while the organisation exists.
  if exists (select 1 from public.org_terms_acceptances where org_id = 'e9100000-0000-0000-0000-0000000000a1' and erased_at is not null) then
    raise exception '10: a live organisation''s record was stamped';
  end if;
end $$;

-- Age the records past the period (triggers off for the setup only).
set local session_replication_role = replica;
update public.org_terms_acceptances set erased_at = now() - interval '73 months' where org_name = 'Gone Group';
update public.checkout_consents set erased_at = now() - interval '73 months' where user_id is null and erased_at is not null;
insert into public.moderation_actions (action, subject, user_id, reason_code, note, at) values
  ('restricted', 'gift_message', 'e9100000-0000-0000-0000-000000000002', 'spam', 'An old action 91', now() - interval '73 months');
update public.account_restrictions set lifted_at = now() - interval '73 months' where feature = 'gift_message' and lifted_at is not null;
set local session_replication_role = origin;

-- Under a legal hold nothing goes.
insert into public.legal_hold (reason, placed_by) values ('Test hold 91 for retention', null);
select pg_temp.as_service();
do $$
declare r jsonb;
begin
  r := public.prune_retention();
  if (r ->> 'legal_hold')::boolean is not true or (r ->> 'org_terms_records')::int <> 0 or (r ->> 'payment_acknowledgements')::int <> 0 then
    raise exception '10: pruned under a hold: %', r;
  end if;
end $$;
reset role;
select set_config('request.jwt.claims', '', true);
update public.legal_hold set released_at = now(), release_reason = 'Test hold 91 released' where released_at is null;

select pg_temp.as_service();
do $$
declare r jsonb;
begin
  r := public.prune_retention();
  if (r ->> 'org_terms_records')::int <> 1 then raise exception '10: org terms record not pruned: %', r; end if;
  if (r ->> 'payment_acknowledgements')::int < 1 then raise exception '10: acknowledgement not pruned: %', r; end if;
  if (r ->> 'moderation_records')::int < 2 then raise exception '10: moderation records not pruned: %', r; end if;
end $$;
reset role;
select set_config('request.jwt.claims', '', true);
do $$ begin
  if exists (select 1 from public.org_terms_acceptances where org_name = 'Gone Group') then raise exception '10: the old record stayed'; end if;
  if not exists (select 1 from public.org_terms_acceptances where org_id = 'e9100000-0000-0000-0000-0000000000a1') then raise exception '10: a live record went'; end if;
  if exists (select 1 from public.moderation_actions where note = 'An old action 91') then raise exception '10: the old action stayed'; end if;
  if (select count(*) from public.moderation_actions where note like 'Report 91%') < 5 then raise exception '10: recent actions went'; end if;
  if not exists (select 1 from public.account_restrictions where lifted_at is null) then raise exception '10: an active restriction went'; end if;
end $$;

-- Deleting an organisation starts its period.
delete from public.org_members where org_id = 'e9100000-0000-0000-0000-0000000000a2';
insert into public.org_terms_acceptances (org_id, org_name, plan, terms_version, dpa_version, context, recorded_by, note, attached_at) values
  ('e9100000-0000-0000-0000-0000000000a2', 'Org 91B', 'written', 'org-test-91', 'org-dpa-test-91', 'written', null, 'Agreed by email 91', now());
delete from public.organisations where id = 'e9100000-0000-0000-0000-0000000000a2';
do $$ begin
  if (select erased_at from public.org_terms_acceptances where note = 'Agreed by email 91') is null then raise exception '10: organisation deletion did not start the period'; end if;
end $$;

-- ---------------------------------------------------------------------------
-- 11. Review 3 fixes.
--   R3-04 support cannot remove words a staff account sent (refused, nothing changed).
--   R3-02 the purchase prune leaves a running membership's first purchase linked.
--   R3-03 subscription notice claims outlive the 13 months of other claims.
-- ---------------------------------------------------------------------------
insert into auth.users (id, email) values
  ('e9100000-0000-0000-0000-000000000021', 'staffgift91@test.example'),
  ('e9100000-0000-0000-0000-000000000022', 'longmember91@test.example');
insert into public.platform_roles (user_id, role) values ('e9100000-0000-0000-0000-000000000021', 'owner');
insert into public.gift_memberships (id, tenant_id, buyer_id, recipient_email, sender_name, message, months, status, stripe_checkout_session_id, currency, claim_token) values
  ('e9100000-0000-0000-0000-0000000000f9', '00000000-0000-0000-0000-00000000000a', 'e9100000-0000-0000-0000-000000000021',
   'friendstaff91@test.example', 'Own', 'A staff message 91', 3, 'paid', 'cs_rx91_gift_staff', 'GBP', repeat('s', 40));
select test_as('e9100000-0000-0000-0000-000000000003', array['support']);
do $$ begin
  begin
    perform public.staff_remove_message('gift_message', 'e9100000-0000-0000-0000-0000000000f9', 'spam', 'Report 91 staff sender');
    raise exception '11: support removed a staff account''s message';
  exception when sqlstate 'AKM05' then null; end;
end $$;
reset role;
select set_config('request.jwt.claims', '', true);
do $$ begin
  if (select message from public.gift_memberships where id = 'e9100000-0000-0000-0000-0000000000f9') is distinct from 'A staff message 91' then
    raise exception '11: the staff message changed';
  end if;
end $$;

insert into public.subscriptions (user_id, tenant_id, stripe_customer_id, stripe_subscription_id, status, plan, observed_at, current_period_end) values
  ('e9100000-0000-0000-0000-000000000022', '00000000-0000-0000-0000-00000000000a', 'cus_RV91long', 'sub_RV91long', 'active', 'member_year', now(), now() + interval '100 days'),
  ('e9100000-0000-0000-0000-000000000022', '00000000-0000-0000-0000-00000000000a', 'cus_RV91long', 'sub_RV91ended', 'canceled', 'member_year', now(), now() - interval '7 years');
update public.subscriptions set ended_at = now() - interval '7 years' where stripe_subscription_id = 'sub_RV91ended';
insert into public.purchases (tenant_id, user_id, kind, price_point_id, stripe_checkout_session_id, stripe_subscription_id, currency, amount_minor, status, paid_at, created_at) values
  ('00000000-0000-0000-0000-00000000000a', 'e9100000-0000-0000-0000-000000000022', 'membership', 'member_year', 'cs_test_RV91long', 'sub_RV91long', 'GBP', 7999, 'paid',
   now() - interval '8 years', now() - interval '8 years'),
  ('00000000-0000-0000-0000-00000000000a', 'e9100000-0000-0000-0000-000000000022', 'membership', 'member_year', 'cs_test_RV91ended', 'sub_RV91ended', 'GBP', 7999, 'paid',
   now() - interval '9 years', now() - interval '9 years');
insert into public.email_claims (dedupe_key, claimed_at) values
  ('renewal_early:sub_RV91long:2024-01-01', now() - interval '2 years'),
  ('cooling_off_notice:sub_RV91long:2024-01-02', now() - interval '2 years'),
  ('gift_sent:rv91', now() - interval '2 years'),
  ('renewal_notice:sub_RV91long:2019-01-01', now() - interval '7 years');
select pg_temp.as_service();
select public.prune_retention();
reset role;
select set_config('request.jwt.claims', '', true);
do $$ begin
  if (select stripe_subscription_id from public.purchases where stripe_checkout_session_id = 'cs_test_RV91long') is distinct from 'sub_RV91long'
     or (select user_id from public.purchases where stripe_checkout_session_id = 'cs_test_RV91long') is null then
    raise exception '11: a running membership''s purchase was anonymised';
  end if;
  if exists (select 1 from public.purchases where stripe_checkout_session_id = 'cs_test_RV91ended') then
    raise exception '11: an ended membership''s old purchase was not anonymised';
  end if;
  if (select count(*) from public.email_claims where dedupe_key in ('renewal_early:sub_RV91long:2024-01-01', 'cooling_off_notice:sub_RV91long:2024-01-02')) <> 2 then
    raise exception '11: a subscription notice record went after 13 months';
  end if;
  if exists (select 1 from public.email_claims where dedupe_key in ('gift_sent:rv91', 'renewal_notice:sub_RV91long:2019-01-01')) then
    raise exception '11: an old claim stayed';
  end if;
end $$;

rollback;
