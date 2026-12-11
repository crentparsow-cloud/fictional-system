-- 0080 Privacy says what the code does (fix plan 2, batch 3).
--   PO-02 erasure clears what is keyed by the person's email or name. The
--         scan from the second review (syr2/privacy-ops/scan.sql) runs over
--         every public and storage table and finds only what the privacy
--         notice says is kept.
--   PO-03 terms acceptances and checkout consents outlive the account as a
--         keyed hash, and nothing else in them can change.
--   PO-04 billing holds are recorded and released; invoices paid after the
--         request are listed for refund.
--   PO-05 one-off, gift and bundle checkouts are listed for Stripe redaction.
--   PO-06 the prune clears ended partners, unconfirmed sign-ups, expired
--         invitations and codes, email claims and old consent records;
--         the audit period is 90 days; a legal hold stops it.
--   PO-07 a data protection message is logged with a reply-by date.
--   PO-10 the roster row stays with no user and the seat is released.
--   PO-11 social proof leaves out staff and demo accounts.
--   AC-08 a tenant is suspended, exported and removed, in that order.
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

create or replace function pg_temp.as_anon() returns void
language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', '', true);
  perform set_config('request.jwt.claims', '{"role": "anon"}'::text, true);
  execute 'set local role anon';
end $$;

-- ===========================================================================
-- PO-02, PO-03, PO-10: one person across every table keyed by them
-- ===========================================================================
insert into auth.users (id, email) values
  ('e0800000-0000-0000-0000-0000000000e1', 'erase.me80@test.example'),
  ('e0800000-0000-0000-0000-0000000000e2', 'friend80@test.example');
insert into public.profiles (user_id, display_name) values
  ('e0800000-0000-0000-0000-0000000000e1', 'Zebedee Quill'), ('e0800000-0000-0000-0000-0000000000e2', 'Other Po')
on conflict (user_id) do update set display_name = excluded.display_name;
update public.profiles set health_consent_at = now(), health_consent_version = 'health-2026-10'
 where user_id = 'e0800000-0000-0000-0000-0000000000e1';

insert into public.organisations (id, code, kind, legal_name, display_name, slug, country) values
  ('e0800000-0000-0000-0000-00000000a001', 'PB-PQ801', 'publisher', 'Po Org Ltd', 'Po Org', 'po-org-80', 'GB');
insert into public.tenants (id, slug, kind, name, org_id) values
  ('e0800000-0000-0000-0000-00000000b001', 'po-tenant-80', 'white_label', 'Po Tenant', 'e0800000-0000-0000-0000-00000000a001');
insert into public.books (id, org_id, slug, title, rights_status) values
  ('e0800000-0000-0000-0000-00000000c001', 'e0800000-0000-0000-0000-00000000a001', 'po-book-80', 'Po Book', 'licensed');
insert into public.workbooks (id, code, book_id, org_id, slug, title, card_line, genre_id, safety_tier, depth, status) values
  ('e0800000-0000-0000-0000-00000000d001', 'AK-PQ801', 'e0800000-0000-0000-0000-00000000c001', 'e0800000-0000-0000-0000-00000000a001',
   'po-wb-80', 'Po WB', 'line', 'wellbeing', 'standard', 'full', 'draft');
insert into public.workbook_versions (id, workbook_id, semver, content, content_hash) values
  ('e0800000-0000-0000-0000-00000000d002', 'e0800000-0000-0000-0000-00000000d001', '1.0.0', '{}', repeat('a', 64));

insert into public.enrolments (id, user_id, tenant_id, workbook_id, version_id) values
  ('e0800000-0000-0000-0000-00000000e001', 'e0800000-0000-0000-0000-0000000000e1', '00000000-0000-0000-0000-00000000000a',
   'e0800000-0000-0000-0000-00000000d001', 'e0800000-0000-0000-0000-00000000d002');
insert into public.answers (enrolment_id, field, sealed, key_id) values ('e0800000-0000-0000-0000-00000000e001', 'f1', 'v1.SEALED', 'k1');
insert into public.support_messages (topic, name, email, message, consent_contact, user_id) values
  ('other', 'Zebedee Quill', 'erase.me80@test.example', 'I feel low and need help', true, 'e0800000-0000-0000-0000-0000000000e1');
-- Sent signed out, so only the address links it to the person.
insert into public.support_messages (topic, name, email, message, consent_contact) values
  ('worried', 'Zebedee Quill', 'Erase.Me80@test.example', 'Sent before I had an account', true);
insert into public.leads (kind, name, email, consent_contact, organisation, message) values
  ('author', 'Zebedee Quill', 'erase.me80@test.example', true, 'Quill Press', 'About my book');
insert into public.newsletter_subscribers (email, status) values ('erase.me80@test.example', 'confirmed');
insert into public.terms_acceptances (user_id, doc, version, context, was_draft)
select 'e0800000-0000-0000-0000-0000000000e1', v.doc, v.version, 'signup', v.is_draft
  from public.terms_versions v where v.doc = 'reader_terms' order by v.published_at desc nulls last limit 1;
insert into public.checkout_consents (user_id, kind, version)
select 'e0800000-0000-0000-0000-0000000000e1', w.kind, w.version
  from public.checkout_consent_wordings w where w.kind = 'workbook' limit 1;
insert into public.purchases (user_id, tenant_id, kind, stripe_checkout_session_id, currency, workbook_id) values
  ('e0800000-0000-0000-0000-0000000000e1', '00000000-0000-0000-0000-00000000000a', 'workbook', 'cs_po80_1', 'GBP', 'e0800000-0000-0000-0000-00000000d001');
-- Another reader names this person as a check-in partner. That is the other reader's record.
insert into public.partners (user_id, reader_name, partner_name, partner_email, email_hash, share_level, invite_expires_at) values
  ('e0800000-0000-0000-0000-0000000000e2', 'Other Po', 'Zebedee Quill', 'erase.me80@test.example', repeat('a', 64), 1, now() + interval '7 days');
-- A workbook gift to the person, not yet claimed.
insert into public.workbook_gifts (giver_id, workbook_id, recipient_email, recipient_norm, token_hash, quarter, expires_at) values
  ('e0800000-0000-0000-0000-0000000000e2', 'e0800000-0000-0000-0000-00000000d001', 'erase.me80@test.example', 'erase.me80@test.example',
   repeat('d', 64), '2026-Q4', now() + interval '30 days');

insert into public.org_members (org_id, user_id, role) values ('e0800000-0000-0000-0000-00000000a001', 'e0800000-0000-0000-0000-0000000000e1', 'owner');
insert into public.org_invitations (org_id, email, role, token_hash, expires_at, accepted_at, accepted_by) values
  ('e0800000-0000-0000-0000-00000000a001', 'erase.me80@test.example', 'owner', repeat('b', 64), now() + interval '7 days', now(), 'e0800000-0000-0000-0000-0000000000e1');
-- A second invitation, still open, to the same address.
insert into public.org_invitations (org_id, email, role, token_hash, expires_at) values
  ('e0800000-0000-0000-0000-00000000a001', 'erase.me80@test.example', 'viewer', repeat('9', 64), now() + interval '7 days');
insert into public.authors (slug, display_name, legal_name, user_id, org_id) values
  ('zebedee-quill-80', 'Zebedee Quill', 'Zebedee Q Legal', 'e0800000-0000-0000-0000-0000000000e1', 'e0800000-0000-0000-0000-00000000a001');
insert into public.workbook_comments (workbook_id, org_id, side, author_name, body, author_id) values
  ('e0800000-0000-0000-0000-00000000d001', 'e0800000-0000-0000-0000-00000000a001', 'org', 'Zebedee Quill', 'My note', 'e0800000-0000-0000-0000-0000000000e1');
insert into public.org_licences (id, org_id, kind, title_scope, seats_purchased, starts_at, ends_at, tenant_id) values
  ('e0800000-0000-0000-0000-00000000f001', 'e0800000-0000-0000-0000-00000000a001', 'teams', 'membership', 10, now(), now() + interval '1 year',
   'e0800000-0000-0000-0000-00000000b001');
insert into public.org_seat_invitations (org_id, licence_id, email, email_hash, token_hash, expires_at, accepted_at, accepted_by) values
  ('e0800000-0000-0000-0000-00000000a001', 'e0800000-0000-0000-0000-00000000f001', 'erase.me80@test.example', repeat('a', 64), repeat('c', 64),
   now() + interval '7 days', now(), 'e0800000-0000-0000-0000-0000000000e1');
insert into public.org_seats (id, licence_id, org_id, user_id, roster_email, claimed_at) values
  ('e0800000-0000-0000-0000-00000000f003', 'e0800000-0000-0000-0000-00000000f001', 'e0800000-0000-0000-0000-00000000a001',
   'e0800000-0000-0000-0000-0000000000e1', 'erase.me80@test.example', now());

insert into auth.sessions (id, user_id) values ('e0800000-0000-0000-0000-00000000aa01', 'e0800000-0000-0000-0000-0000000000e1');
insert into public.tenant_members (tenant_id, user_id) values ('e0800000-0000-0000-0000-00000000b001', 'e0800000-0000-0000-0000-0000000000e1');
insert into public.tenant_sign_in_codes (tenant_id, email, code_hash, expires_at) values
  ('e0800000-0000-0000-0000-00000000b001', 'erase.me80@test.example', repeat('f', 64), now() + interval '10 minutes');
insert into public.audit_log (action, target, actor) values
  ('profile.updated', 'user:e0800000-0000-0000-0000-0000000000e1', 'e0800000-0000-0000-0000-0000000000e1');

-- The deletion is due. The nightly job runs as the service role, then removes the auth user.
insert into public.account_deletion_requests (user_id, requested_at, cancel_before) values
  ('e0800000-0000-0000-0000-0000000000e1', now() - interval '8 days', now() - interval '1 day');
select pg_temp.as_service();
select count(*) from public.complete_due_deletions();
reset role;
select set_config('request.jwt.claims', '', true);
delete from auth.users where id = 'e0800000-0000-0000-0000-0000000000e1';

-- The scan. Kept on purpose, as the privacy notice says: the deletion
-- request (an id and dates), audit entries (an account id only), and the
-- other reader's check-in partner row.
do $$
declare r record; n bigint; v_left text[] := '{}';
begin
  for r in select schemaname, tablename from pg_tables where schemaname in ('public', 'storage') loop
    execute format($q$select count(*) from %I.%I t where t::text ~* '(e0800000-0000-0000-0000-0000000000e1|erase\.me80@test\.example|Zebedee|Quill Press)'$q$,
      r.schemaname, r.tablename) into n;
    if n > 0 and r.tablename not in ('audit_log', 'account_deletion_requests', 'partners') then
      v_left := v_left || (r.schemaname || '.' || r.tablename || ' (' || n || ')');
    end if;
  end loop;
  if cardinality(v_left) > 0 then
    raise exception 'PO-02: erasure left the person in %', array_to_string(v_left, ', ');
  end if;
  -- The audit entries that stay carry an id, never a name or an address.
  if exists (select 1 from public.audit_log a where a::text ~* '(erase\.me80@test\.example|Zebedee)') then
    raise exception 'PO-02: an audit entry kept a name or an address';
  end if;
end $$;

-- What stays, stays in the right shape.
do $$
declare v_hash text;
begin
  if (select count(*) from public.support_messages where name = 'Removed' and email = 'removed') <> 2 then
    raise exception 'PO-02: both contact form messages should be cleared';
  end if;
  if not exists (select 1 from public.leads where name = 'Removed' and organisation is null and message is null) then
    raise exception 'PO-02: the sales enquiry should be cleared, not deleted';
  end if;
  if exists (select 1 from public.org_invitations where org_id = 'e0800000-0000-0000-0000-00000000a001' and accepted_at is null and revoked_at is null) then
    raise exception 'PO-02: an open invitation to the person should be closed';
  end if;
  if not exists (select 1 from public.workbook_gifts where token_hash = repeat('d', 64) and status = 'cancelled' and recipient_email is null) then
    raise exception 'PO-02: the unclaimed gift to the person should be cancelled with no address';
  end if;
  if not exists (select 1 from public.authors where org_id = 'e0800000-0000-0000-0000-00000000a001' and display_name = 'Former author' and legal_name is null) then
    raise exception 'PO-02: the author row should stay with no name';
  end if;
  -- PO-03
  select subject_hash into v_hash from public.terms_acceptances where subject_hash is not null and erased_at is not null and user_id is null limit 1;
  if v_hash is null then raise exception 'PO-03: the terms acceptance should stay as a keyed hash'; end if;
  if v_hash = app.sha256_hex('e0800000-0000-0000-0000-0000000000e1') then
    raise exception 'PO-03: the hash must be keyed, not a plain hash of the id';
  end if;
  if not exists (select 1 from public.checkout_consents where subject_hash = v_hash and user_id is null) then
    raise exception 'PO-03: the checkout consent should stay under the same keyed hash';
  end if;
  if not exists (select 1 from public.consent_history where subject_hash = v_hash) then
    raise exception 'PO-03: consent history and the consent records should share one subject hash';
  end if;
  -- PO-10
  if not exists (select 1 from public.org_seats where id = 'e0800000-0000-0000-0000-00000000f003' and user_id is null
                  and released_reason = 'account_deleted' and roster_email is null) then
    raise exception 'PO-10: the roster row should stay, released, with no user';
  end if;
end $$;

-- PO-03: the rows that stay cannot be edited.
do $$ begin
  begin
    update public.terms_acceptances set version = version where user_id is null;
    raise exception 'PO-03: a kept terms acceptance was edited';
  exception when insufficient_privilege then null; end;
  begin
    update public.checkout_consents set subject_hash = repeat('0', 64) where user_id is null;
    raise exception 'PO-03: a kept checkout consent was edited';
  exception when insufficient_privilege then null; end;
end $$;

-- PO-10: an auth user removed some other way still releases the seat.
insert into auth.users (id, email) values ('e0800000-0000-0000-0000-0000000000e3', 'direct80@test.example');
insert into public.org_seats (id, licence_id, org_id, user_id, roster_email, claimed_at) values
  ('e0800000-0000-0000-0000-00000000f004', 'e0800000-0000-0000-0000-00000000f001', 'e0800000-0000-0000-0000-00000000a001',
   'e0800000-0000-0000-0000-0000000000e3', 'direct80@test.example', now());
delete from auth.users where id = 'e0800000-0000-0000-0000-0000000000e3';
do $$ begin
  if not exists (select 1 from public.org_seats where id = 'e0800000-0000-0000-0000-00000000f004' and user_id is null
                  and released_at is not null and roster_email is null) then
    raise exception 'PO-10: a seat whose user went another way should be released';
  end if;
end $$;

-- ===========================================================================
-- PO-04 and PO-05: billing holds, invoices to refund, checkouts to redact
-- ===========================================================================
insert into auth.users (id, email) values ('e0800000-0000-0000-0000-0000000000b4', 'billing80@test.example');
insert into public.subscriptions (user_id, tenant_id, stripe_customer_id, stripe_subscription_id, plan, status, observed_at) values
  ('e0800000-0000-0000-0000-0000000000b4', '00000000-0000-0000-0000-00000000000a', 'cus_b80', 'sub_b80', 'member_month', 'active', now());
insert into public.account_deletion_requests (user_id, requested_at, cancel_before) values
  ('e0800000-0000-0000-0000-0000000000b4', now() - interval '8 days', now() - interval '1 day');
insert into public.subscription_invoices (user_id, tenant_id, stripe_invoice_id, stripe_subscription_id, status, currency, amount_minor, paid_at) values
  ('e0800000-0000-0000-0000-0000000000b4', '00000000-0000-0000-0000-00000000000a', 'in_b80before', 'sub_b80', 'paid', 'GBP', 999, now() - interval '20 days'),
  ('e0800000-0000-0000-0000-0000000000b4', '00000000-0000-0000-0000-00000000000a', 'in_b80after', 'sub_b80', 'paid', 'GBP', 999, now() - interval '3 days');
insert into public.purchases (user_id, tenant_id, kind, stripe_checkout_session_id, currency, workbook_id) values
  ('e0800000-0000-0000-0000-0000000000b4', '00000000-0000-0000-0000-00000000000a', 'workbook', 'cs_b80_one', 'GBP', 'e0800000-0000-0000-0000-00000000d001');

select pg_temp.as_service();
do $$
declare v text[];
begin
  if not public.deletion_billing_hold_record('e0800000-0000-0000-0000-0000000000b4', 'sub_b80') then
    raise exception 'PO-04: the hold should be recorded';
  end if;
  if public.deletion_billing_hold_record('e0800000-0000-0000-0000-0000000000b4', 'sub_b80') then
    raise exception 'PO-04: a hold is recorded once per request';
  end if;
  if public.deletion_billing_hold_record('e0800000-0000-0000-0000-0000000000b4', 'sub_someoneelse') then
    raise exception 'PO-04: a hold names only the reader''s own subscription';
  end if;
  select array_agg(stripe_invoice_id) into v from public.due_deletion_refund_invoices() where user_id = 'e0800000-0000-0000-0000-0000000000b4';
  if v is distinct from array['in_b80after'] then
    raise exception 'PO-04: only the invoice paid after the request is refunded, got %', v;
  end if;
  select array_agg(stripe_checkout_session_id) into v from public.due_deletion_checkout_sessions() where user_id = 'e0800000-0000-0000-0000-0000000000b4';
  if v is distinct from array['cs_b80_one'] then
    raise exception 'PO-05: the one-off checkout should be listed, got %', v;
  end if;
  -- Nothing to release while the deletion stands.
  if exists (select 1 from public.deletion_billing_holds_to_release('e0800000-0000-0000-0000-0000000000b4')) then
    raise exception 'PO-04: a hold is released only after the deletion is cancelled';
  end if;
end $$;
reset role;
select set_config('request.jwt.claims', '', true);
update public.account_deletion_requests set cancelled_at = now(), cancel_before = now() + interval '1 day'
 where user_id = 'e0800000-0000-0000-0000-0000000000b4';
select pg_temp.as_service();
do $$ begin
  if (select array_agg(stripe_subscription_id) from public.deletion_billing_holds_to_release('e0800000-0000-0000-0000-0000000000b4')) is distinct from array['sub_b80'] then
    raise exception 'PO-04: the hold should be listed for release';
  end if;
  if not public.deletion_billing_hold_release('e0800000-0000-0000-0000-0000000000b4', 'sub_b80') then
    raise exception 'PO-04: the hold should be released';
  end if;
  if exists (select 1 from public.deletion_billing_holds_to_release('e0800000-0000-0000-0000-0000000000b4')) then
    raise exception 'PO-04: a released hold is not released twice';
  end if;
  if exists (select 1 from public.due_deletion_refund_invoices() where user_id = 'e0800000-0000-0000-0000-0000000000b4') then
    raise exception 'PO-04: a cancelled deletion refunds nothing';
  end if;
end $$;
reset role;
select set_config('request.jwt.claims', '', true);

-- Readers and signed-out callers reach none of it.
select test_as('e0800000-0000-0000-0000-0000000000b4');
do $$ begin
  begin perform public.due_deletion_refund_invoices(); raise exception 'PO-04: a reader listed refunds'; exception when insufficient_privilege then null; end;
  begin perform public.due_deletion_checkout_sessions(); raise exception 'PO-05: a reader listed checkouts'; exception when insufficient_privilege then null; end;
  begin perform public.deletion_billing_hold_record('e0800000-0000-0000-0000-0000000000b4', 'sub_b80'); raise exception 'PO-04: a reader wrote a hold'; exception when insufficient_privilege then null; end;
  begin perform 1 from public.deletion_billing_holds; raise exception 'PO-04: a reader read the holds'; exception when insufficient_privilege then null; end;
end $$;
reset role;
select set_config('request.jwt.claims', '', true);

-- ===========================================================================
-- PO-06: the prune
-- ===========================================================================
insert into auth.users (id, email) values ('e0800000-0000-0000-0000-0000000000a6', 'pruner80@test.example');
insert into public.partners (user_id, reader_name, partner_name, partner_email, email_hash, share_level, invite_expires_at, invited_at, status, responded_at) values
  ('e0800000-0000-0000-0000-0000000000a6', 'Pruner', 'Sam', 'declined80@test.example', repeat('e', 64), 1, now() - interval '8 months', now() - interval '9 months', 'declined', now() - interval '8 months');
insert into public.newsletter_subscribers (email, status, created_at) values
  ('pending80old@test.example', 'pending', now() - interval '3 months'),
  ('pending80new@test.example', 'pending', now() - interval '2 days');
insert into public.org_invitations (org_id, email, role, token_hash, created_at, expires_at) values
  ('e0800000-0000-0000-0000-00000000a001', 'expired80@test.example', 'viewer', repeat('8', 64), now() - interval '6 months', now() - interval '5 months');
insert into public.org_seat_invitations (org_id, licence_id, email, email_hash, token_hash, created_at, expires_at) values
  ('e0800000-0000-0000-0000-00000000a001', 'e0800000-0000-0000-0000-00000000f001', 'seatexpired80@test.example', repeat('7', 64), repeat('6', 64),
   now() - interval '6 months', now() - interval '5 months');
insert into public.workbook_gifts (giver_id, workbook_id, recipient_email, recipient_norm, token_hash, quarter, status, created_at, expires_at) values
  ('e0800000-0000-0000-0000-0000000000a6', 'e0800000-0000-0000-0000-00000000d001', null, 'giftexpired80@test.example', repeat('5', 64), '2026-Q2', 'expired',
   now() - interval '6 months', now() - interval '5 months');
insert into public.tenant_sign_in_codes (tenant_id, email, code_hash, expires_at, created_at, window_started_at) values
  ('e0800000-0000-0000-0000-00000000b001', 'oldcode80@test.example', repeat('4', 64), now() - interval '2 days', now() - interval '2 days', now() - interval '2 days');
insert into public.email_claims (dedupe_key, claimed_at) values ('po80:old', now() - interval '14 months'), ('po80:new', now() - interval '1 day');
insert into public.audit_log (action, target, at) values
  ('support.status', 'po80-old-ordinary', now() - interval '100 days'),
  ('support.status', 'po80-new-ordinary', now() - interval '10 days'),
  ('account.deletion_requested', 'po80-old-deletion', now() - interval '100 days');
-- A kept consent record of an account deleted 7 years ago.
alter table public.terms_acceptances disable trigger terms_acceptances_append_only;
update public.terms_acceptances set erased_at = now() - interval '73 months' where subject_hash is not null;
alter table public.terms_acceptances enable trigger terms_acceptances_append_only;

do $$ begin
  if (select days from public.retention_periods where key = 'audit_log') is distinct from 90 then
    raise exception 'PO-06: the audit period should be 90 days, as the notice says';
  end if;
end $$;

-- A legal hold stops all of it.
insert into public.legal_hold (reason) values ('Held for the 0080 prune test');
select pg_temp.as_service();
do $$ declare r jsonb := public.prune_retention(); begin
  if not coalesce((r ->> 'legal_hold')::boolean, false) then raise exception 'PO-06: a legal hold should stop the prune'; end if;
end $$;
reset role;
select set_config('request.jwt.claims', '', true);
do $$ begin
  if not exists (select 1 from public.email_claims where dedupe_key = 'po80:old')
     or not exists (select 1 from public.partners where partner_email = 'declined80@test.example') then
    raise exception 'PO-06: something was pruned under a legal hold';
  end if;
end $$;
update public.legal_hold set released_at = now(), release_reason = 'Released for the 0080 prune test' where released_at is null;

select pg_temp.as_service();
select public.prune_retention();
reset role;
select set_config('request.jwt.claims', '', true);
do $$ begin
  if exists (select 1 from public.partners where partner_email = 'declined80@test.example') then raise exception 'PO-06: a declined partner''s address should go'; end if;
  if not exists (select 1 from public.partners where user_id = 'e0800000-0000-0000-0000-0000000000a6') then raise exception 'PO-06: the partner row stays with the reader'; end if;
  if exists (select 1 from public.newsletter_subscribers where email = 'pending80old@test.example') then raise exception 'PO-06: an old unconfirmed sign-up should go'; end if;
  if not exists (select 1 from public.newsletter_subscribers where email = 'pending80new@test.example') then raise exception 'PO-06: a new unconfirmed sign-up stays'; end if;
  if exists (select 1 from public.org_invitations where email = 'expired80@test.example') then raise exception 'PO-06: an expired invitation should go'; end if;
  if exists (select 1 from public.org_seat_invitations where email = 'seatexpired80@test.example') then raise exception 'PO-06: an expired seat invitation should go'; end if;
  if exists (select 1 from public.workbook_gifts where recipient_norm = 'giftexpired80@test.example') then raise exception 'PO-06: an ended gift should lose its address'; end if;
  if exists (select 1 from public.tenant_sign_in_codes where email = 'oldcode80@test.example') then raise exception 'PO-06: an expired tenant code should go'; end if;
  if exists (select 1 from public.email_claims where dedupe_key = 'po80:old') then raise exception 'ST-07: an old email claim should go'; end if;
  if not exists (select 1 from public.email_claims where dedupe_key = 'po80:new') then raise exception 'ST-07: a recent email claim stays'; end if;
  if exists (select 1 from public.audit_log where target = 'po80-old-ordinary') then raise exception 'PO-06: an ordinary audit entry older than 90 days should go'; end if;
  if not exists (select 1 from public.audit_log where target = 'po80-new-ordinary') then raise exception 'PO-06: a recent audit entry stays'; end if;
  if not exists (select 1 from public.audit_log where target = 'po80-old-deletion') then raise exception 'PO-06: a deletion audit entry is never pruned'; end if;
  if exists (select 1 from public.terms_acceptances where subject_hash is not null and erased_at < now() - interval '72 months') then
    raise exception 'PO-03: a consent record 72 months after deletion should go';
  end if;
end $$;

-- ===========================================================================
-- PO-07: a data protection message is logged with its reply-by date
-- ===========================================================================
select pg_temp.as_service();
select public.submit_support_message_as(null, 'data_protection', 'Dee Pee', 'dp80@test.example', 'Please send me a copy of my data.', true, repeat('3', 64));
reset role;
select set_config('request.jwt.claims', '', true);
do $$
declare r public.data_protection_requests; m uuid;
begin
  select id into m from public.support_messages where email = 'dp80@test.example';
  select * into r from public.data_protection_requests where support_message_id = m;
  if r.id is null then raise exception 'PO-07: the request should be logged'; end if;
  if r.respond_by <> r.received_at + interval '1 month' then raise exception 'PO-07: a reply is due one month after receipt'; end if;
  if r.reference !~ '^DP-[0-9A-F]{10}$' then raise exception 'PO-07: the reference should be DP- and ten characters'; end if;
end $$;
select pg_temp.as_service();
do $$ declare m uuid; begin
  select id into m from public.support_messages where email = 'dp80@test.example';
  if not public.data_protection_acknowledged(m) then raise exception 'PO-07: the acknowledgement should be recorded'; end if;
  if public.data_protection_acknowledged(m) then raise exception 'PO-07: the acknowledgement is recorded once'; end if;
end $$;
reset role;
select set_config('request.jwt.claims', '', true);
-- The log outlives the message.
delete from public.support_messages where email = 'dp80@test.example';
do $$ begin
  if not exists (select 1 from public.data_protection_requests where support_message_id is null and acknowledged_at is not null) then
    raise exception 'PO-07: the log should outlive the message';
  end if;
end $$;
select test_as('e0800000-0000-0000-0000-0000000000a6');
do $$ begin
  if exists (select 1 from public.data_protection_requests) then raise exception 'PO-07: a reader read the log'; end if;
  begin perform public.data_protection_close((select id from public.data_protection_requests limit 1), 'answered');
    raise exception 'PO-07: a reader closed a request';
  exception when insufficient_privilege then null; end;
end $$;
reset role;
select set_config('request.jwt.claims', '', true);

-- ===========================================================================
-- PO-11: social proof leaves out staff and demo accounts
-- ===========================================================================
update public.app_config set value = '1' where key = 'social_proof_min';
-- The go-live checks are not what this tests; they are skipped for this one row.
alter table public.workbooks disable trigger user;
update public.workbooks set status = 'live', safety_tier = 'none' where id = 'e0800000-0000-0000-0000-00000000d001';
alter table public.workbooks enable trigger user;
insert into auth.users (id, email) values
  ('e0800000-0000-0000-0000-0000000000c1', 'real80a@test.example'),
  ('e0800000-0000-0000-0000-0000000000c2', 'staff80@test.example'),
  ('e0800000-0000-0000-0000-0000000000c3', 'demo80@test.example');
insert into public.platform_roles (user_id, role) values ('e0800000-0000-0000-0000-0000000000c2', 'support');
insert into public.demo_accounts (user_id, kind) values ('e0800000-0000-0000-0000-0000000000c3', 'author');
insert into public.enrolments (user_id, tenant_id, workbook_id, version_id)
select u, '00000000-0000-0000-0000-00000000000a', 'e0800000-0000-0000-0000-00000000d001', 'e0800000-0000-0000-0000-00000000d002'
  from unnest(array['e0800000-0000-0000-0000-0000000000c1', 'e0800000-0000-0000-0000-0000000000c2', 'e0800000-0000-0000-0000-0000000000c3']::uuid[]) u;
select pg_temp.as_service();
select public.refresh_social_proof();
reset role;
select set_config('request.jwt.claims', '', true);
do $$ begin
  -- One real reader is not above a threshold of one: no line at all.
  if exists (select 1 from public.social_proof_counts where workbook_id = 'e0800000-0000-0000-0000-00000000d001') then
    raise exception 'PO-11: staff and demo accounts were counted';
  end if;
end $$;

-- ===========================================================================
-- AC-08: tenant offboarding
-- ===========================================================================
insert into auth.users (id, email) values
  ('e0800000-0000-0000-0000-0000000000d1', 'owner80@test.example'),
  ('e0800000-0000-0000-0000-0000000000d2', 'tenantreader80@test.example');
insert into public.tenant_domains (host, tenant_id, verified_at) values ('read.po80.example', 'e0800000-0000-0000-0000-00000000b001', now());
insert into public.tenant_listings (tenant_id, workbook_id) values ('e0800000-0000-0000-0000-00000000b001', 'e0800000-0000-0000-0000-00000000d001');
insert into public.tenant_members (tenant_id, user_id) values ('e0800000-0000-0000-0000-00000000b001', 'e0800000-0000-0000-0000-0000000000d2');
insert into auth.sessions (id, user_id) values ('e0800000-0000-0000-0000-00000000aa02', 'e0800000-0000-0000-0000-0000000000d2');
insert into public.tenant_session_scopes (session_id, user_id, tenant_id, host) values
  ('e0800000-0000-0000-0000-00000000aa02', 'e0800000-0000-0000-0000-0000000000d2', 'e0800000-0000-0000-0000-00000000b001', 'read.po80.example');

-- Only a platform owner.
select test_as('e0800000-0000-0000-0000-0000000000d2', array['support']);
do $$ begin
  begin perform public.staff_tenant_suspend('e0800000-0000-0000-0000-00000000b001', 'Support staff trying it');
    raise exception 'AC-08: support staff suspended a tenant';
  exception when insufficient_privilege then null; end;
  begin perform public.staff_tenant_export('e0800000-0000-0000-0000-00000000b001');
    raise exception 'AC-08: support staff exported a tenant';
  exception when insufficient_privilege then null; end;
end $$;
reset role;
select set_config('request.jwt.claims', '', true);

select test_as('e0800000-0000-0000-0000-0000000000d1', array['owner']);
do $$
declare v jsonb;
begin
  -- Not before it is suspended and exported.
  begin perform public.staff_tenant_remove('e0800000-0000-0000-0000-00000000b001', 'po-tenant-80', 'Removing before suspending');
    raise exception 'AC-08: an active tenant was removed';
  exception when object_not_in_prerequisite_state then null; end;
  if public.staff_tenant_suspend('e0800000-0000-0000-0000-00000000b001', 'Owner asked to close the site') <> 'suspended' then
    raise exception 'AC-08: the tenant should be suspended';
  end if;
  begin perform public.staff_tenant_remove('e0800000-0000-0000-0000-00000000b001', 'po-tenant-80', 'Removing before the export');
    raise exception 'AC-08: a tenant was removed with no export';
  exception when object_not_in_prerequisite_state then null; end;
  v := public.staff_tenant_export('e0800000-0000-0000-0000-00000000b001');
  if jsonb_array_length(v -> 'readers') <> 1 or not (v -> 'readers') @> '[{"email": "tenantreader80@test.example"}]'::jsonb then
    raise exception 'AC-08: the export should list the readers, got %', v -> 'readers';
  end if;
  if not (v -> 'catalogue') @> '[{"code": "AK-PQ801"}]'::jsonb or not (v -> 'domains') @> '[{"host": "read.po80.example"}]'::jsonb then
    raise exception 'AC-08: the export should carry the catalogue and the domains';
  end if;
  if v::text ~ '(sealed|answers|v1\.SEALED)' then raise exception 'AC-08: the export must not carry any answer'; end if;
  begin perform public.staff_tenant_remove('e0800000-0000-0000-0000-00000000b001', 'wrong-slug', 'Removing with the wrong slug');
    raise exception 'AC-08: the slug was not checked';
  exception when check_violation then null; end;
  v := public.staff_tenant_remove('e0800000-0000-0000-0000-00000000b001', 'po-tenant-80', 'Owner asked to close the site');
  if v ->> 'status' <> 'closed' or (v ->> 'domains')::int <> 1 or (v ->> 'members')::int <> 1 then
    raise exception 'AC-08: unexpected removal result %', v;
  end if;
end $$;
reset role;
select set_config('request.jwt.claims', '', true);
do $$ begin
  if (select status from public.tenants where id = 'e0800000-0000-0000-0000-00000000b001') <> 'closed' then raise exception 'AC-08: the tenant should be closed'; end if;
  if exists (select 1 from public.tenant_domains where tenant_id = 'e0800000-0000-0000-0000-00000000b001') then raise exception 'AC-08: domains should go'; end if;
  if exists (select 1 from public.tenant_session_scopes where tenant_id = 'e0800000-0000-0000-0000-00000000b001') then raise exception 'AC-08: sessions should go'; end if;
  if exists (select 1 from auth.sessions where id = 'e0800000-0000-0000-0000-00000000aa02') then raise exception 'AC-08: the reader''s tenant session should end'; end if;
  if not exists (select 1 from auth.users where id = 'e0800000-0000-0000-0000-0000000000d2') then raise exception 'AC-08: the reader keeps their Akana account'; end if;
  if (select count(*) from public.audit_log where action like 'tenant_offboarding.%' and target = 'tenant:e0800000-0000-0000-0000-00000000b001') <> 3 then
    raise exception 'AC-08: suspend, export and remove should each be audited';
  end if;
  if app.audit_action_prunable('tenant_offboarding.removed') then raise exception 'AC-08: offboarding entries must never be pruned'; end if;
end $$;

rollback;
