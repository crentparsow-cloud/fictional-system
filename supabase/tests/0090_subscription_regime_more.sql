-- Subscription regime part B (0090): discounted periods, the tenant site
-- membership acknowledgement and the Group plan organiser's acknowledgement.
-- Each block must raise or return the expected rows; a failure aborts the
-- script and the CI step.
\set ON_ERROR_STOP on

begin;

insert into auth.users (id, email) values
  ('a0900000-0000-0000-0000-000000000001', 'reader-90a@test'),
  ('a0900000-0000-0000-0000-000000000002', 'reader-90b@test'),
  ('a0900000-0000-0000-0000-000000000003', 'reader-90c@test'),
  ('a0900000-0000-0000-0000-000000000004', 'reader-90d@test'),
  ('a0900000-0000-0000-0000-000000000005', 'reader-90e@test'),
  ('a0900000-0000-0000-0000-000000000006', 'reader-90f@test');

insert into public.organisations (id, code, kind, legal_name, display_name, slug, country) values
  ('a0900000-0000-0000-0000-0000000000a1', 'PB-TC90A', 'publisher', 'Org 90A Ltd', 'Org 90A', 'org-90a', 'GB');
insert into public.tenants (id, slug, kind, org_id, name, plan, seller_of_record) values
  ('a0900000-0000-0000-0000-0000000000b1', 'org-90a', 'white_label', 'a0900000-0000-0000-0000-0000000000a1', 'Org 90A Books', 'pro', 'akana');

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
grant execute on function pg_temp.as_service() to public;
grant execute on function pg_temp.as_anon() to public;

create temp table t90 (k text primary key, v bigint);
grant all on t90 to authenticated, service_role, anon;

-- ---------------------------------------------------------------------------
-- 1. Signed out: nothing read, nothing written, nothing called.
-- ---------------------------------------------------------------------------
select pg_temp.as_anon();
do $$ begin
  begin
    perform 1 from public.org_payment_acks;
    raise exception '1: anon read org_payment_acks';
  exception when insufficient_privilege then null; end;
  begin
    insert into public.org_payment_acks (org_terms_acceptance_id, version, plan, places, amount_minor, currency, billing_interval, wording)
    values (1, 'pay-until-cancel-2027-01', 'group_member_month', 3, 600, 'GBP', 'month', 'I understand I will pay £6.00 every month until I cancel.');
    raise exception '1: anon wrote org_payment_acks';
  exception when insufficient_privilege then null; end;
  begin
    perform public.record_org_payment_ack('a0900000-0000-0000-0000-000000000001', 1, 'pay-until-cancel-2027-01', 'group_member_month', 3, 600, 'GBP', 'month', 'x');
    raise exception '1: anon recorded an organiser acknowledgement';
  exception when insufficient_privilege then null; end;
  begin
    perform public.record_invoice_discount('in_x', 100);
    raise exception '1: anon recorded an invoice discount';
  exception when insufficient_privilege then null; end;
end $$;
reset role;
select set_config('request.jwt.claims', '', true);

-- ---------------------------------------------------------------------------
-- 2. A membership bought on a branded site: the consent is recorded against
--    the site, and the acknowledgement attaches to it as on the Akana site.
-- ---------------------------------------------------------------------------
with x as (
  insert into public.checkout_consents (user_id, kind, version, tenant_id, plan)
  values ('a0900000-0000-0000-0000-000000000001', 'membership', 'membership-refund-2026-10', 'a0900000-0000-0000-0000-0000000000b1', 'member_month')
  returning id)
insert into t90 select 'tc', id from x;

select pg_temp.as_service();
do $$
declare
  c  bigint := (select v from t90 where k = 'tc');
  v_id bigint;
begin
  v_id := public.record_subscription_payment_ack('a0900000-0000-0000-0000-000000000001', c, 'pay-until-cancel-2027-01', 'member_month', 799, 'GBP', 'month',
    'I understand I will pay £7.99 every month until I cancel.');
  if v_id is null then raise exception '2: no acknowledgement for the branded site consent'; end if;
end $$;
reset role;
select set_config('request.jwt.claims', '', true);

-- The membership the branded site sold is an Akana membership: its notices come from the same schedule.
update public.checkout_consents set stripe_checkout_session_id = 'cs_test_90tc', linked_at = now() where id = (select v from t90 where k = 'tc');
insert into public.purchases (user_id, tenant_id, workbook_id, kind, price_point_id, stripe_checkout_session_id, stripe_subscription_id, currency, amount_minor, status)
values ('a0900000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000a', null, 'membership', 'member_month', 'cs_test_90tc', 'sub_m1', 'GBP', 0, 'paid');

-- ---------------------------------------------------------------------------
-- 3. Discounted periods.
-- ---------------------------------------------------------------------------
select pg_temp.as_service();
do $$
declare
  t constant uuid := '00000000-0000-0000-0000-00000000000a';
  r text;
begin
  -- m1: branded site sale, in a trial ending in 60 hours: the trial reminder, priced from the acknowledgement.
  r := public.upsert_subscription('sub_m1', 'cus_m1', 'a0900000-0000-0000-0000-000000000001', t, 'trialing', 'member_month', 'price_m', now() + interval '60 hours', false, null, null, null, now());
  r := app.record_subscription_window('sub_m1', now() - interval '12 days', now() + interval '60 hours');

  -- m2: monthly, first month at a lower price (discounted), renews in 5 days: discount_ending.
  r := public.upsert_subscription('sub_m2', 'cus_m2', 'a0900000-0000-0000-0000-000000000002', t, 'active', 'member_month', 'price_m', now() + interval '5 days', false, null, null, null, now());
  r := public.record_subscription_invoice('in_m2a', 'sub_m2', 'paid', 'gbp', 399, 0, 'subscription_create', now() - interval '25 days', now() + interval '5 days', now() - interval '25 days');
  r := public.record_invoice_discount('in_m2a', 400);
  if r <> 'recorded' then raise exception '3: m2 discount recorded as %', r; end if;

  -- m3: monthly, the lower price ended: first full-price payment yesterday.
  r := public.upsert_subscription('sub_m3', 'cus_m3', 'a0900000-0000-0000-0000-000000000003', t, 'active', 'member_month', 'price_m', now() + interval '29 days', false, null, null, null, now());
  r := app.record_subscription_window('sub_m3', now() - interval '31 days', null);
  r := public.record_subscription_invoice('in_m3a', 'sub_m3', 'paid', 'gbp', 399, 0, 'subscription_create', now() - interval '31 days', now() - interval '1 day', now() - interval '31 days');
  r := public.record_invoice_discount('in_m3a', 400);
  r := public.record_subscription_invoice('in_m3b', 'sub_m3', 'paid', 'gbp', 799, 0, 'subscription_cycle', now() - interval '1 day', now() + interval '29 days', now() - interval '1 day');
  r := public.record_invoice_discount('in_m3b', 0);
  if r <> 'full_price' then raise exception '3: m3 full price not seen (%)', r; end if;
  -- Recording it again changes nothing.
  r := public.record_invoice_discount('in_m3b', 0);
  if r <> 'full_price' then raise exception '3: m3 second record %', r; end if;

  -- m4: monthly, ordinary renewal yesterday after an ordinary payment: nothing.
  r := public.upsert_subscription('sub_m4', 'cus_m4', 'a0900000-0000-0000-0000-000000000004', t, 'active', 'member_month', 'price_m', now() + interval '29 days', false, null, null, null, now());
  r := public.record_subscription_invoice('in_m4a', 'sub_m4', 'paid', 'gbp', 799, 0, 'subscription_create', now() - interval '31 days', now() - interval '1 day', now() - interval '31 days');
  r := public.record_invoice_discount('in_m4a', 0);
  r := public.record_subscription_invoice('in_m4b', 'sub_m4', 'paid', 'gbp', 799, 0, 'subscription_cycle', now() - interval '1 day', now() + interval '29 days', now() - interval '1 day');
  r := public.record_invoice_discount('in_m4b', 0);
  if r <> 'recorded' then raise exception '3: m4 seen as %', r; end if;

  -- m5: discounted but set to cancel: no discount_ending.
  r := public.upsert_subscription('sub_m5', 'cus_m5', 'a0900000-0000-0000-0000-000000000005', t, 'active', 'member_month', 'price_m', now() + interval '5 days', true, null, now(), null, now());
  r := public.record_subscription_invoice('in_m5a', 'sub_m5', 'paid', 'gbp', 399, 0, 'subscription_create', now() - interval '25 days', now() + interval '5 days', now() - interval '25 days');
  r := public.record_invoice_discount('in_m5a', 400);

  -- An invoice not on record yet.
  if public.record_invoice_discount('in_unknown90', 10) <> 'unknown' then raise exception '3: unknown invoice'; end if;
  begin
    perform public.record_invoice_discount('in_m2a', -1);
    raise exception '3: a negative discount was recorded';
  exception when sqlstate 'AKC03' then null; end;
end $$;

do $$
declare got text;
begin
  if (select discount_minor from public.subscription_invoices where stripe_invoice_id = 'in_m2a') <> 400 then
    raise exception '3: discount not stored';
  end if;
  if (select full_price_from from public.subscriptions where stripe_subscription_id = 'sub_m3') is null then
    raise exception '3: full_price_from not set';
  end if;
  if (select full_price_from from public.subscriptions where stripe_subscription_id = 'sub_m4') is not null then
    raise exception '3: full_price_from set without a discount';
  end if;
  select string_agg(notice || ':' || stripe_subscription_id || ':' || coalesce(amount_minor::text, '-'), ',' order by notice, stripe_subscription_id) into got
    from public.due_subscription_notices(now())
   where stripe_subscription_id like 'sub_m%';
  if got is distinct from 'cooling_off_full_price:sub_m3:799,discount_ending:sub_m2:399,trial_ending:sub_m1:799' then
    raise exception '3: due notices were %', got;
  end if;
  -- Four days on, the full-price cooling-off notice has dropped out.
  if exists (select 1 from public.due_subscription_notices(now() + interval '4 days') where notice = 'cooling_off_full_price' and stripe_subscription_id = 'sub_m3') then
    raise exception '3: full-price notice still due after its window';
  end if;
end $$;
reset role;
select set_config('request.jwt.claims', '', true);

-- A reader cannot record a discount or change full_price_from.
select test_as('a0900000-0000-0000-0000-000000000003');
do $$ begin
  begin
    perform public.record_invoice_discount('in_m3b', 5);
    raise exception '3: a reader recorded a discount';
  exception when insufficient_privilege then null; end;
  begin
    update public.subscriptions set full_price_from = null where stripe_subscription_id = 'sub_m3';
    if found then raise exception '3: a reader changed full_price_from'; end if;
  exception when insufficient_privilege then null; end;
  -- The reader reads their own row, with the date.
  if (select count(*) from public.subscriptions where stripe_subscription_id = 'sub_m3' and full_price_from is not null) <> 1 then
    raise exception '3: the reader cannot read full_price_from';
  end if;
end $$;
reset role;
select set_config('request.jwt.claims', '', true);

-- ---------------------------------------------------------------------------
-- 4. The Group plan organiser's acknowledgement.
-- ---------------------------------------------------------------------------
with x as (
  insert into public.org_terms_acceptances (user_id, org_name, plan, terms_version, dpa_version, context)
  values ('a0900000-0000-0000-0000-000000000006', 'Book club 90', 'group_member_month', 'org-1.0', 'org-dpa-1.0', 'checkout')
  returning id)
insert into t90 select 'g1', id from x;
with x as (
  insert into public.org_terms_acceptances (user_id, org_name, plan, terms_version, dpa_version, context)
  values ('a0900000-0000-0000-0000-000000000006', 'Team 90', 'teams_seat_month', 'org-1.0', 'org-dpa-1.0', 'checkout')
  returning id)
insert into t90 select 'g2', id from x;
with x as (
  insert into public.org_terms_acceptances (user_id, org_name, plan, terms_version, dpa_version, context, accepted_at)
  values ('a0900000-0000-0000-0000-000000000006', 'Old 90', 'group_member_month', 'org-1.0', 'org-dpa-1.0', 'checkout', now() - interval '2 hours')
  returning id)
insert into t90 select 'g3', id from x;

-- A reader cannot record one, even for their own acceptance.
select test_as('a0900000-0000-0000-0000-000000000006');
do $$ begin
  begin
    perform public.record_org_payment_ack('a0900000-0000-0000-0000-000000000006', (select v from t90 where k = 'g1'), 'pay-until-cancel-2027-01',
      'group_member_month', 3, 600, 'GBP', 'month', 'I understand I will pay £6.00 every month until I cancel.');
    raise exception '4: a reader recorded an organiser acknowledgement';
  exception when insufficient_privilege then null; end;
end $$;
reset role;
select set_config('request.jwt.claims', '', true);

select pg_temp.as_service();
do $$
declare
  g1 bigint := (select v from t90 where k = 'g1');
  g2 bigint := (select v from t90 where k = 'g2');
  g3 bigint := (select v from t90 where k = 'g3');
  u  constant uuid := 'a0900000-0000-0000-0000-000000000006';
  w  constant text := 'I understand I will pay £6.00 every month until I cancel.';
  v_id bigint;
begin
  -- Someone else's acceptance.
  begin
    perform public.record_org_payment_ack('a0900000-0000-0000-0000-000000000005', g1, 'pay-until-cancel-2027-01', 'group_member_month', 3, 600, 'GBP', 'month', w);
    raise exception '4: another user''s acceptance';
  exception when sqlstate 'AKC01' then null; end;
  -- A business plan is not a consumer order.
  begin
    perform public.record_org_payment_ack(u, g2, 'pay-until-cancel-2027-01', 'teams_seat_month', 3, 600, 'GBP', 'month', w);
    raise exception '4: a team plan took an organiser acknowledgement';
  exception when sqlstate 'AKC03' then null; end;
  -- Over an hour old.
  begin
    perform public.record_org_payment_ack(u, g3, 'pay-until-cancel-2027-01', 'group_member_month', 3, 600, 'GBP', 'month', w);
    raise exception '4: an old acceptance';
  exception when sqlstate 'AKC03' then null; end;
  -- Wrong words, wrong period, no amount, unknown version.
  begin
    perform public.record_org_payment_ack(u, g1, 'pay-until-cancel-2027-01', 'group_member_month', 3, 600, 'GBP', 'month', 'I agree to pay whatever.');
    raise exception '4: wrong words';
  exception when sqlstate 'AKC03' then null; end;
  begin
    perform public.record_org_payment_ack(u, g1, 'pay-until-cancel-2027-01', 'group_member_month', 3, 600, 'GBP', 'year', 'I understand I will pay £6.00 every year until I cancel.');
    raise exception '4: wrong period';
  exception when sqlstate 'AKC03' then null; end;
  begin
    perform public.record_org_payment_ack(u, g1, 'pay-until-cancel-2027-01', 'group_member_month', 3, 0, 'GBP', 'month', w);
    raise exception '4: no amount';
  exception when sqlstate 'AKC03' then null; end;
  begin
    perform public.record_org_payment_ack(u, g1, 'nope', 'group_member_month', 3, 600, 'GBP', 'month', w);
    raise exception '4: unknown version';
  exception when sqlstate 'AKC02' then null; end;

  v_id := public.record_org_payment_ack(u, g1, 'pay-until-cancel-2027-01', 'group_member_month', 3, 600, 'GBP', 'month', w);
  if v_id is null then raise exception '4: no id'; end if;
  begin
    perform public.record_org_payment_ack(u, g1, 'pay-until-cancel-2027-01', 'group_member_month', 3, 600, 'GBP', 'month', w);
    raise exception '4: acknowledged twice';
  exception when sqlstate 'AKC03' then null; end;
  -- Append only.
  begin
    update public.org_payment_acks set amount_minor = 1 where org_payment_acks.id = v_id;
    raise exception '4: an acknowledgement was changed';
  exception when insufficient_privilege then null; end;
end $$;
reset role;
select set_config('request.jwt.claims', '', true);

-- The buyer reads their own; another reader reads nothing.
select test_as('a0900000-0000-0000-0000-000000000006');
do $$ begin
  if (select count(*) from public.org_payment_acks where amount_minor = 600 and places = 3) <> 1 then
    raise exception '4: the buyer cannot read their acknowledgement';
  end if;
end $$;
reset role;
select set_config('request.jwt.claims', '', true);
select test_as('a0900000-0000-0000-0000-000000000005');
do $$ begin
  if (select count(*) from public.org_payment_acks) <> 0 then
    raise exception '4: another reader read an acknowledgement';
  end if;
end $$;
reset role;
select set_config('request.jwt.claims', '', true);

rollback;
