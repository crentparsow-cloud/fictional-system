-- 0084 Retest fixes. Ported from the independent retest of fix plan 2
-- (syr2/retest2/proofs) and the second review (syr2/access/proofs AC-03).
--   1. RX2-1  a reader who bought a title, a gift, a gift membership, a
--             membership and a title on a tenant site is erased end to end,
--             and so is a member of staff who wrote ledger rows; every other
--             change to the ledgers is still refused.
--   2. AC-03  the licence report bands "people started" near the seat count.
--   3. RX2-2  a new function in public is not executable by anon or
--             tenant_reader, and every function they can run is on a list.
--   4. RX2-3  record_page_view is the service role's, and tags are a list.
--   5. RX2-5  a tenant sale is refused when its site has closed.
--   6. AS-02  a sign-in code try counts only for the request that asked.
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

-- ---------------------------------------------------------------------------
-- 3. RX2-2. Functions in public and who may run them (first, before any
-- fixture adds its own helpers)
-- ---------------------------------------------------------------------------
create function public.rx84_probe() returns int language sql security definer set search_path = '' as 'select 1';
do $$ begin
  if has_function_privilege('anon', 'public.rx84_probe()', 'execute') or has_function_privilege('tenant_reader', 'public.rx84_probe()', 'execute')
     or has_function_privilege('authenticated', 'public.rx84_probe()', 'execute') then
    raise exception 'RX2-2: a new function in public is executable through PUBLIC';
  end if;
end $$;
drop function public.rx84_probe();

-- Every function in public that anon or tenant_reader can run is on this
-- list. Extension functions and the test shim's helpers are left out. A new
-- grant to anon or tenant_reader must be added here on purpose.
do $$
declare
  v_allowed text[] := array[
    -- anon: signed-out pages, links in emails, the proxy's lookups
    'author_link_lookup(text)', 'author_recommendations_for(text)', 'current_terms(text)', 'explore_signals(uuid)', 'gift_preview(text)',
    'group_self_serve_open()', 'marketing_unsubscribe(text)', 'org_church_band_for(integer)', 'org_invite_view(text)', 'org_join_link_view(text)',
    'org_seat_decline(text)', 'org_seat_invite_view(text)', 'org_self_serve_open()', 'partner_link_view(text)',
    'record_funnel_event(text,uuid,uuid,integer,text)', 'resolve_tenant(text)', 'royalty_rates()', 'tenant_catalogue(uuid)',
    'tenant_checkout_enabled(uuid)', 'tenant_sign_in_enabled(uuid)', 'tenant_site(uuid)', 'workbook_recommendations(text)',
    -- tenant_reader: the reader's own gates on a tenant host (0073)
    'tenant_reader_accept_terms(text)', 'tenant_reader_confirm_adult(text)', 'tenant_reader_gates()', 'tenant_reader_set_health_consent(text)'];
  v_bad text;
begin
  select string_agg(x.sig || ' (' || x.who || ')', ', ' order by x.sig) into v_bad
    from (
      select p.oid::regprocedure::text as sig,
             concat_ws('/', case when has_function_privilege('anon', p.oid, 'execute') then 'anon' end,
                            case when has_function_privilege('tenant_reader', p.oid, 'execute') then 'tenant_reader' end) as who,
             p.oid
        from pg_proc p
       where p.pronamespace = 'public'::regnamespace
         and (has_function_privilege('anon', p.oid, 'execute') or has_function_privilege('tenant_reader', p.oid, 'execute'))
         and not exists (select 1 from pg_depend d where d.objid = p.oid and d.classid = 'pg_proc'::regclass and d.deptype = 'e')
         and p.proname not like 'test\_%'
    ) x
   where not (x.sig = any (select 'public.' || a from unnest(v_allowed) a) or x.sig = any (v_allowed));
  if v_bad is not null then raise exception 'RX2-2: not on the allow list: %', v_bad; end if;
end $$;

-- ---------------------------------------------------------------------------
-- 1. RX2-1. Erasure of a buyer and of staff
-- ---------------------------------------------------------------------------
-- R the reader who goes, K a reader who stays, S staff who wrote ledger
-- rows and goes, O a platform owner. Org A runs tenant T (Akana sells).
insert into auth.users (id, email) values
  ('e8400000-0000-0000-0000-000000000001', 'gone84@test.example'),
  ('e8400000-0000-0000-0000-000000000002', 'keep84@test.example'),
  ('e8400000-0000-0000-0000-000000000003', 'staff84@test.example'),
  ('e8400000-0000-0000-0000-000000000009', 'owner84@test.example');
insert into public.profiles (user_id) values
  ('e8400000-0000-0000-0000-000000000001'), ('e8400000-0000-0000-0000-000000000002'),
  ('e8400000-0000-0000-0000-000000000003'), ('e8400000-0000-0000-0000-000000000009')
on conflict (user_id) do nothing;

insert into public.organisations (id, code, kind, legal_name, display_name, slug, country) values
  ('e8400000-0000-0000-0000-0000000000a1', 'PB-RX84A', 'publisher', 'Org 84A Ltd', 'Org 84A', 'org-84a', 'GB');
insert into public.tenants (id, slug, kind, org_id, name, plan, seller_of_record) values
  ('e8400000-0000-0000-0000-0000000000b1', 'org-84a', 'white_label', 'e8400000-0000-0000-0000-0000000000a1', 'Org 84A Books', 'pro', 'akana');
insert into public.books (id, org_id, slug, title) values
  ('e8400000-0000-0000-0000-0000000000c1', 'e8400000-0000-0000-0000-0000000000a1', 'book-84a', 'Book 84A');
update public.price_points set amounts = '{"GBP": 899}'::jsonb, stripe_price_id = 'price_test84', active = true where id = 'p2';
insert into public.workbooks (id, code, book_id, org_id, slug, title, card_line, genre_id, depth, status, badge, is_demo, price_point_id) values
  ('e8400000-0000-0000-0000-0000000000d1', 'AK-RX841', 'e8400000-0000-0000-0000-0000000000c1', 'e8400000-0000-0000-0000-0000000000a1',
   'wb-84a', 'Workbook 84A', 'Card', 'productivity', 'full', 'live', 'official', false, 'p2'),
  ('e8400000-0000-0000-0000-0000000000d2', 'AK-RX842', 'e8400000-0000-0000-0000-0000000000c1', 'e8400000-0000-0000-0000-0000000000a1',
   'wb-84b', 'Workbook 84B', 'Card', 'productivity', 'full', 'live', 'official', false, 'p2');
insert into public.workbook_versions (id, workbook_id, semver, content, content_hash, published_at) values
  ('e8400000-0000-0000-0000-0000000000f1', 'e8400000-0000-0000-0000-0000000000d1', '1.0.0', '{}'::jsonb, repeat('e', 64), now());
alter table public.tenant_listings disable trigger tenant_listings_guard;
insert into public.tenant_listings (tenant_id, workbook_id) values
  ('e8400000-0000-0000-0000-0000000000b1', 'e8400000-0000-0000-0000-0000000000d2');
alter table public.tenant_listings enable trigger tenant_listings_guard;

select test_as('e8400000-0000-0000-0000-000000000009', array['owner']);
select public.set_tenant_sign_in('e8400000-0000-0000-0000-0000000000b1', true, 'test');
select public.set_tenant_checkout('e8400000-0000-0000-0000-0000000000b1', true, 'test');
reset role;
select set_config('request.jwt.claims', '', true);

-- The purchases, as checkout and the webhook leave them.
insert into public.purchases (id, user_id, tenant_id, workbook_id, kind, price_point_id, stripe_checkout_session_id, currency, amount_minor, status) values
  ('e8400000-0000-0000-0000-0000000000e1', 'e8400000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000a', 'e8400000-0000-0000-0000-0000000000d1', 'workbook', 'p2', 'cs_rx84_1', 'GBP', 899, 'pending'),
  ('e8400000-0000-0000-0000-0000000000e3', 'e8400000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-00000000000a', 'e8400000-0000-0000-0000-0000000000d1', 'workbook', 'p2', 'cs_rx84_3', 'GBP', 899, 'pending');
insert into public.purchases (id, user_id, tenant_id, sale_tenant_id, workbook_id, kind, price_point_id, stripe_checkout_session_id, currency, amount_minor, status) values
  ('e8400000-0000-0000-0000-0000000000e2', 'e8400000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000a', 'e8400000-0000-0000-0000-0000000000b1', 'e8400000-0000-0000-0000-0000000000d2', 'workbook', 'p2', 'cs_rx84_2', 'GBP', 899, 'pending');
-- A membership, ended before the deletion is due.
insert into public.subscriptions (user_id, tenant_id, stripe_customer_id, stripe_subscription_id, plan, status, observed_at) values
  ('e8400000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000a', 'cus_rx84', 'sub_rx84', 'member_month', 'active', now());
insert into public.subscription_invoices (user_id, tenant_id, stripe_invoice_id, stripe_subscription_id, status, currency, amount_minor, tax_minor, paid_at) values
  ('e8400000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000a', 'in_rx84', 'sub_rx84', 'paid', 'GBP', 799, 133, now() - interval '20 days');
-- A workbook gift given (the ledger points at it) and a gift membership bought.
insert into public.workbook_gifts (id, giver_id, workbook_id, recipient_email, recipient_norm, token_hash, quarter, status, expires_at) values
  ('e8400000-0000-0000-0000-000000000531', 'e8400000-0000-0000-0000-000000000001', 'e8400000-0000-0000-0000-0000000000d1', 'pal84@test.example', 'pal84@test.example', repeat('1', 64), '2026-Q4', 'sent', now() + interval '30 days');
insert into public.marketing_pool_ledger (entry_kind, gift_id, org_id, workbook_id, currency, amount_minor, livemode) values
  ('gift_author_payment', 'e8400000-0000-0000-0000-000000000531', 'e8400000-0000-0000-0000-0000000000a1', 'e8400000-0000-0000-0000-0000000000d1', 'GBP', -100, false);
insert into public.gift_memberships (id, tenant_id, buyer_id, recipient_email, recipient_name, sender_name, message, months, status, stripe_checkout_session_id, currency, claim_token) values
  ('e8400000-0000-0000-0000-000000000541', '00000000-0000-0000-0000-00000000000a', 'e8400000-0000-0000-0000-000000000001', 'sam84@test.example', 'Sam', 'Gone', 'Enjoy', 3, 'pending', 'cs_rx84_gift', 'GBP', repeat('a', 40));

select pg_temp.as_service();
do $$
declare v text;
begin
  perform public.grant_purchase_entitlement('e8400000-0000-0000-0000-0000000000e1', 'pi_rx84_1', null, 899, 149, 'GBP');
  perform public.grant_purchase_entitlement('e8400000-0000-0000-0000-0000000000e2', 'pi_rx84_2', null, 899, 149, 'GBP');
  perform public.grant_purchase_entitlement('e8400000-0000-0000-0000-0000000000e3', 'pi_rx84_3', null, 899, 149, 'GBP');
  v := public.record_sale_receipt('e8400000-0000-0000-0000-0000000000e1', false, null, 50);
  if v <> 'recorded' then raise exception 'marketplace receipt: %', v; end if;
  v := public.record_sale_receipt('e8400000-0000-0000-0000-0000000000e2', false, null, 50);
  if v <> 'recorded' then raise exception 'tenant receipt: %', v; end if;
  v := public.record_sale_receipt('e8400000-0000-0000-0000-0000000000e3', false, null, 50);
  if v <> 'recorded' then raise exception 'other reader receipt: %', v; end if;
  perform public.record_membership_receipt('in_rx84', false, 'pi_rx84_m', null, 40);
  perform public.gift_mark_paid('cs_rx84_gift', 'pi_rx84_gift', 2397, 400, 'GBP');
  perform public.record_tenant_checkout_consent('e8400000-0000-0000-0000-000000000001', 'e8400000-0000-0000-0000-0000000000b1', 'workbook', 'immediate-access-2026-10', 'e8400000-0000-0000-0000-0000000000d2', null);
end $$;
reset role;
select set_config('request.jwt.claims', '', true);

do $$ begin
  if (select count(*) from public.royalty_receipts where user_id = 'e8400000-0000-0000-0000-000000000001') < 3 then
    raise exception 'setup: the reader should have a sale, a tenant sale and a membership receipt, has %',
      (select count(*) from public.royalty_receipts where user_id = 'e8400000-0000-0000-0000-000000000001');
  end if;
  if (select status from public.gift_memberships where id = 'e8400000-0000-0000-0000-000000000541') <> 'paid' then raise exception 'setup: gift not paid'; end if;
  if not exists (select 1 from public.royalty_receipts r where r.user_id = 'e8400000-0000-0000-0000-000000000001' and r.sale_tenant_id = 'e8400000-0000-0000-0000-0000000000b1') then
    raise exception 'setup: no tenant receipt';
  end if;
end $$;

-- Staff S wrote a terms version, a royalty setting, an adjustment line and
-- approved a facilitator guide.
insert into public.terms_versions (doc, version, summary, is_draft, effective_at, created_by)
values ('dpa', 'rx84-test', 'test', true, now() + interval '1 year', 'e8400000-0000-0000-0000-000000000003');
do $$
declare r public.royalty_config;
begin
  if not exists (select 1 from public.royalty_config where created_by = 'e8400000-0000-0000-0000-000000000003') then
    select * into r from public.royalty_config c order by c.effective_from desc limit 1;
    insert into public.royalty_config (effective_from, is_placeholder, sale_rate_author, sale_rate_author_link, pool_share_author, pool_step_cap,
      pool_activity_floor, fee_treatment, refund_window_days, first_payout_hold_days, min_payout_minor, approval_above_minor, payout_day, note,
      created_by, payout_cadence, payout_weekday)
    values (r.effective_from, r.is_placeholder, r.sale_rate_author, r.sale_rate_author_link, r.pool_share_author, r.pool_step_cap,
      r.pool_activity_floor, r.fee_treatment, r.refund_window_days, r.first_payout_hold_days, r.min_payout_minor, r.approval_above_minor, r.payout_day, 'rx84 test',
      'e8400000-0000-0000-0000-000000000003', r.payout_cadence, r.payout_weekday);
  end if;
end $$;
insert into public.royalty_lines (org_id, workbook_id, tenant_id, kind, period, currency, livemode, author_minor, idem_key, note, created_by, occurred_at)
values ('e8400000-0000-0000-0000-0000000000a1', 'e8400000-0000-0000-0000-0000000000d1', '00000000-0000-0000-0000-00000000000a', 'adjustment',
        to_char(now(), 'YYYY-MM'), 'GBP', false, 10, 'rx84-adjustment', 'test', 'e8400000-0000-0000-0000-000000000003', now());
insert into public.facilitator_guides (id, workbook_id, version_id, content, content_hash, status, saved_by, approved_by, approved_at) values
  ('e8400000-0000-0000-0000-000000000f61', 'e8400000-0000-0000-0000-0000000000d1', 'e8400000-0000-0000-0000-0000000000f1', '{}'::jsonb, repeat('9', 64),
   'approved', 'e8400000-0000-0000-0000-000000000003', 'e8400000-0000-0000-0000-000000000003', now());

-- While the people exist, nothing in the ledgers may change, the links included.
do $$ begin
  begin update public.royalty_receipts set user_id = null where user_id = 'e8400000-0000-0000-0000-000000000002';
    raise exception 'a live reader was unlinked from a receipt'; exception when insufficient_privilege then null; end;
  begin update public.royalty_receipts set user_id = 'e8400000-0000-0000-0000-000000000002' where user_id = 'e8400000-0000-0000-0000-000000000001';
    raise exception 'a receipt was moved to another reader'; exception when insufficient_privilege then null; end;
  begin update public.royalty_lines set created_by = null where idem_key = 'rx84-adjustment';
    raise exception 'a live author of a line was unlinked'; exception when insufficient_privilege then null; end;
  begin update public.royalty_config set created_by = null where created_by = 'e8400000-0000-0000-0000-000000000003';
    raise exception 'a live author of a setting was unlinked'; exception when insufficient_privilege then null; end;
  begin update public.terms_versions set created_by = null where version = 'rx84-test';
    raise exception 'a live author of terms was unlinked'; exception when insufficient_privilege then null; end;
  begin update public.facilitator_guides set approved_by = null where id = 'e8400000-0000-0000-0000-000000000f61';
    raise exception 'a live approver was unlinked'; exception when sqlstate 'AKG08' then null; end;
end $$;

-- The deletion falls due; the membership was cancelled in Stripe first (step 0).
update public.subscriptions set status = 'canceled', canceled_at = now(), ended_at = now() where stripe_subscription_id = 'sub_rx84';
insert into public.account_deletion_requests (user_id, requested_at, cancel_before)
values ('e8400000-0000-0000-0000-000000000001', now() - interval '8 days', now() - interval '1 day');

create temp table rx84_before as
select (select count(*) from public.royalty_receipts) as receipts, (select count(*) from public.royalty_lines) as lines,
       (select count(*) from public.purchases) as purchases, (select count(*) from public.marketing_pool_ledger) as pool,
       (select count(*) from public.checkout_consents) as consents;
grant select on rx84_before to service_role;

select pg_temp.as_service();
do $$ declare ids uuid[]; begin
  select array_agg(user_id) into ids from public.complete_due_deletions();
  if ids is null or not ('e8400000-0000-0000-0000-000000000001' = any (ids)) then raise exception 'the deletion was not completed: %', ids; end if;
end $$;
reset role;
select set_config('request.jwt.claims', '', true);

-- Step 2, as auth.admin.deleteUser does it. This is what failed for every buyer.
delete from auth.users where id = 'e8400000-0000-0000-0000-000000000001';
delete from auth.users where id = 'e8400000-0000-0000-0000-000000000003';

do $$
declare b record;
begin
  select * into b from rx84_before;
  if exists (select 1 from auth.users where id in ('e8400000-0000-0000-0000-000000000001', 'e8400000-0000-0000-0000-000000000003')) then
    raise exception 'an auth user is still there';
  end if;
  -- The records are kept, unlinked from the person.
  if (select count(*) from public.royalty_receipts) <> b.receipts then raise exception 'a receipt was lost'; end if;
  if (select count(*) from public.royalty_lines) <> b.lines then raise exception 'a royalty line was lost'; end if;
  if (select count(*) from public.purchases) <> b.purchases then raise exception 'a purchase was lost'; end if;
  if (select count(*) from public.marketing_pool_ledger) <> b.pool then raise exception 'a pool entry was lost'; end if;
  if (select count(*) from public.checkout_consents) <> b.consents then raise exception 'a consent record was lost'; end if;
  if exists (select 1 from public.royalty_receipts where user_id = 'e8400000-0000-0000-0000-000000000001') then raise exception 'a receipt still names the reader'; end if;
  if (select count(*) from public.royalty_receipts r where r.user_id is null and r.purchase_id in ('e8400000-0000-0000-0000-0000000000e1', 'e8400000-0000-0000-0000-0000000000e2')) <> 2 then
    raise exception 'the sale receipts were not kept unlinked';
  end if;
  if not exists (select 1 from public.royalty_receipts r where r.stripe_ref = 'in_rx84' and r.user_id is null) then raise exception 'the membership receipt was not kept unlinked'; end if;
  if (select buyer_id from public.gift_memberships where id = 'e8400000-0000-0000-0000-000000000541') is not null then raise exception 'the gift membership still names the buyer'; end if;
  if (select user_id from public.purchases where id = 'e8400000-0000-0000-0000-0000000000e2') is not null then raise exception 'the tenant purchase still names the reader'; end if;
  if (select sale_tenant_id from public.purchases where id = 'e8400000-0000-0000-0000-0000000000e2') <> 'e8400000-0000-0000-0000-0000000000b1' then raise exception 'the tenant sale lost its site'; end if;
  if (select created_by from public.royalty_lines where idem_key = 'rx84-adjustment') is not null then raise exception 'the line still names staff'; end if;
  if exists (select 1 from public.royalty_config where created_by = 'e8400000-0000-0000-0000-000000000003') then raise exception 'a setting still names staff'; end if;
  if (select created_by from public.terms_versions where version = 'rx84-test') is not null then raise exception 'terms still name staff'; end if;
  if (select approved_by from public.facilitator_guides where id = 'e8400000-0000-0000-0000-000000000f61') is not null then raise exception 'the guide still names staff'; end if;
  -- The reader who stays is untouched.
  if (select user_id from public.royalty_receipts where purchase_id = 'e8400000-0000-0000-0000-0000000000e3') <> 'e8400000-0000-0000-0000-000000000002' then raise exception 'the other reader lost a receipt'; end if;
end $$;

-- The ledgers are still append-only for everything else.
do $$ begin
  begin update public.royalty_receipts set gross_minor = gross_minor + 1 where purchase_id = 'e8400000-0000-0000-0000-0000000000e1';
    raise exception 'an erased receipt was changed'; exception when insufficient_privilege then null; end;
  begin update public.royalty_receipts set user_id = 'e8400000-0000-0000-0000-000000000002' where purchase_id = 'e8400000-0000-0000-0000-0000000000e1';
    raise exception 'an erased receipt was given to another reader'; exception when insufficient_privilege then null; end;
  begin update public.royalty_receipts set user_id = null, gross_minor = 1 where purchase_id = 'e8400000-0000-0000-0000-0000000000e3';
    raise exception 'a receipt was unlinked and changed'; exception when insufficient_privilege then null; end;
  begin delete from public.royalty_receipts where purchase_id = 'e8400000-0000-0000-0000-0000000000e1';
    raise exception 'a receipt was deleted'; exception when insufficient_privilege then null; end;
  begin update public.royalty_lines set author_minor = 1 where idem_key = 'rx84-adjustment';
    raise exception 'a line was changed'; exception when insufficient_privilege then null; end;
  begin delete from public.royalty_lines where idem_key = 'rx84-adjustment';
    raise exception 'a line was deleted'; exception when insufficient_privilege then null; end;
  begin update public.royalty_config set note = 'changed' where note = 'rx84 test';
    raise exception 'a setting was changed'; exception when insufficient_privilege then null; end;
  begin update public.terms_versions set summary = 'changed' where version = 'rx84-test';
    raise exception 'terms were changed'; exception when insufficient_privilege then null; end;
  begin update public.marketing_pool_ledger set amount_minor = 0 where gift_id = 'e8400000-0000-0000-0000-000000000531';
    raise exception 'a pool entry was changed'; exception when insufficient_privilege then null; end;
  begin update public.facilitator_guides set content = '{"x": 1}'::jsonb where id = 'e8400000-0000-0000-0000-000000000f61';
    raise exception 'an approved guide was changed'; exception when sqlstate 'AKG08' then null; end;
end $$;

-- ---------------------------------------------------------------------------
-- 2. AC-03. The licence report bands the starters near the seat count
-- ---------------------------------------------------------------------------
\ir fixtures/org28.sql
-- Eleven seats taken three months ago; ten of the holders start last month.
update public.org_seats set claimed_at = now() - interval '90 days' where licence_id = public.t28('biz_lic');
-- The fixture starts M1 (u28 5) 40 days ago, which falls in last month from
-- about the 10th onwards and made the counts below depend on the date
-- (failed 11 December 2026). Move that start to two months back.
update public.enrolments set started_at = date_trunc('month', now()) - interval '2 months'
 where id = 'a0280000-0000-0000-0000-0000000000a1';
insert into public.enrolments (user_id, tenant_id, workbook_id, version_id, started_at)
select public.u28(n), '00000000-0000-0000-0000-00000000000a', 'a0280000-0000-0000-0000-0000000000c1', 'a0280000-0000-0000-0000-0000000000d1',
       (date_trunc('month', now()) - interval '10 days')
  from unnest(array[3,4,6,7,8,9,10,11,12,18]) n;
select test_as(public.u28(1));
do $$ declare v_seats int; v_started int; v_shown text; begin
  select value into v_seats from public.org_monthly_report(public.t28('biz'), (date_trunc('month', now()) - interval '1 month')::date)
   where scope = 'licence' and metric = 'seats_taken';
  select value, shown into v_started, v_shown from public.org_monthly_report(public.t28('biz'), (date_trunc('month', now()) - interval '1 month')::date)
   where scope = 'licence' and metric = 'people_started';
  if v_seats is not null and v_started is not null and v_seats - v_started < 5 then
    raise exception 'AC-03: the licence report shows % seats and % starters exactly', v_seats, v_started;
  end if;
  if v_shown <> 'nearly_all' or v_started is not null then raise exception 'AC-03: expected nearly_all, saw % %', v_shown, v_started; end if;
end $$;
reset role;
select set_config('request.jwt.claims', '', true);
-- The monthly digest email carries the same pair.
update public.org_profiles set monthly_report = true where org_id = public.t28('biz');
select pg_temp.as_service();
do $$ declare r record; begin
  select * into r from public.org_report_digest((date_trunc('month', now()) - interval '1 month')::date) d where d.org_id = public.t28('biz');
  if found and r.people_started is not null and r.seats_taken - r.people_started < r.threshold then
    raise exception 'AC-03: the digest shows % seats and % starters exactly', r.seats_taken, r.people_started;
  end if;
  if found and r.started_shown <> 'nearly_all' then raise exception 'AC-03: digest shown %', r.started_shown; end if;
end $$;
reset role;
select set_config('request.jwt.claims', '', true);
-- With six of the eleven started, five did not: the figure is exact.
delete from public.enrolments where user_id in (public.u28(9), public.u28(10), public.u28(11), public.u28(12)) and workbook_id = 'a0280000-0000-0000-0000-0000000000c1';
select test_as(public.u28(1));
do $$ declare v_started int; v_shown text; begin
  select value, shown into v_started, v_shown from public.org_monthly_report(public.t28('biz'), (date_trunc('month', now()) - interval '1 month')::date)
   where scope = 'licence' and metric = 'people_started';
  if v_shown <> 'exact' or v_started <> 6 then raise exception 'AC-03: expected exact 6, saw % %', v_shown, v_started; end if;
end $$;
reset role;
select set_config('request.jwt.claims', '', true);

-- ---------------------------------------------------------------------------
-- 4. RX2-3. Page views
-- ---------------------------------------------------------------------------
select set_config('request.jwt.claims', '{"role":"anon"}', true);
set local role anon;
do $$ begin
  begin perform public.record_page_view('home', 'direct', 'spam1');
    raise exception 'RX2-3: anon counted a page view directly'; exception when insufficient_privilege then null; end;
end $$;
reset role;
select set_config('request.jwt.claims', '{"role":"authenticated"}', true);
set local role authenticated;
do $$ begin
  begin perform public.record_page_view('home', 'direct', 'spam1');
    raise exception 'RX2-3: a signed-in reader counted a page view directly'; exception when insufficient_privilege then null; end;
end $$;
reset role;
select set_config('request.jwt.claims', '', true);
select pg_temp.as_service();
select count(*) from generate_series(1, 200) g, lateral (select public.record_page_view('home', 'direct', 'spam' || g)) x;
select public.record_page_view('home', 'social', 'Instagram');
select public.record_page_view('home', 'direct', null);
reset role;
select set_config('request.jwt.claims', '', true);
do $$ begin
  if exists (select 1 from public.page_view_counts where utm_source like 'spam%') then raise exception 'RX2-3: a made-up tag was stored'; end if;
  if (select n from public.page_view_counts where day = (now() at time zone 'utc')::date and page = 'home' and source = 'direct' and utm_source = 'other') <> 200 then
    raise exception 'RX2-3: made-up tags were not counted as other';
  end if;
  if not exists (select 1 from public.page_view_counts where page = 'home' and source = 'social' and utm_source = 'instagram') then raise exception 'RX2-3: a listed tag was lost'; end if;
  if not exists (select 1 from public.page_view_counts where page = 'home' and source = 'direct' and utm_source = '') then raise exception 'RX2-3: no tag was not kept as none'; end if;
end $$;

-- ---------------------------------------------------------------------------
-- 5. RX2-5. A tenant sale completed after the site closed
-- ---------------------------------------------------------------------------
insert into public.purchases (id, user_id, tenant_id, sale_tenant_id, workbook_id, kind, price_point_id, stripe_checkout_session_id, currency, amount_minor, status) values
  ('e8400000-0000-0000-0000-0000000000e5', 'e8400000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-00000000000a', 'e8400000-0000-0000-0000-0000000000b1', 'e8400000-0000-0000-0000-0000000000d2', 'workbook', 'p2', 'cs_rx84_5', 'GBP', 899, 'pending');
select set_config('request.jwt.claims', '{"role":"anon"}', true);
set local role anon;
do $$ begin
  begin perform public.tenant_sale_open('e8400000-0000-0000-0000-0000000000b1'); raise exception 'anon asked tenant_sale_open'; exception when insufficient_privilege then null; end;
  begin perform public.purchase_refuse_tenant_sale('e8400000-0000-0000-0000-0000000000e5', null); raise exception 'anon closed a sale'; exception when insufficient_privilege then null; end;
end $$;
reset role;
select pg_temp.as_service();
do $$ begin
  if not public.tenant_sale_open('e8400000-0000-0000-0000-0000000000b1') then raise exception 'RX2-5: open site reads as closed'; end if;
end $$;
reset role;
select set_config('request.jwt.claims', '', true);
-- The site is suspended after the session was made.
update public.tenants set status = 'suspended' where id = 'e8400000-0000-0000-0000-0000000000b1';
select pg_temp.as_service();
do $$ begin
  if public.tenant_sale_open('e8400000-0000-0000-0000-0000000000b1') then raise exception 'RX2-5: a suspended site reads as open'; end if;
  if not public.purchase_refuse_tenant_sale('e8400000-0000-0000-0000-0000000000e5', 'pi_rx84_5') then raise exception 'RX2-5: the sale was not closed'; end if;
  if public.purchase_refuse_tenant_sale('e8400000-0000-0000-0000-0000000000e5', 'pi_rx84_5') then raise exception 'RX2-5: closed twice'; end if;
  if (select status from public.purchases where id = 'e8400000-0000-0000-0000-0000000000e5') <> 'refunded' then raise exception 'RX2-5: not refunded'; end if;
  if exists (select 1 from public.entitlements where purchase_id = 'e8400000-0000-0000-0000-0000000000e5') then raise exception 'RX2-5: an entitlement was granted'; end if;
  -- Only a pending tenant sale.
  begin perform public.purchase_refuse_tenant_sale('e8400000-0000-0000-0000-0000000000e3', null); raise exception 'RX2-5: a marketplace sale was closed'; exception when sqlstate 'AKT02' then null; end;
end $$;
reset role;
select set_config('request.jwt.claims', '', true);
update public.tenants set status = 'active' where id = 'e8400000-0000-0000-0000-0000000000b1';

-- ---------------------------------------------------------------------------
-- 6. AS-02. A code try counts only for the request that asked for the code
-- ---------------------------------------------------------------------------
select pg_temp.as_service();
do $$
declare
  e text := repeat('a', 64);   -- the address, hashed
  mine text := repeat('b', 64); -- the token of the browser that asked
  other text := repeat('c', 64); -- someone else's guess
  i int;
begin
  perform public.signin_code_window_for(e, mine);
  -- A third party with the address but not the token spends nothing.
  for i in 1..10 loop
    if public.signin_code_try_for(e, other, null) then raise exception 'AS-02: a try without the request token counted'; end if;
  end loop;
  if (select tries from public.signin_code_tries where key_hash = e) <> 0 then raise exception 'AS-02: the owner lost tries to a stranger'; end if;
  -- The owner still has five.
  for i in 1..5 loop
    if not public.signin_code_try_for(e, mine, null) then raise exception 'AS-02: try % refused for the owner', i; end if;
  end loop;
  if public.signin_code_try_for(e, mine, null) then raise exception 'AS-02: a sixth try'; end if;
  -- A new code: five fresh tries, and the old token no longer counts.
  perform public.signin_code_window_for(e, other);
  if public.signin_code_try_for(e, mine, null) then raise exception 'AS-02: an old request token counted'; end if;
  if not public.signin_code_try_for(e, other, null) then raise exception 'AS-02: the new request was refused'; end if;
  -- The old two-argument try cannot spend a window opened for a request.
  if public.signin_code_try(e, null) then raise exception 'AS-02: the old try spent a request window'; end if;
  -- The right code clears only that request's count.
  perform public.signin_code_passed_for(e, mine);
  if not exists (select 1 from public.signin_code_tries where key_hash = e) then raise exception 'AS-02: a stale token cleared the count'; end if;
  perform public.signin_code_passed_for(e, other);
  if exists (select 1 from public.signin_code_tries where key_hash = e) then raise exception 'AS-02: the count was not cleared'; end if;
end $$;
reset role;
select set_config('request.jwt.claims', '{"role":"authenticated"}', true);
set local role authenticated;
do $$ begin
  begin perform public.signin_code_try_for(repeat('a', 64), repeat('b', 64), null); raise exception 'a reader called the counter'; exception when insufficient_privilege then null; end;
end $$;
reset role;
select set_config('request.jwt.claims', '', true);

rollback;
