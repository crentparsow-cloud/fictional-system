-- Subscription regime (0087): the payment acknowledgement record and the
-- notices the daily job sends. Each block must raise or return the expected
-- rows; a failure aborts the script and the CI step.
\set ON_ERROR_STOP on

begin;

insert into auth.users (id, email) values
  ('a0870000-0000-0000-0000-000000000001', 'reader-87a@test'),
  ('a0870000-0000-0000-0000-000000000002', 'reader-87b@test'),
  ('a0870000-0000-0000-0000-000000000003', 'reader-87c@test'),
  ('a0870000-0000-0000-0000-000000000004', 'reader-87d@test'),
  ('a0870000-0000-0000-0000-000000000005', 'reader-87e@test'),
  ('a0870000-0000-0000-0000-000000000006', 'reader-87f@test'),
  ('a0870000-0000-0000-0000-000000000007', 'reader-87g@test'),
  ('a0870000-0000-0000-0000-000000000008', 'reader-87h@test');

create or replace function pg_temp.as_service() returns void
language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', '', true);
  perform set_config('request.jwt.claims', '{"role": "service_role"}'::text, true);
  execute 'set local role service_role';
end $$;

create temp table t87 (k text primary key, v bigint);
grant all on t87 to authenticated, service_role, anon;

-- ---------------------------------------------------------------------------
-- 1. The wording register holds the template, and reader-1.1 is current.
-- ---------------------------------------------------------------------------
do $$ begin
  if not exists (select 1 from public.checkout_consent_wordings
                  where kind = 'subscription_payment' and version = 'pay-until-cancel-2027-01'
                    and wording = 'I understand I will pay {price} every {period} until I cancel.') then
    raise exception 'payment acknowledgement wording missing';
  end if;
  if (select version from app.current_terms('reader_terms') limit 1) <> 'reader-1.1' then
    raise exception 'reader-1.1 is not the current reader terms';
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 2. A reader's membership consent, then the acknowledgement for it.
-- ---------------------------------------------------------------------------
select test_as('a0870000-0000-0000-0000-000000000001');
insert into t87 values ('c1', public.record_checkout_consent('membership', 'membership-refund-2026-10', '00000000-0000-0000-0000-00000000000a', null, 'member_month'));
insert into t87 values ('c2', public.record_checkout_consent('membership', 'membership-refund-2026-10', '00000000-0000-0000-0000-00000000000a', null, 'member_year'));
-- A reader cannot record an acknowledgement directly.
do $$ begin
  begin
    perform public.record_subscription_payment_ack('a0870000-0000-0000-0000-000000000001', (select v from t87 where k = 'c1'),
      'pay-until-cancel-2027-01', 'member_month', 799, 'GBP', 'month', 'I understand I will pay £7.99 every month until I cancel.');
    raise exception 'a reader recorded an acknowledgement';
  exception when insufficient_privilege then null; end;
end $$;
reset role;
select set_config('request.jwt.claims', '', true);

select pg_temp.as_service();
do $$
declare
  c1 bigint := (select v from t87 where k = 'c1');
  c2 bigint := (select v from t87 where k = 'c2');
  a  constant uuid := 'a0870000-0000-0000-0000-000000000001';
  id bigint;
begin
  id := public.record_subscription_payment_ack(a, c1, 'pay-until-cancel-2027-01', 'member_month', 799, 'GBP', 'month',
    'I understand I will pay £7.99 every month until I cancel.');
  if id is null then raise exception 'no acknowledgement id'; end if;

  -- Only once per consent.
  begin
    perform public.record_subscription_payment_ack(a, c1, 'pay-until-cancel-2027-01', 'member_month', 799, 'GBP', 'month',
      'I understand I will pay £7.99 every month until I cancel.');
    raise exception 'acknowledged twice';
  exception when sqlstate 'AKC03' then null; end;

  -- Someone else's consent.
  begin
    perform public.record_subscription_payment_ack('a0870000-0000-0000-0000-000000000002', c2, 'pay-until-cancel-2027-01', 'member_year', 6999, 'GBP', 'year',
      'I understand I will pay £69.99 every year until I cancel.');
    raise exception 'acknowledged another reader''s consent';
  exception when sqlstate 'AKC01' then null; end;

  -- The plan, the period and the words must match.
  begin
    perform public.record_subscription_payment_ack(a, c2, 'pay-until-cancel-2027-01', 'member_month', 799, 'GBP', 'month',
      'I understand I will pay £7.99 every month until I cancel.');
    raise exception 'wrong plan accepted';
  exception when sqlstate 'AKC03' then null; end;
  begin
    perform public.record_subscription_payment_ack(a, c2, 'pay-until-cancel-2027-01', 'member_year', 6999, 'GBP', 'month',
      'I understand I will pay £69.99 every month until I cancel.');
    raise exception 'wrong period accepted';
  exception when sqlstate 'AKC03' then null; end;
  begin
    perform public.record_subscription_payment_ack(a, c2, 'pay-until-cancel-2027-01', 'member_year', 6999, 'GBP', 'year',
      'I agree to pay £69.99 each year.');
    raise exception 'other words accepted';
  exception when sqlstate 'AKC03' then null; end;
  begin
    perform public.record_subscription_payment_ack(a, c2, 'pay-until-cancel-2027-01', 'member_year', 6999, 'GBP', 'year',
      'I understand I will pay {price} every year until I cancel.');
    raise exception 'an unfilled template accepted';
  exception when sqlstate 'AKC03' then null; end;
  begin
    perform public.record_subscription_payment_ack(a, c2, 'no-such-version', 'member_year', 6999, 'GBP', 'year',
      'I understand I will pay £69.99 every year until I cancel.');
    raise exception 'unknown version accepted';
  exception when sqlstate 'AKC02' then null; end;
  begin
    perform public.record_subscription_payment_ack(a, c2, 'pay-until-cancel-2027-01', 'member_year', 0, 'GBP', 'year',
      'I understand I will pay £0.00 every year until I cancel.');
    raise exception 'zero amount accepted';
  exception when sqlstate 'AKC03' then null; end;
end $$;
reset role;
select set_config('request.jwt.claims', '', true);

-- A consent already linked to a Checkout Session cannot be acknowledged afterwards.
select test_as('a0870000-0000-0000-0000-000000000001');
select public.link_checkout_consent((select v from t87 where k = 'c2'), 'cs_test_87c2');
reset role;
select set_config('request.jwt.claims', '', true);
select pg_temp.as_service();
do $$ begin
  begin
    perform public.record_subscription_payment_ack('a0870000-0000-0000-0000-000000000001', (select v from t87 where k = 'c2'),
      'pay-until-cancel-2027-01', 'member_year', 6999, 'GBP', 'year', 'I understand I will pay £69.99 every year until I cancel.');
    raise exception 'acknowledged after Stripe was opened';
  exception when sqlstate 'AKC03' then null; end;
end $$;
reset role;
select set_config('request.jwt.claims', '', true);

-- ---------------------------------------------------------------------------
-- 3. Readers read their own acknowledgements only, and cannot change them.
-- ---------------------------------------------------------------------------
select test_as('a0870000-0000-0000-0000-000000000001');
do $$ begin
  if (select count(*) from public.subscription_payment_acks) <> 1 then raise exception 'own acknowledgement not readable'; end if;
  if (select wording from public.subscription_payment_acks) <> 'I understand I will pay £7.99 every month until I cancel.' then
    raise exception 'words not kept exactly';
  end if;
  begin
    update public.subscription_payment_acks set amount_minor = 1;
    raise exception 'a reader changed an acknowledgement';
  exception when insufficient_privilege then null; end;
end $$;
reset role;
select set_config('request.jwt.claims', '', true);

select test_as('a0870000-0000-0000-0000-000000000002');
do $$ begin
  if (select count(*) from public.subscription_payment_acks) <> 0 then raise exception 'another reader''s acknowledgement was visible'; end if;
end $$;
reset role;
select set_config('request.jwt.claims', '', true);

set local role anon;
do $$ begin
  begin
    perform count(*) from public.subscription_payment_acks;
    raise exception 'anon read acknowledgements';
  exception when insufficient_privilege then null; end;
  begin
    insert into public.subscription_payment_acks (checkout_consent_id, version, plan, amount_minor, currency, billing_interval, wording)
    values (1, 'pay-until-cancel-2027-01', 'member_month', 1, 'GBP', 'month', 'I understand I will pay £0.01 every month until I cancel.');
    raise exception 'anon wrote an acknowledgement';
  exception when insufficient_privilege then null; end;
  begin
    perform public.due_subscription_notices();
    raise exception 'anon read due notices';
  exception when insufficient_privilege then null; end;
end $$;
reset role;

-- Even the service role cannot rewrite one.
select pg_temp.as_service();
do $$ begin
  begin
    update public.subscription_payment_acks set amount_minor = 1;
    raise exception 'an acknowledgement was changed';
  exception when insufficient_privilege then null; end;
end $$;
reset role;
select set_config('request.jwt.claims', '', true);

-- ---------------------------------------------------------------------------
-- 4. The notices due now.
-- ---------------------------------------------------------------------------
select pg_temp.as_service();
do $$
declare
  t constant uuid := '00000000-0000-0000-0000-00000000000a';
  r text;
begin
  -- yearly, renews in 25 days: the early reminder
  r := public.upsert_subscription('sub_n1', 'cus_n1', 'a0870000-0000-0000-0000-000000000002', t, 'active', 'member_year', 'price_y', now() + interval '25 days', false, null, null, null, now());
  r := public.record_subscription_invoice('in_n1', 'sub_n1', 'paid', 'gbp', 6999, 0, 'subscription_create', now() - interval '340 days', now() + interval '25 days', now() - interval '340 days');
  -- two-person yearly, renews in 5 days: the final reminder
  r := public.upsert_subscription('sub_n2', 'cus_n2', 'a0870000-0000-0000-0000-000000000003', t, 'active', 'member_two_year', 'price_2y', now() + interval '5 days', false, null, null, null, now());
  r := public.record_subscription_invoice('in_n2', 'sub_n2', 'paid', 'gbp', 10499, 0, 'subscription_create', now() - interval '360 days', now() + interval '5 days', now() - interval '360 days');
  -- yearly, renews in 5 days but already cancelled: nothing
  r := public.upsert_subscription('sub_n3', 'cus_n3', 'a0870000-0000-0000-0000-000000000004', t, 'active', 'member_year', 'price_y', now() + interval '5 days', true, null, now(), null, now());
  -- monthly, renews in 5 days: never a yearly reminder
  r := public.upsert_subscription('sub_n4', 'cus_n4', 'a0870000-0000-0000-0000-000000000005', t, 'active', 'member_month', 'price_m', now() + interval '5 days', false, null, null, null, now());
  r := public.record_subscription_invoice('in_n4', 'sub_n4', 'paid', 'gbp', 799, 0, 'subscription_cycle', now() - interval '26 days', now() + interval '5 days', now() - interval '26 days');
  -- monthly in a trial ending in 60 hours: the trial reminder, priced from the acknowledgement
  r := public.upsert_subscription('sub_n5', 'cus_n5', 'a0870000-0000-0000-0000-000000000001', t, 'trialing', 'member_month', 'price_m', now() + interval '60 hours', false, null, null, null, now());
  r := app.record_subscription_window('sub_n5', now() - interval '12 days', now() + interval '60 hours');
  -- yearly renewed yesterday: the cooling-off notice
  r := public.upsert_subscription('sub_n6', 'cus_n6', 'a0870000-0000-0000-0000-000000000006', t, 'active', 'member_year', 'price_y', now() + interval '364 days', false, null, null, null, now());
  r := public.record_subscription_invoice('in_n6', 'sub_n6', 'paid', 'gbp', 6999, 0, 'subscription_cycle', now() - interval '1 day', now() + interval '364 days', now() - interval '1 day');
  -- monthly whose trial converted yesterday: the cooling-off notice
  r := public.upsert_subscription('sub_n7', 'cus_n7', 'a0870000-0000-0000-0000-000000000007', t, 'active', 'member_month', 'price_m', now() + interval '29 days', false, null, null, null, now());
  r := app.record_subscription_window('sub_n7', now() - interval '15 days', now() - interval '1 day');
  r := public.record_subscription_invoice('in_n7', 'sub_n7', 'paid', 'gbp', 799, 0, 'subscription_cycle', now() - interval '1 day', now() + interval '29 days', now() - interval '1 day');
  -- monthly ordinary renewal yesterday, no trial: no cooling-off notice
  r := public.upsert_subscription('sub_n8', 'cus_n8', 'a0870000-0000-0000-0000-000000000008', t, 'active', 'member_month', 'price_m', now() + interval '29 days', false, null, null, null, now());
  r := public.record_subscription_invoice('in_n8', 'sub_n8', 'paid', 'gbp', 799, 0, 'subscription_cycle', now() - interval '1 day', now() + interval '29 days', now() - interval '1 day');
end $$;
reset role;
select set_config('request.jwt.claims', '', true);

-- Tie sub_n5 to the reader's acknowledged checkout (c1), as checkout.session.completed does.
select test_as('a0870000-0000-0000-0000-000000000001');
select public.link_checkout_consent((select v from t87 where k = 'c1'), 'cs_test_87c1');
reset role;
select set_config('request.jwt.claims', '', true);
insert into public.purchases (user_id, tenant_id, workbook_id, kind, price_point_id, stripe_checkout_session_id, stripe_subscription_id, currency, amount_minor, status)
values ('a0870000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000a', null, 'membership', 'member_month', 'cs_test_87c1', 'sub_n5', 'GBP', 0, 'paid');

select pg_temp.as_service();
do $$
declare
  got text;
begin
  select string_agg(notice || ':' || stripe_subscription_id || ':' || coalesce(amount_minor::text, 'null'), ',' order by notice, stripe_subscription_id)
    into got
    from public.due_subscription_notices(now())
   where stripe_subscription_id like 'sub_n%';
  if got is distinct from 'cooling_off:sub_n6:6999,cooling_off:sub_n7:799,renewal_early:sub_n1:6999,renewal_final:sub_n2:10499,trial_ending:sub_n5:799' then
    raise exception 'due notices were %', got;
  end if;
  if (select email from public.due_subscription_notices(now()) where stripe_subscription_id = 'sub_n1') <> 'reader-87b@test' then
    raise exception 'wrong address';
  end if;
  -- Three days later the cooling-off notices have dropped out.
  if exists (select 1 from public.due_subscription_notices(now() + interval '4 days') where notice = 'cooling_off' and stripe_subscription_id like 'sub_n%') then
    raise exception 'cooling-off notice still due after its window';
  end if;
end $$;
reset role;
select set_config('request.jwt.claims', '', true);

-- A reader cannot read the list.
select test_as('a0870000-0000-0000-0000-000000000001');
do $$ begin
  begin
    perform public.due_subscription_notices();
    raise exception 'a reader read due notices';
  exception when insufficient_privilege then null; end;
  begin
    perform app.due_subscription_notices(now());
    raise exception 'a reader called app.due_subscription_notices';
  exception when insufficient_privilege then null; end;
end $$;
reset role;
select set_config('request.jwt.claims', '', true);

rollback;
