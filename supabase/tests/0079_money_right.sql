-- 0079 Money right (fix plan 2, batch 2). Ported from the second review's
-- money proofs (syr2/money/proofs/MO-formulas.sql, MO-double-purchase.sql).
-- MO-01 rates read from royalty_config, MO-02 annual payments spread over
-- 12 pool months, MO-03 a second paid purchase of one title, MO-09 the
-- referred-member share on a dispute, MO-10 gift and bundle disputes, and
-- the gift author share pinned at half the VAT-inclusive price. Each block
-- raises on a wrong answer. Rolls back.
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
create or replace function pg_temp.check(p_what text, p_hand numeric, p_code numeric) returns void
language plpgsql as $$
begin
  if p_hand is distinct from p_code then raise exception '%: expected %, saw %', p_what, p_hand, p_code; end if;
end $$;

insert into auth.users (id, email) values
  ('79790000-0000-0000-0000-000000000001', 'owner79@test'),
  ('79790000-0000-0000-0000-000000000002', 'monthly79@test'),
  ('79790000-0000-0000-0000-000000000003', 'annual79@test'),
  ('79790000-0000-0000-0000-000000000004', 'double79@test'),
  ('79790000-0000-0000-0000-000000000005', 'giver79@test'),
  ('79790000-0000-0000-0000-000000000006', 'friend79@test');
insert into public.organisations (id, code, kind, legal_name, display_name, slug, country, tax_residence, stripe_connect_id, connect_status) values
  ('79790000-0000-0000-0000-0000000000a1', 'PB-MR791', 'publisher', 'Money Right Ltd', 'Money Right', 'money-right-79', 'GB', 'GB', 'acct_mr79', 'verified');
insert into public.books (id, org_id, slug, title) values
  ('79790000-0000-0000-0000-0000000000c1', '79790000-0000-0000-0000-0000000000a1', 'mr-book-79', 'MR Book');
insert into public.workbooks (id, code, book_id, org_id, slug, title, card_line, genre_id, depth, status, badge) values
  ('79790000-0000-0000-0000-0000000000d1', 'AK-MR791', '79790000-0000-0000-0000-0000000000c1', '79790000-0000-0000-0000-0000000000a1', 'mr-wb-791', 'MR WB 1', 'Card', 'productivity', 'full', 'approved', 'official'),
  ('79790000-0000-0000-0000-0000000000d2', 'AK-MR792', '79790000-0000-0000-0000-0000000000c1', '79790000-0000-0000-0000-0000000000a1', 'mr-wb-792', 'MR WB 2', 'Card', 'productivity', 'full', 'approved', 'official'),
  ('79790000-0000-0000-0000-0000000000d3', 'AK-MR793', '79790000-0000-0000-0000-0000000000c1', '79790000-0000-0000-0000-0000000000a1', 'mr-wb-793', 'MR WB 3', 'Card', 'productivity', 'full', 'approved', 'official');
update public.workbooks set in_membership = true where id in ('79790000-0000-0000-0000-0000000000d1', '79790000-0000-0000-0000-0000000000d2');

-- ---------------------------------------------------------------------------
-- 0. Signed out: the rates are readable, nothing else new is.
-- ---------------------------------------------------------------------------
select pg_temp.as_anon();
do $$
declare r record;
begin
  select * into r from public.royalty_rates();
  if r.sale_rate_author is null or r.sale_rate_author_link is null or r.pool_share_author is null then
    raise exception 'anon could not read the rates';
  end if;
  begin
    perform 1 from public.membership_receipt_terms;
    raise exception 'anon read membership_receipt_terms';
  exception when insufficient_privilege then null; end;
  begin
    insert into public.membership_receipt_terms (receipt_id, service_months) values (gen_random_uuid(), 12);
    raise exception 'anon wrote membership_receipt_terms';
  exception when insufficient_privilege then null; end;
  begin
    perform public.purchase_mark_duplicate(gen_random_uuid());
    raise exception 'anon marked a duplicate';
  exception when insufficient_privilege then null; end;
  begin
    perform public.dispute_record_conversion('du_anon79', 'pi_anon79', 'gift');
    raise exception 'anon recorded a dispute';
  exception when insufficient_privilege then null; end;
end $$;
reset role;
select set_config('request.jwt.claims', '', true);

-- The rates the reader sees are the ones the ledger uses.
do $$
declare r record; c public.royalty_config := app.royalty_config();
begin
  select * into r from public.royalty_rates();
  if r.sale_rate_author <> c.sale_rate_author or r.sale_rate_author_link <> c.sale_rate_author_link or r.pool_share_author <> c.pool_share_author then
    raise exception 'royalty_rates disagrees with royalty_config';
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 1. MO-01. A sale pays the configured rate of net (12.00 incl. 2.00 VAT,
-- fee 0.38: net 962). Live config: 65% marketplace, 80% own link.
-- ---------------------------------------------------------------------------
insert into public.purchases (id, user_id, tenant_id, workbook_id, kind, stripe_checkout_session_id, stripe_payment_intent_id, currency, amount_minor, tax_minor, status, paid_at, channel) values
  ('79790000-0000-0000-0000-0000000000e1', '79790000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-00000000000a', '79790000-0000-0000-0000-0000000000d1', 'workbook', 'cs_mr791', 'pi_mr791', 'GBP', 1200, 200, 'paid', now(), 'marketplace'),
  ('79790000-0000-0000-0000-0000000000e2', '79790000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-00000000000a', '79790000-0000-0000-0000-0000000000d2', 'workbook', 'cs_mr792', 'pi_mr792', 'GBP', 1200, 200, 'paid', now(), 'author_link');
select pg_temp.as_service();
select app.record_sale_receipt('79790000-0000-0000-0000-0000000000e1', false, null, 38);
select app.record_sale_receipt('79790000-0000-0000-0000-0000000000e2', false, null, 38);
reset role;
select set_config('request.jwt.claims', '', true);
do $$
declare c public.royalty_config := app.royalty_config();
begin
  perform pg_temp.check('A1 marketplace sale at the configured rate', floor(962 * c.sale_rate_author)::bigint,
    (select author_minor from public.royalty_lines where kind = 'sale' and workbook_id = '79790000-0000-0000-0000-0000000000d1'));
  perform pg_temp.check('A2 own-link sale at the configured rate', floor(962 * c.sale_rate_author_link)::bigint,
    (select author_minor from public.royalty_lines where kind = 'sale' and workbook_id = '79790000-0000-0000-0000-0000000000d2'));
end $$;

-- ---------------------------------------------------------------------------
-- 2. MO-02. August 2026 pool. Monthly member: 799 incl. 133 VAT, fee 32,
-- net 634; 3 steps on d1, 1 on d2. Annual member: 6999 incl. 1166 VAT, fee
-- 125, net 5708, paid in August: 475 a month for 11 months, 483 in the
-- last. Reads 4 steps on d1 in August and 5 on d2 in September.
-- ---------------------------------------------------------------------------
insert into public.workbook_versions (id, workbook_id, semver, content, content_hash, published_at) values
  ('79790000-0000-0000-0000-0000000000f1', '79790000-0000-0000-0000-0000000000d1', '1.0.0', '{}'::jsonb, repeat('e', 64), now()),
  ('79790000-0000-0000-0000-0000000000f2', '79790000-0000-0000-0000-0000000000d2', '1.0.0', '{}'::jsonb, repeat('f', 64), now());
insert into public.subscriptions (user_id, tenant_id, stripe_customer_id, stripe_subscription_id, plan, status, observed_at) values
  ('79790000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-00000000000a', 'cus_mr792', 'sub_mr792', 'member_month', 'active', now()),
  ('79790000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-00000000000a', 'cus_mr793', 'sub_mr793', 'member_year', 'active', now());
insert into public.subscription_invoices (user_id, tenant_id, stripe_invoice_id, stripe_subscription_id, status, currency, amount_minor, tax_minor, paid_at) values
  ('79790000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-00000000000a', 'in_mr792', 'sub_mr792', 'paid', 'GBP', 799, 133, '2026-08-05T09:00:00Z'),
  ('79790000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-00000000000a', 'in_mr793', 'sub_mr793', 'paid', 'GBP', 6999, 1166, '2026-08-06T09:00:00Z');
insert into public.enrolments (id, user_id, tenant_id, workbook_id, version_id) values
  ('79790000-0000-0000-0000-0000000000b1', '79790000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-00000000000a', '79790000-0000-0000-0000-0000000000d1', '79790000-0000-0000-0000-0000000000f1'),
  ('79790000-0000-0000-0000-0000000000b2', '79790000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-00000000000a', '79790000-0000-0000-0000-0000000000d2', '79790000-0000-0000-0000-0000000000f2'),
  ('79790000-0000-0000-0000-0000000000b3', '79790000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-00000000000a', '79790000-0000-0000-0000-0000000000d1', '79790000-0000-0000-0000-0000000000f1'),
  ('79790000-0000-0000-0000-0000000000b4', '79790000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-00000000000a', '79790000-0000-0000-0000-0000000000d2', '79790000-0000-0000-0000-0000000000f2');
insert into public.progress_events (enrolment_id, kind, ref, at)
select '79790000-0000-0000-0000-0000000000b1', 'step_done', 's' || g, '2026-08-10T10:00:00Z' from generate_series(1, 3) g;
insert into public.progress_events (enrolment_id, kind, ref, at) values ('79790000-0000-0000-0000-0000000000b2', 'step_done', 's1', '2026-08-11T10:00:00Z');
insert into public.progress_events (enrolment_id, kind, ref, at)
select '79790000-0000-0000-0000-0000000000b3', 'step_done', 's' || g, '2026-08-12T10:00:00Z' from generate_series(1, 4) g;
insert into public.progress_events (enrolment_id, kind, ref, at)
select '79790000-0000-0000-0000-0000000000b4', 'step_done', 'n' || g, '2026-09-12T10:00:00Z' from generate_series(1, 5) g;

select pg_temp.as_service();
select app.record_membership_receipt('in_mr792', false, 'pi_mr_in2', null, 32);
select app.record_membership_receipt('in_mr793', false, 'pi_mr_in3', null, 125);
select app.close_pool_period('00000000-0000-0000-0000-00000000000a', '2026-08', 'GBP', false);
select app.close_pool_period('00000000-0000-0000-0000-00000000000a', '2026-09', 'GBP', false);
reset role;
select set_config('request.jwt.claims', '', true);

do $$
declare c public.royalty_config := app.royalty_config();
begin
  perform pg_temp.check('the annual receipt carries a 12 month term', 12,
    (select t.service_months from public.membership_receipt_terms t join public.royalty_receipts x on x.id = t.receipt_id where x.stripe_ref = 'in_mr793'));
  perform pg_temp.check('the monthly receipt carries no term', 0,
    (select count(*) from public.membership_receipt_terms t join public.royalty_receipts x on x.id = t.receipt_id where x.stripe_ref = 'in_mr792'));
  perform pg_temp.check('C1 monthly member to d1 (3 of 4 steps)', floor(floor(634 * c.pool_share_author) * 3 / 4)::bigint,
    (select sum(u.allocated_minor) from public.pool_usage u join public.pool_periods p on p.id = u.period_id
      where p.period = '2026-08' and u.workbook_id = '79790000-0000-0000-0000-0000000000d1' and u.steps_capped = 3));
  perform pg_temp.check('C3 annual member, August share is one twelfth', floor(475 * c.pool_share_author)::bigint,
    (select sum(u.allocated_minor) from public.pool_usage u join public.pool_periods p on p.id = u.period_id
      where p.period = '2026-08' and u.workbook_id = '79790000-0000-0000-0000-0000000000d1' and u.steps_capped = 4));
  perform pg_temp.check('C4 August pool', floor((634 + 475) * c.pool_share_author)::bigint,
    (select pool_minor from public.pool_periods where period = '2026-08' and tenant_id = '00000000-0000-0000-0000-00000000000a' and currency = 'GBP' and not livemode));
  perform pg_temp.check('C5 September pool: the annual member''s second twelfth', floor(475 * c.pool_share_author)::bigint,
    (select pool_minor from public.pool_periods where period = '2026-09' and tenant_id = '00000000-0000-0000-0000-00000000000a' and currency = 'GBP' and not livemode));
  perform pg_temp.check('C6 September share to d2', floor(475 * c.pool_share_author)::bigint,
    (select sum(u.allocated_minor) from public.pool_usage u join public.pool_periods p on p.id = u.period_id
      where p.period = '2026-09' and u.workbook_id = '79790000-0000-0000-0000-0000000000d2'));
end $$;

-- The spread: whole pence, the remainder in the last month, and the twelve
-- months add up to the payment. A refund is spread over the months left.
do $$
declare s bigint;
begin
  perform pg_temp.check('slice month 1', 475, app.membership_pool_slice(5708, 12, '2026-10', '2026-10', '2026-10'));
  perform pg_temp.check('slice month 12 takes the remainder', 483, app.membership_pool_slice(5708, 12, '2026-10', '2026-10', '2027-09'));
  perform pg_temp.check('nothing in month 13', 0, app.membership_pool_slice(5708, 12, '2026-10', '2026-10', '2027-10'));
  perform pg_temp.check('nothing before the payment', 0, app.membership_pool_slice(5708, 12, '2026-10', '2026-10', '2026-09'));
  select sum(app.membership_pool_slice(5708, 12, '2026-10', '2026-10', app.period_shift('2026-10', k))) into s from generate_series(0, 11) k;
  perform pg_temp.check('twelve slices add up to the payment', 5708, s);
  -- a refund of 1000 net in month 3 is spread over months 3 to 12 (10 months)
  perform pg_temp.check('a refund in month 3 does not touch month 2', 0, app.membership_pool_slice(-1000, 12, '2026-10', '2026-12', '2026-11'));
  perform pg_temp.check('a refund in month 3, month 3 share', -100, app.membership_pool_slice(-1000, 12, '2026-10', '2026-12', '2026-12'));
  select sum(app.membership_pool_slice(-1003, 12, '2026-10', '2026-12', app.period_shift('2026-10', k))) into s from generate_series(0, 11) k;
  perform pg_temp.check('refund slices add up to the refund', -1003, s);
  perform pg_temp.check('a refund after the year counts in its own month', -50, app.membership_pool_slice(-50, 12, '2026-10', '2027-11', '2027-11'));
  perform pg_temp.check('a monthly payment counts in its own month', 634, app.membership_pool_slice(634, 1, '2026-10', '2026-10', '2026-10'));
  perform pg_temp.check('a monthly payment counts nowhere else', 0, app.membership_pool_slice(634, 1, '2026-10', '2026-10', '2026-11'));
end $$;

-- Closed periods stay closed. August's pool is not changed by a second close,
-- and an annual receipt whose own month had already closed when the term was
-- worked out (the backfill) is not given a term, so it is not counted again.
do $$
declare v_before bigint; v_id uuid; n int;
begin
  select pool_minor into v_before from public.pool_periods where period = '2026-08' and tenant_id = '00000000-0000-0000-0000-00000000000a' and currency = 'GBP' and not livemode;
  perform pg_temp.as_service();
  v_id := app.close_pool_period('00000000-0000-0000-0000-00000000000a', '2026-08', 'GBP', false);
  execute 'reset role';
  perform pg_temp.check('a closed pool is not reopened', v_before,
    (select pool_minor from public.pool_periods where id = v_id));
  -- a receipt of the annual plan in a month already closed, with no term yet
  delete from public.membership_receipt_terms t using public.royalty_receipts x where x.id = t.receipt_id and x.stripe_ref = 'in_mr793';
  n := app.membership_terms_backfill();
  perform pg_temp.check('backfill leaves a receipt in a closed month alone', 0, n);
end $$;

-- ---------------------------------------------------------------------------
-- 3. MO-09. The referred-member share (25% of 634 = 158) goes back on a
-- full dispute and comes back when the dispute is won.
-- ---------------------------------------------------------------------------
insert into public.member_attributions (user_id, org_id, code) values ('79790000-0000-0000-0000-000000000002', '79790000-0000-0000-0000-0000000000a1', 'mr79code00');
select pg_temp.as_service();
select app.record_author_referral_share('in_mr792', false);
select app.record_refund('dispute', 'du_mr792', 'pi_mr_in2', 799, 'GBP', false);
reset role;
select set_config('request.jwt.claims', '', true);
do $$ begin
  perform pg_temp.check('D2 referred-member share after a full dispute', 0,
    (select coalesce(sum(author_minor), 0) from public.royalty_lines where kind = 'referral_share' and org_id = '79790000-0000-0000-0000-0000000000a1'));
end $$;
select pg_temp.as_service();
select app.record_refund('dispute_reversal', 'dp_mr792', 'pi_mr_in2', 799, 'GBP', false);
-- the growth webhook asking again changes nothing
select app.reverse_author_referral_share('pi_mr_in2', 0, false);
reset role;
select set_config('request.jwt.claims', '', true);
do $$ begin
  perform pg_temp.check('D3 the share comes back when the dispute is won', 158,
    (select coalesce(sum(author_minor), 0) from public.royalty_lines where kind = 'referral_share' and org_id = '79790000-0000-0000-0000-0000000000a1'));
end $$;
select pg_temp.as_service();
select app.record_refund('refund', 're_mr792', 'pi_mr_in2', 400, 'GBP', false);
select app.reverse_author_referral_share('pi_mr_in2', 400, false);
reset role;
select set_config('request.jwt.claims', '', true);
do $$ begin
  perform pg_temp.check('D4 half refunded: half the share goes back, once', 158 - floor(158 * 400 / 799.0)::bigint,
    (select coalesce(sum(author_minor), 0) from public.royalty_lines where kind = 'referral_share' and org_id = '79790000-0000-0000-0000-0000000000a1'));
end $$;

-- ---------------------------------------------------------------------------
-- 4. MO-03. Two paid purchases of one title (two tabs). Refunding the
-- duplicate keeps access; the webhook's duplicate mark picks exactly one.
-- ---------------------------------------------------------------------------
insert into public.purchases (id, user_id, tenant_id, workbook_id, kind, stripe_checkout_session_id, currency, amount_minor, tax_minor, status) values
  ('79790000-0000-0000-0000-0000000000f5', '79790000-0000-0000-0000-000000000004', '00000000-0000-0000-0000-00000000000a', '79790000-0000-0000-0000-0000000000d3', 'workbook', 'cs_dbl791', 'GBP', 799, 133, 'pending'),
  ('79790000-0000-0000-0000-0000000000f6', '79790000-0000-0000-0000-000000000004', '00000000-0000-0000-0000-00000000000a', '79790000-0000-0000-0000-0000000000d3', 'workbook', 'cs_dbl792', 'GBP', 799, 133, 'pending');
select pg_temp.as_service();
select app.grant_purchase_entitlement('79790000-0000-0000-0000-0000000000f5', 'pi_dbl791', null, 799, 133, 'GBP');
select app.record_sale_receipt('79790000-0000-0000-0000-0000000000f5', false, null, 30);
select app.grant_purchase_entitlement('79790000-0000-0000-0000-0000000000f6', 'pi_dbl792', null, 799, 133, 'GBP');
select app.record_sale_receipt('79790000-0000-0000-0000-0000000000f6', false, null, 30);
do $$
declare k uuid;
begin
  -- the first to ask while the other is paid is the duplicate; asking again gives the same answer
  k := public.purchase_mark_duplicate('79790000-0000-0000-0000-0000000000f6');
  if k is distinct from '79790000-0000-0000-0000-0000000000f5'::uuid then raise exception 'f6 should be the duplicate of f5, saw %', k; end if;
  if public.purchase_mark_duplicate('79790000-0000-0000-0000-0000000000f6') is distinct from k then raise exception 'mark not idempotent'; end if;
  if public.purchase_mark_duplicate('79790000-0000-0000-0000-0000000000f5') is not null then raise exception 'both purchases marked'; end if;
end $$;
-- the webhook's refund of the duplicate arrives (charge.refunded -> record_refund, then revoke)
select app.record_refund('refund', 're_dbl792', 'pi_dbl792', 799, 'GBP', false, null, 'duplicate');
select app.revoke_purchase_entitlement('79790000-0000-0000-0000-0000000000f6', 'charge.refunded');
reset role;
select set_config('request.jwt.claims', '', true);
do $$ begin
  perform pg_temp.check('E1 the duplicate is refunded', 1, (select count(*) from public.purchases where id = '79790000-0000-0000-0000-0000000000f6' and status = 'refunded'));
  perform pg_temp.check('E2 the reader keeps the title they paid for', 1,
    (select count(*) from public.entitlements where user_id = '79790000-0000-0000-0000-000000000004' and workbook_id = '79790000-0000-0000-0000-0000000000d3' and status = 'active'
       and purchase_id = '79790000-0000-0000-0000-0000000000f5'));
end $$;

-- Without the mark (staff refund the later one by hand, as in the proof):
-- access moves to the purchase that still pays. Refunding that one too closes it.
update public.purchases set duplicate_of = null where id = '79790000-0000-0000-0000-0000000000f6';
insert into public.purchases (id, user_id, tenant_id, workbook_id, kind, stripe_checkout_session_id, currency, amount_minor, tax_minor, status) values
  ('79790000-0000-0000-0000-0000000000f7', '79790000-0000-0000-0000-000000000004', '00000000-0000-0000-0000-00000000000a', '79790000-0000-0000-0000-0000000000d3', 'workbook', 'cs_dbl793', 'GBP', 799, 133, 'pending');
select pg_temp.as_service();
select app.grant_purchase_entitlement('79790000-0000-0000-0000-0000000000f7', 'pi_dbl793', null, 799, 133, 'GBP');
select app.record_sale_receipt('79790000-0000-0000-0000-0000000000f7', false, null, 30);
-- grant pointed the one entitlement at f7; refund f7 in full
select app.record_refund('refund', 're_dbl793', 'pi_dbl793', 799, 'GBP', false, null, 'duplicate');
reset role;
select set_config('request.jwt.claims', '', true);
do $$ begin
  perform pg_temp.check('E3 a refund of the later purchase keeps access on the earlier one', 1,
    (select count(*) from public.entitlements where user_id = '79790000-0000-0000-0000-000000000004' and workbook_id = '79790000-0000-0000-0000-0000000000d3' and status = 'active'
       and purchase_id = '79790000-0000-0000-0000-0000000000f5'));
end $$;
-- a dispute on the paid one with no other cover suspends access; won gives it back
select pg_temp.as_service();
select public.dispute_open('du_dbl791', 'pi_dbl791');
reset role;
select set_config('request.jwt.claims', '', true);
do $$ begin
  perform pg_temp.check('E4 a dispute with no other cover closes access', 0,
    (select count(*) from public.entitlements where user_id = '79790000-0000-0000-0000-000000000004' and workbook_id = '79790000-0000-0000-0000-0000000000d3' and status = 'active'));
end $$;
select pg_temp.as_service();
select public.dispute_close('du_dbl791', 'pi_dbl791', 'won');
select app.record_refund('refund', 're_dbl791', 'pi_dbl791', 799, 'GBP', false, null, 'requested');
reset role;
select set_config('request.jwt.claims', '', true);
do $$ begin
  perform pg_temp.check('E5 the last paid purchase refunded closes access', 0,
    (select count(*) from public.entitlements where user_id = '79790000-0000-0000-0000-000000000004' and workbook_id = '79790000-0000-0000-0000-0000000000d3' and status = 'active'));
end $$;

-- ---------------------------------------------------------------------------
-- 5. MO-10. A gift or bundle dispute gets a dispute row; the close finds it.
-- ---------------------------------------------------------------------------
select pg_temp.as_service();
do $$
declare r text; j jsonb;
begin
  r := public.dispute_record_conversion('du_gift79', 'pi_gift79', 'gift');
  if r <> 'recorded' then raise exception 'gift dispute: %', r; end if;
  if public.dispute_record_conversion('du_gift79', 'pi_gift79', 'gift') <> 'unchanged' then raise exception 'gift dispute repeat'; end if;
  if public.dispute_record_conversion('du_bund79', 'pi_bund79', 'bundle') <> 'recorded' then raise exception 'bundle dispute'; end if;
  j := public.dispute_close('du_gift79', 'pi_gift79', 'lost');
  if j ->> 'kind' <> 'gift' or j ->> 'status' <> 'lost' then raise exception 'gift dispute close: %', j; end if;
  begin
    perform public.dispute_record_conversion('du_x79', 'pi_x79', 'workbook');
    raise exception 'a workbook kind was accepted';
  exception when check_violation then null; end;
end $$;
reset role;
select set_config('request.jwt.claims', '', true);
do $$ begin
  perform pg_temp.check('F1 gift and bundle disputes recorded', 2,
    (select count(*) from public.payment_disputes where stripe_dispute_id in ('du_gift79', 'du_bund79') and kind in ('gift', 'bundle')));
end $$;

-- ---------------------------------------------------------------------------
-- 6. The gift author share is half the VAT-inclusive list price, a rule of
-- its own: not the sale rate, and not worked out on net receipts.
-- ---------------------------------------------------------------------------
insert into public.workbooks (id, code, book_id, org_id, slug, title, card_line, genre_id, depth, status, badge, price_point_id) values
  ('79790000-0000-0000-0000-0000000000d4', 'AK-MR794', '79790000-0000-0000-0000-0000000000c1', '79790000-0000-0000-0000-0000000000a1', 'mr-wb-794', 'MR WB 4', 'Card', 'productivity', 'full', 'live', 'official', 'p3');
update public.price_points set amounts = jsonb_set(coalesce(amounts, '{}'::jsonb), '{GBP}', '1199') where id = 'p3';
insert into public.subscriptions (user_id, tenant_id, stripe_customer_id, stripe_subscription_id, plan, status, observed_at) values
  ('79790000-0000-0000-0000-000000000005', '00000000-0000-0000-0000-00000000000a', 'cus_mr795', 'sub_mr795', 'member_month', 'active', now());
create or replace function pg_temp.h(p text) returns text language sql as $$ select md5(p) || md5(p || 'x') $$;
select pg_temp.as_service();
do $$
declare r record;
begin
  select * into r from public.gift_send_for('79790000-0000-0000-0000-000000000005', '79790000-0000-0000-0000-0000000000d4', 'friend79@test', pg_temp.h('g79'));
  if r.status <> 'sent' then raise exception 'gift send: %', r.status; end if;
  if public.gift_claim('79790000-0000-0000-0000-000000000006', pg_temp.h('g79'), false) <> 'claimed' then raise exception 'gift claim'; end if;
end $$;
reset role;
select set_config('request.jwt.claims', '', true);
do $$
declare l public.royalty_lines;
begin
  select * into l from public.royalty_lines where kind = 'gift_share' and org_id = '79790000-0000-0000-0000-0000000000a1';
  perform pg_temp.check('G1 gift share is half of 11.99 VAT included, rounded down', 599, l.author_minor);
  perform pg_temp.check('G2 the base is the VAT-inclusive price', 1199, l.net_base_minor);
  if l.rate <> 0.5 then raise exception 'G3 gift rate should be one half, saw %', l.rate; end if;
end $$;

rollback;
