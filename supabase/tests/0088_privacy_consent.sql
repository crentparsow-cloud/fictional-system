-- 0088 Privacy and consent (build round 3, batch L2).
--   1. A reader can refuse offers by email, and turn them back on, for
--      themselves only. Anon and the service role cannot call it. Each change
--      is audited and the row records where it was made.
--   2. The win-back claim refuses a reader who has opted out.
--   3. Retention: purchases are anonymised 6 years after the end of the UK
--      tax year, the data protection log is deleted 6 years after closing,
--      takedown notices are redacted after 6 years. A legal hold stops all of
--      it. Recent records are untouched.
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

insert into auth.users (id, email) values
  ('e0880000-0000-0000-0000-0000000000a1', 'offers88@test.example'),
  ('e0880000-0000-0000-0000-0000000000a2', 'other88@test.example');

-- ===========================================================================
-- 1. The reader's own switch
-- ===========================================================================
select test_as('e0880000-0000-0000-0000-0000000000a1');
do $$ begin
  if public.marketing_optout_set(true, 'signup') is not true then raise exception '1: opt-out should return true'; end if;
  -- Twice is fine and changes nothing.
  if public.marketing_optout_set(true, 'settings') is not true then raise exception '1: a repeat opt-out should return true'; end if;
end $$;
-- The reader sees their own row and no one else's.
do $$ begin
  if (select count(*) from public.marketing_optouts) <> 1 then raise exception '1: the reader should see their own row only'; end if;
end $$;
-- Bad input is refused.
do $$ begin
  begin
    perform public.marketing_optout_set(true, 'email');
    raise exception '1: source email is for the unsubscribe link only';
  exception when invalid_parameter_value then null;
  end;
  begin
    perform public.marketing_optout_set(null, 'settings');
    raise exception '1: a null choice should be refused';
  exception when invalid_parameter_value then null;
  end;
end $$;
-- No direct writes to the table.
do $$ begin
  begin
    insert into public.marketing_optouts (user_id) values ('e0880000-0000-0000-0000-0000000000a2');
    raise exception '1: a reader must not insert rows directly';
  exception when insufficient_privilege then null;
  end;
  begin
    delete from public.marketing_optouts where true;
    raise exception '1: a reader must not delete rows directly';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;
select set_config('request.jwt.claims', '', true);
select set_config('request.jwt.claim.sub', '', true);

do $$ begin
  if (select source from public.marketing_optouts where user_id = 'e0880000-0000-0000-0000-0000000000a1') <> 'signup' then
    raise exception '1: the row should record the sign-up step';
  end if;
  if (select count(*) from public.audit_log where action = 'marketing.opted_out' and target = 'user:e0880000-0000-0000-0000-0000000000a1') <> 1 then
    raise exception '1: one audit entry for the one change';
  end if;
  if app.audit_action_prunable('marketing.opted_out') then raise exception '1: opt-out audit entries must not be pruned'; end if;
end $$;

-- ===========================================================================
-- 2. Win-back refuses an opted-out reader at the claim
-- ===========================================================================
select pg_temp.as_service();
do $$ begin
  if public.winback_claim('e0880000-0000-0000-0000-0000000000a1', 'one_off', '2026-winter', repeat('a', 64)) then
    raise exception '2: an opted-out reader must not be claimed for win-back';
  end if;
  if not public.winback_claim('e0880000-0000-0000-0000-0000000000a2', 'one_off', '2026-winter', repeat('b', 64)) then
    raise exception '2: a reader who has not opted out can still be claimed';
  end if;
  begin
    perform public.marketing_optout_set(true, 'settings');
    raise exception '2: the service role must not call the reader switch';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;
select set_config('request.jwt.claims', '', true);

-- Opting back in removes the row, and is audited.
select test_as('e0880000-0000-0000-0000-0000000000a1');
do $$ begin
  if public.marketing_optout_set(false, 'settings') is not false then raise exception '2: opt-in should return false'; end if;
  if exists (select 1 from public.marketing_optouts) then raise exception '2: the row should be gone'; end if;
end $$;
reset role;
select set_config('request.jwt.claims', '', true);
select set_config('request.jwt.claim.sub', '', true);
do $$ begin
  if (select count(*) from public.audit_log where action = 'marketing.opted_in' and target = 'user:e0880000-0000-0000-0000-0000000000a1') <> 1 then
    raise exception '2: opting back in should be audited';
  end if;
end $$;

-- Anon cannot call it.
select pg_temp.as_anon();
do $$ begin
  begin
    perform public.marketing_optout_set(true, 'settings');
    raise exception '2: anon must not call the switch';
  exception when insufficient_privilege then null;
  end;
  begin
    perform 1 from public.marketing_optouts;
    raise exception '2: anon must not read opt-outs';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;
select set_config('request.jwt.claims', '', true);

-- ===========================================================================
-- 3. Retention
-- ===========================================================================
do $$ begin
  if (select months from public.retention_periods where key = 'purchases') is distinct from 72
     or (select months from public.retention_periods where key = 'data_protection_requests') is distinct from 72
     or (select months from public.retention_periods where key = 'takedown_notices') is distinct from 72 then
    raise exception '3: the three periods should be 72 months, as the privacy notice says';
  end if;
  -- The tax year cut-off: the last 5 April on or before the date.
  if app.uk_tax_year_cutoff('2026-04-05 12:00+01') <> date '2026-04-05' then raise exception '3: 5 April is its own cut-off'; end if;
  if app.uk_tax_year_cutoff('2026-04-04 12:00+01') <> date '2025-04-05' then raise exception '3: 4 April belongs to the year before'; end if;
  if app.uk_tax_year_cutoff('2026-12-11 12:00+00') <> date '2026-04-05' then raise exception '3: December falls after April'; end if;
end $$;

insert into public.purchases (id, user_id, tenant_id, kind, stripe_checkout_session_id, stripe_payment_intent_id, currency, amount_minor, tax_minor, status, created_at, paid_at) values
  -- Eight years ago: past the end of its tax year plus six years.
  ('e0880000-0000-0000-0000-00000000c001', 'e0880000-0000-0000-0000-0000000000a2', '00000000-0000-0000-0000-00000000000a', 'membership',
   'cs_test_88_old', 'pi_test_88_old', 'GBP', 999, 166, 'paid', now() - interval '8 years', now() - interval '8 years'),
  -- Inside its period: dated just below to two days after the last cut-off.
  ('e0880000-0000-0000-0000-00000000c002', 'e0880000-0000-0000-0000-0000000000a2', '00000000-0000-0000-0000-00000000000a', 'membership',
   'cs_test_88_edge', 'pi_test_88_edge', 'GBP', 999, 166, 'paid', now() - interval '6 years 1 day', now() - interval '6 years 1 day'),
  ('e0880000-0000-0000-0000-00000000c003', 'e0880000-0000-0000-0000-0000000000a2', '00000000-0000-0000-0000-00000000000a', 'membership',
   'cs_test_88_new', 'pi_test_88_new', 'GBP', 999, 166, 'paid', now() - interval '1 month', now() - interval '1 month');
-- Two days after the cut-off six years ago: its tax year ended less than six years ago.
update public.purchases set created_at = (app.uk_tax_year_cutoff(now() - interval '72 months') + 2)::timestamp at time zone 'Europe/London',
       paid_at = (app.uk_tax_year_cutoff(now() - interval '72 months') + 2)::timestamp at time zone 'Europe/London'
 where id = 'e0880000-0000-0000-0000-00000000c002';

insert into public.gift_memberships (id, tenant_id, buyer_id, claimed_by, recipient_name, sender_name, message, months, status,
    stripe_checkout_session_id, stripe_payment_intent_id, currency, amount_minor, tax_minor, paid_at, created_at) values
  ('e0880000-0000-0000-0000-00000000f001', '00000000-0000-0000-0000-00000000000a', 'e0880000-0000-0000-0000-0000000000a2', 'e0880000-0000-0000-0000-0000000000a1',
   'Robin', 'Sam', 'Happy birthday', 12, 'claimed', 'cs_test_88_gift', 'pi_test_88_gift', 'GBP', 6000, 1000, now() - interval '8 years', now() - interval '8 years');
insert into public.subscription_invoices (tenant_id, user_id, stripe_invoice_id, stripe_subscription_id, status, currency, amount_minor, tax_minor, paid_at, created_at) values
  ('00000000-0000-0000-0000-00000000000a', 'e0880000-0000-0000-0000-0000000000a2', 'in_88old', 'sub_88', 'paid', 'GBP', 999, 166, now() - interval '8 years', now() - interval '8 years'),
  ('00000000-0000-0000-0000-00000000000a', 'e0880000-0000-0000-0000-0000000000a2', 'in_88new', 'sub_88', 'paid', 'GBP', 999, 166, now() - interval '1 month', now() - interval '1 month');

insert into public.support_messages (id, topic, name, email, message, consent_contact, created_at) values
  ('e0880000-0000-0000-0000-00000000d001', 'data_protection', 'Old DP', 'olddp88@test.example', 'Copy please', true, now() - interval '1 month'),
  ('e0880000-0000-0000-0000-00000000d002', 'data_protection', 'Open DP', 'opendp88@test.example', 'Copy please', true, now() - interval '1 month');
update public.data_protection_requests set closed_at = now() - interval '73 months', outcome = 'answered'
 where support_message_id = 'e0880000-0000-0000-0000-00000000d001';

insert into public.takedown_notices (id, reference, kind, basis, name, email, address, phone, relationship, location, explanation, good_faith, accurate, signature, status, decided_at, ip_hash, created_at) values
  ('e0880000-0000-0000-0000-00000000e001', 'TN-88000000A1', 'notice', 'copyright', 'Old Claimant88', 'oldclaim88@test.example', '1 Old Street', null, 'owner', 'somewhere', 'Mine', true, true, 'Old Claimant88', 'rejected', now() - interval '73 months', null, now() - interval '74 months'),
  ('e0880000-0000-0000-0000-00000000e002', 'TN-88000000A2', 'notice', 'copyright', 'New Claimant88', 'newclaim88@test.example', '2 New Street', null, 'owner', 'somewhere', 'Mine', true, true, 'New Claimant88', 'rejected', now() - interval '2 months', null, now() - interval '3 months');

-- A legal hold stops it.
insert into public.legal_hold (reason) values ('Held for the 0088 prune test');
select pg_temp.as_service();
do $$ declare r jsonb := public.prune_retention(); begin
  if not coalesce((r ->> 'legal_hold')::boolean, false) then raise exception '3: a legal hold should stop the prune'; end if;
  if (r ->> 'purchases_anonymised')::int <> 0 then raise exception '3: nothing anonymised under a hold'; end if;
end $$;
reset role;
select set_config('request.jwt.claims', '', true);
do $$ begin
  if (select user_id from public.purchases where id = 'e0880000-0000-0000-0000-00000000c001') is null then raise exception '3: a purchase was anonymised under a hold'; end if;
end $$;
update public.legal_hold set released_at = now(), release_reason = 'Released for the 0088 prune test' where released_at is null;

select pg_temp.as_service();
do $$ declare r jsonb := public.prune_retention(); begin
  if (r ->> 'purchases_anonymised')::int < 1 then raise exception '3: the old purchase should be anonymised: %', r; end if;
  if (r ->> 'data_protection_requests')::int < 1 then raise exception '3: the old closed request should go: %', r; end if;
end $$;
reset role;
select set_config('request.jwt.claims', '', true);
do $$ declare p record; begin
  select * into p from public.purchases where id = 'e0880000-0000-0000-0000-00000000c001';
  if p.user_id is not null or p.stripe_payment_intent_id is not null or p.stripe_checkout_session_id <> 'pruned:' || p.id::text then
    raise exception '3: the old purchase should keep no account or Stripe reference';
  end if;
  if p.amount_minor <> 999 or p.tax_minor <> 166 or p.paid_at is null or p.status <> 'paid' then
    raise exception '3: the accounting record should stay';
  end if;
  if exists (select 1 from public.gift_memberships where id = 'e0880000-0000-0000-0000-00000000f001'
              and (buyer_id is not null or claimed_by is not null or sender_name is not null or message is not null or stripe_payment_intent_id is not null)) then
    raise exception '3: the old gift should keep no account, names, message or Stripe reference';
  end if;
  if (select amount_minor from public.gift_memberships where id = 'e0880000-0000-0000-0000-00000000f001') <> 6000 then raise exception '3: the gift amount should stay'; end if;
  if (select user_id from public.subscription_invoices where stripe_invoice_id = 'in_88old') is not null then raise exception '3: the old invoice should lose the account'; end if;
  if (select user_id from public.subscription_invoices where stripe_invoice_id = 'in_88new') is null then raise exception '3: a recent invoice keeps the account'; end if;
  if (select user_id from public.purchases where id = 'e0880000-0000-0000-0000-00000000c002') is null then raise exception '3: a purchase inside its period was anonymised'; end if;
  if (select user_id from public.purchases where id = 'e0880000-0000-0000-0000-00000000c003') is null then raise exception '3: a recent purchase was anonymised'; end if;
  if exists (select 1 from public.data_protection_requests r join public.support_messages m on m.id = r.support_message_id
              where m.id = 'e0880000-0000-0000-0000-00000000d001') then
    raise exception '3: the old closed request should be deleted';
  end if;
  if not exists (select 1 from public.data_protection_requests where support_message_id = 'e0880000-0000-0000-0000-00000000d002') then
    raise exception '3: an open request must stay';
  end if;
  if (select name from public.takedown_notices where id = 'e0880000-0000-0000-0000-00000000e001') <> 'removed' then raise exception '3: an old notice should be redacted'; end if;
  if (select name from public.takedown_notices where id = 'e0880000-0000-0000-0000-00000000e002') <> 'New Claimant88' then raise exception '3: a recent notice must stay'; end if;
end $$;

-- A second run changes nothing more.
select pg_temp.as_service();
do $$ declare r jsonb := public.prune_retention(); begin
  if (r ->> 'purchases_anonymised')::int <> 0 then raise exception '3: a second run should anonymise nothing: %', r; end if;
end $$;
reset role;
select set_config('request.jwt.claims', '', true);

rollback;
