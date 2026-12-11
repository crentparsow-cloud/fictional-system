-- 0083 Checkout on tenant hosts (fix plan 2, batch 6). The flag is off and
-- changes only through the owner's switch; a tenant sale is checked and its
-- royalty channel set in the database; the receipt and the royalty line
-- carry the site; the consent functions are the service role's and refuse
-- what the checkout action refuses; tenant_reader gains nothing; a sale for
-- one site cannot be recorded as another's. Each block must raise or return
-- the expected value; a failure aborts the script.
\set ON_ERROR_STOP on

begin;

-- r1 an ordinary reader, r2 has two-step sign-in, r3 has a deletion pending,
-- o1 a platform owner. Org A runs tenant A; org B runs tenant B; tenant C
-- (org A) is its own seller of record.
insert into auth.users (id, email) values
  ('a8300000-0000-0000-0000-000000000001', 'reader83a@test'),
  ('a8300000-0000-0000-0000-000000000002', 'reader83mfa@test'),
  ('a8300000-0000-0000-0000-000000000003', 'reader83ro@test'),
  ('a8300000-0000-0000-0000-000000000009', 'owner83@test');
insert into public.profiles (user_id) values
  ('a8300000-0000-0000-0000-000000000001'), ('a8300000-0000-0000-0000-000000000002'),
  ('a8300000-0000-0000-0000-000000000003'), ('a8300000-0000-0000-0000-000000000009')
on conflict (user_id) do nothing;
insert into auth.mfa_factors (user_id, status) values ('a8300000-0000-0000-0000-000000000002', 'verified');
insert into public.account_deletion_requests (user_id, cancel_before) values ('a8300000-0000-0000-0000-000000000003', now() + interval '30 days');

insert into public.organisations (id, code, kind, legal_name, display_name, slug, country) values
  ('a8300000-0000-0000-0000-0000000000a1', 'PB-TC83A', 'publisher', 'Org 83A Ltd', 'Org 83A', 'org-83a', 'GB'),
  ('a8300000-0000-0000-0000-0000000000a2', 'PB-TC83B', 'publisher', 'Org 83B Ltd', 'Org 83B', 'org-83b', 'GB');
insert into public.tenants (id, slug, kind, org_id, name, plan, seller_of_record) values
  ('a8300000-0000-0000-0000-0000000000b1', 'org-83a', 'white_label', 'a8300000-0000-0000-0000-0000000000a1', 'Org 83A Books', 'pro', 'akana'),
  ('a8300000-0000-0000-0000-0000000000b2', 'org-83b', 'white_label', 'a8300000-0000-0000-0000-0000000000a2', 'Org 83B Books', 'pro', 'akana'),
  ('a8300000-0000-0000-0000-0000000000b3', 'org-83c', 'white_label', 'a8300000-0000-0000-0000-0000000000a1', 'Org 83C Books', 'pro', 'tenant');
insert into public.books (id, org_id, slug, title) values
  ('a8300000-0000-0000-0000-0000000000c1', 'a8300000-0000-0000-0000-0000000000a1', 'book-83a', 'Book 83A');
-- d1 org A, live, priced, listed by A, B and C. d2 demo. d3 on the faith
-- shelf. d4 not listed anywhere. All on the marketplace tenant (the default).
insert into public.themes (id, name, shelf_id) values ('faith-83', 'Faith 83', 'faith-and-spirituality') on conflict (id) do nothing;
update public.price_points set amounts = '{"GBP": 899}'::jsonb, stripe_price_id = 'price_test83', active = true where id = 'p2';
insert into public.workbooks (id, code, book_id, org_id, slug, title, card_line, genre_id, depth, status, badge, is_demo, price_point_id, theme_id) values
  ('a8300000-0000-0000-0000-0000000000d1', 'AK-TC831', 'a8300000-0000-0000-0000-0000000000c1', 'a8300000-0000-0000-0000-0000000000a1',
   'wb-83a', 'Workbook 83A', 'Card', 'productivity', 'full', 'live', 'official', false, 'p2', null),
  ('a8300000-0000-0000-0000-0000000000d2', 'AK-TC832', 'a8300000-0000-0000-0000-0000000000c1', 'a8300000-0000-0000-0000-0000000000a1',
   'wb-83b', 'Workbook 83B', 'Card', 'productivity', 'full', 'live', 'demo', true, 'p2', null),
  ('a8300000-0000-0000-0000-0000000000d3', 'AK-TC833', 'a8300000-0000-0000-0000-0000000000c1', 'a8300000-0000-0000-0000-0000000000a1',
   'wb-83c', 'Workbook 83C', 'Card', 'productivity', 'full', 'live', 'official', false, 'p2', 'faith-83'),
  ('a8300000-0000-0000-0000-0000000000d4', 'AK-TC834', 'a8300000-0000-0000-0000-0000000000c1', 'a8300000-0000-0000-0000-0000000000a1',
   'wb-83d', 'Workbook 83D', 'Card', 'productivity', 'full', 'live', 'official', false, 'p2', null);
-- A real tenant may list only its own organisation's real titles (0023).
-- The guard is set aside for this setup only, so the database's own checks
-- on a sale are tested with listings that rule would refuse today.
alter table public.tenant_listings disable trigger tenant_listings_guard;
insert into public.tenant_listings (tenant_id, workbook_id) values
  ('a8300000-0000-0000-0000-0000000000b1', 'a8300000-0000-0000-0000-0000000000d1'),
  ('a8300000-0000-0000-0000-0000000000b2', 'a8300000-0000-0000-0000-0000000000d1'),
  ('a8300000-0000-0000-0000-0000000000b3', 'a8300000-0000-0000-0000-0000000000d1'),
  ('a8300000-0000-0000-0000-0000000000b1', 'a8300000-0000-0000-0000-0000000000d2'),
  ('a8300000-0000-0000-0000-0000000000b1', 'a8300000-0000-0000-0000-0000000000d3');
alter table public.tenant_listings enable trigger tenant_listings_guard;

-- Sign-in on for A, B and C (0073), by the owner with a second factor.
select test_as('a8300000-0000-0000-0000-000000000009', array['owner']);
select public.set_tenant_sign_in('a8300000-0000-0000-0000-0000000000b1', true, 'test');
select public.set_tenant_sign_in('a8300000-0000-0000-0000-0000000000b2', true, 'test');
select public.set_tenant_sign_in('a8300000-0000-0000-0000-0000000000b3', true, 'test');
reset role;
select set_config('request.jwt.claims', '', true);

-- ---------------------------------------------------------------------------
-- 1. Off by default, and the flag changes only through the switch
-- ---------------------------------------------------------------------------
do $$ begin
  if public.tenant_checkout_enabled('a8300000-0000-0000-0000-0000000000b1') then raise exception 'checkout is on by default'; end if;
  if (select enabled from public.feature_flags where key = 'tenant_checkout' and scope = 'global') then raise exception 'the global row is on'; end if;
  begin
    insert into public.feature_flags (key, scope, scope_id, enabled) values ('tenant_checkout', 'tenant', 'a8300000-0000-0000-0000-0000000000b1', true);
    raise exception 'a direct write switched checkout on';
  exception when insufficient_privilege then null; end;
  begin
    update public.feature_flags set enabled = true where key = 'tenant_checkout' and scope = 'global';
    raise exception 'a direct write changed the global row';
  exception when insufficient_privilege then null; end;
end $$;

-- An owner at aal1, a null or blank reason, and a non-owner are refused.
select set_config('request.jwt.claim.sub', 'a8300000-0000-0000-0000-000000000009', true);
select set_config('request.jwt.claims', jsonb_build_object('sub', 'a8300000-0000-0000-0000-000000000009', 'role', 'authenticated', 'aal', 'aal1', 'amr', '[]'::jsonb,
  'app_metadata', jsonb_build_object('platform_roles', '["owner"]'::jsonb))::text, true);
set local role authenticated;
do $$ begin
  begin perform public.set_tenant_checkout('a8300000-0000-0000-0000-0000000000b1', true, 'no second factor'); raise exception 'an owner at aal1 used the switch'; exception when sqlstate 'AKM01' or insufficient_privilege then null; end;
end $$;
reset role;
select set_config('request.jwt.claims', '', true);
select test_as('a8300000-0000-0000-0000-000000000001');
do $$ begin
  begin perform public.set_tenant_checkout('a8300000-0000-0000-0000-0000000000b1', true, 'x'); raise exception 'a reader used the switch'; exception when insufficient_privilege then null; end;
end $$;
reset role;
select set_config('request.jwt.claims', '', true);
select test_as('a8300000-0000-0000-0000-000000000009', array['owner']);
do $$ begin
  begin perform public.set_tenant_checkout('a8300000-0000-0000-0000-0000000000b1', true, null); raise exception 'the switch took a null reason'; exception when check_violation then null; end;
  begin perform public.set_tenant_checkout('a8300000-0000-0000-0000-0000000000b1', true, '  '); raise exception 'the switch took a blank reason'; exception when check_violation then null; end;
  begin perform public.set_tenant_checkout('00000000-0000-0000-0000-00000000000a', true, 'x'); raise exception 'the marketplace was switched on'; exception when no_data_found then null; end;
  perform public.set_tenant_checkout('a8300000-0000-0000-0000-0000000000b1', true, 'pilot');
  perform public.set_tenant_checkout('a8300000-0000-0000-0000-0000000000b2', true, 'pilot');
  perform public.set_tenant_checkout('a8300000-0000-0000-0000-0000000000b3', true, 'pilot');
end $$;
reset role;
select set_config('request.jwt.claims', '', true);
do $$ begin
  if not public.tenant_checkout_enabled('a8300000-0000-0000-0000-0000000000b1') then raise exception 'the switch did not turn checkout on'; end if;
  if (select count(*) from public.audit_log where action = 'flag.changed' and target = 'flag:tenant_checkout' and tenant_id = 'a8300000-0000-0000-0000-0000000000b1') <> 1 then
    raise exception 'the switch was not audited';
  end if;
  -- A tenant that is its own seller of record never has Akana's checkout.
  if public.tenant_checkout_enabled('a8300000-0000-0000-0000-0000000000b3') then raise exception 'checkout is on for a tenant that sells for itself'; end if;
end $$;

-- ---------------------------------------------------------------------------
-- 2. Who may call what. tenant_reader, anon and authenticated reach none of
--    the service role functions and cannot read the switch through PUBLIC.
-- ---------------------------------------------------------------------------
do $$
declare f text;
begin
  foreach f in array array[
    'public.record_tenant_checkout_consent(uuid,uuid,text,text,uuid,text)',
    'public.link_tenant_checkout_consent(uuid,uuid,bigint,text)',
    'public.tenant_checkout_reader_state(uuid,uuid,uuid)',
    'app.tenant_may_sell(uuid,uuid)',
    'app.purchases_sale_tenant_guard()',
    'app.royalty_receipt_sale_tenant()',
    'app.royalty_line_sale_tenant()',
    'app.guard_tenant_checkout_flag()'] loop
    if has_function_privilege('anon', f, 'execute') or has_function_privilege('authenticated', f, 'execute') or has_function_privilege('tenant_reader', f, 'execute') then
      raise exception 'a client role can execute %', f;
    end if;
  end loop;
  if has_function_privilege('tenant_reader', 'public.tenant_checkout_enabled(uuid)', 'execute') then raise exception 'tenant_reader can read the switch'; end if;
  if has_function_privilege('tenant_reader', 'public.set_tenant_checkout(uuid,boolean,text)', 'execute') then raise exception 'tenant_reader can use the switch'; end if;
  if has_function_privilege('anon', 'public.set_tenant_checkout(uuid,boolean,text)', 'execute') then raise exception 'anon can use the switch'; end if;
  if not has_function_privilege('anon', 'public.tenant_checkout_enabled(uuid)', 'execute') then raise exception 'anon cannot read the switch'; end if;
  if has_any_column_privilege('tenant_reader', 'public.purchases', 'select') or has_any_column_privilege('tenant_reader', 'public.checkout_consents', 'select') then
    raise exception 'tenant_reader can read purchases or consents';
  end if;
end $$;

-- A tenant session calling the consent function is refused by privilege.
select test_as_tenant_reader('a8300000-0000-0000-0000-000000000001', 'a8300000-0000-0000-0000-0000000000b1');
do $$ begin
  begin
    perform public.record_tenant_checkout_consent('a8300000-0000-0000-0000-000000000001', 'a8300000-0000-0000-0000-0000000000b1', 'workbook', 'immediate-access-2026-10', 'a8300000-0000-0000-0000-0000000000d1', null);
    raise exception 'a tenant session recorded a consent';
  exception when insufficient_privilege then null; end;
end $$;
reset role;
-- Signed out: nothing.
select set_config('request.jwt.claims', '', true);
set local role anon;
do $$ begin
  begin perform public.tenant_checkout_reader_state('a8300000-0000-0000-0000-000000000001', 'a8300000-0000-0000-0000-0000000000b1', 'a8300000-0000-0000-0000-0000000000d1'); raise exception 'anon read reader state'; exception when insufficient_privilege then null; end;
  if (select count(*) from public.feature_flags where key = 'tenant_checkout' and false) <> 0 then raise exception 'unreachable'; end if;
end $$;
reset role;

-- ---------------------------------------------------------------------------
-- 3. The consent: each refusal the checkout action makes, made again here
-- ---------------------------------------------------------------------------
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
do $$
declare v bigint;
begin
  -- Checkout off for this tenant (sign-in on, no checkout row).
  begin
    perform public.record_tenant_checkout_consent('a8300000-0000-0000-0000-000000000001', 'a8300000-0000-0000-0000-0000000000b3', 'workbook', 'immediate-access-2026-10', 'a8300000-0000-0000-0000-0000000000d1', null);
    raise exception 'consent on a tenant without Akana checkout';
  exception when sqlstate 'AKT01' then null; end;
  -- Demo, faith and unlisted titles.
  begin perform public.record_tenant_checkout_consent('a8300000-0000-0000-0000-000000000001', 'a8300000-0000-0000-0000-0000000000b1', 'workbook', 'immediate-access-2026-10', 'a8300000-0000-0000-0000-0000000000d2', null);
    raise exception 'consent for a demo title'; exception when sqlstate 'AKT02' then null; end;
  begin perform public.record_tenant_checkout_consent('a8300000-0000-0000-0000-000000000001', 'a8300000-0000-0000-0000-0000000000b1', 'workbook', 'immediate-access-2026-10', 'a8300000-0000-0000-0000-0000000000d3', null);
    raise exception 'consent for a faith title'; exception when sqlstate 'AKT02' then null; end;
  begin perform public.record_tenant_checkout_consent('a8300000-0000-0000-0000-000000000001', 'a8300000-0000-0000-0000-0000000000b1', 'workbook', 'immediate-access-2026-10', 'a8300000-0000-0000-0000-0000000000d4', null);
    raise exception 'consent for an unlisted title'; exception when sqlstate 'AKT02' then null; end;
  -- Two-step sign-in, and a deletion pending.
  begin perform public.record_tenant_checkout_consent('a8300000-0000-0000-0000-000000000002', 'a8300000-0000-0000-0000-0000000000b1', 'workbook', 'immediate-access-2026-10', 'a8300000-0000-0000-0000-0000000000d1', null);
    raise exception 'consent for a two-step account'; exception when sqlstate 'AKT03' then null; end;
  begin perform public.record_tenant_checkout_consent('a8300000-0000-0000-0000-000000000003', 'a8300000-0000-0000-0000-0000000000b1', 'workbook', 'immediate-access-2026-10', 'a8300000-0000-0000-0000-0000000000d1', null);
    raise exception 'consent for a read-only account'; exception when sqlstate 'AKT03' then null; end;
  -- Unknown wording, and a shared plan.
  begin perform public.record_tenant_checkout_consent('a8300000-0000-0000-0000-000000000001', 'a8300000-0000-0000-0000-0000000000b1', 'workbook', 'made-up', 'a8300000-0000-0000-0000-0000000000d1', null);
    raise exception 'consent to an unknown wording'; exception when sqlstate 'AKC02' then null; end;
  begin perform public.record_tenant_checkout_consent('a8300000-0000-0000-0000-000000000001', 'a8300000-0000-0000-0000-0000000000b1', 'membership', 'membership-refund-2026-10', null, 'member_two_month');
    raise exception 'consent for a shared plan'; exception when sqlstate 'AKC03' then null; end;

  -- The good case: the row names the site.
  v := public.record_tenant_checkout_consent('a8300000-0000-0000-0000-000000000001', 'a8300000-0000-0000-0000-0000000000b1', 'workbook', 'immediate-access-2026-10', 'a8300000-0000-0000-0000-0000000000d1', null);
  if (select tenant_id from public.checkout_consents where id = v) <> 'a8300000-0000-0000-0000-0000000000b1' then raise exception 'the consent does not name the site'; end if;
  -- Red team: a consent given on A cannot be linked as B's.
  begin perform public.link_tenant_checkout_consent('a8300000-0000-0000-0000-000000000001', 'a8300000-0000-0000-0000-0000000000b2', v, 'cs_test_83a');
    raise exception 'a consent from site A was linked for site B'; exception when sqlstate 'AKC01' then null; end;
  -- Nor as another reader's.
  begin perform public.link_tenant_checkout_consent('a8300000-0000-0000-0000-000000000002', 'a8300000-0000-0000-0000-0000000000b1', v, 'cs_test_83a');
    raise exception 'another reader linked the consent'; exception when sqlstate 'AKC01' then null; end;
  if not public.link_tenant_checkout_consent('a8300000-0000-0000-0000-000000000001', 'a8300000-0000-0000-0000-0000000000b1', v, 'cs_test_83a') then raise exception 'link failed'; end if;
  begin perform public.link_tenant_checkout_consent('a8300000-0000-0000-0000-000000000001', 'a8300000-0000-0000-0000-0000000000b1', v, 'cs_test_83z');
    raise exception 'a consent was linked twice'; exception when sqlstate 'AKC01' then null; end;

  -- At most ten in an hour.
  for i in 2..10 loop
    perform public.record_tenant_checkout_consent('a8300000-0000-0000-0000-000000000001', 'a8300000-0000-0000-0000-0000000000b1', 'membership', 'membership-refund-2026-10', null, 'member_month');
  end loop;
  begin perform public.record_tenant_checkout_consent('a8300000-0000-0000-0000-000000000001', 'a8300000-0000-0000-0000-0000000000b1', 'membership', 'membership-refund-2026-10', null, 'member_month');
    raise exception 'an eleventh consent in the hour'; exception when sqlstate 'AKC29' then null; end;
end $$;

-- ---------------------------------------------------------------------------
-- 4. The purchase row: checked, channel set by the database, fixed after
-- ---------------------------------------------------------------------------
do $$
declare v_a uuid; v_b uuid;
begin
  -- Sold on A, whose owner publishes the title: the own-link channel, whatever the app sent.
  insert into public.purchases (user_id, tenant_id, sale_tenant_id, workbook_id, kind, price_point_id, stripe_checkout_session_id, currency, amount_minor, status, channel)
  values ('a8300000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000a', 'a8300000-0000-0000-0000-0000000000b1', 'a8300000-0000-0000-0000-0000000000d1',
          'workbook', 'p2', 'cs_test_83a', 'GBP', 899, 'pending', 'marketplace')
  returning id into v_a;
  if (select channel from public.purchases where id = v_a) <> 'author_link' then raise exception 'own site sale is not on the own-link channel'; end if;
  -- Sold on B, run by another publisher: the normal sale channel, whatever the app sent.
  insert into public.purchases (user_id, tenant_id, sale_tenant_id, workbook_id, kind, price_point_id, stripe_checkout_session_id, currency, amount_minor, status, channel)
  values ('a8300000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-00000000000a', 'a8300000-0000-0000-0000-0000000000b2', 'a8300000-0000-0000-0000-0000000000d1',
          'workbook', 'p2', 'cs_test_83b', 'GBP', 899, 'pending', 'author_link')
  returning id into v_b;
  if (select channel from public.purchases where id = v_b) <> 'marketplace' then raise exception 'another site''s sale took the own-link channel'; end if;

  -- Refused: checkout off (C), a title the site does not list, a demo title,
  -- an entitlement tenant that is not the workbook's, a membership not on the marketplace.
  begin insert into public.purchases (user_id, tenant_id, sale_tenant_id, workbook_id, kind, stripe_checkout_session_id, currency, status)
    values ('a8300000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000a', 'a8300000-0000-0000-0000-0000000000b3', 'a8300000-0000-0000-0000-0000000000d1', 'workbook', 'cs_test_83c', 'GBP', 'pending');
    raise exception 'a sale on a site without Akana checkout'; exception when sqlstate 'AKT01' then null; end;
  begin insert into public.purchases (user_id, tenant_id, sale_tenant_id, workbook_id, kind, stripe_checkout_session_id, currency, status)
    values ('a8300000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000a', 'a8300000-0000-0000-0000-0000000000b2', 'a8300000-0000-0000-0000-0000000000d4', 'workbook', 'cs_test_83d', 'GBP', 'pending');
    raise exception 'a sale of a title the site does not list'; exception when sqlstate 'AKT02' then null; end;
  begin insert into public.purchases (user_id, tenant_id, sale_tenant_id, workbook_id, kind, stripe_checkout_session_id, currency, status)
    values ('a8300000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000a', 'a8300000-0000-0000-0000-0000000000b1', 'a8300000-0000-0000-0000-0000000000d2', 'workbook', 'cs_test_83e', 'GBP', 'pending');
    raise exception 'a sale of a demo title'; exception when sqlstate 'AKT02' or check_violation then null; end;
  begin insert into public.purchases (user_id, tenant_id, sale_tenant_id, workbook_id, kind, stripe_checkout_session_id, currency, status)
    values ('a8300000-0000-0000-0000-000000000001', 'a8300000-0000-0000-0000-0000000000b1', 'a8300000-0000-0000-0000-0000000000b1', 'a8300000-0000-0000-0000-0000000000d1', 'workbook', 'cs_test_83f', 'GBP', 'pending');
    raise exception 'a sale granted on the site''s tenant'; exception when sqlstate 'AKT02' then null; end;
  begin insert into public.purchases (user_id, tenant_id, sale_tenant_id, workbook_id, kind, price_point_id, stripe_checkout_session_id, currency, status)
    values ('a8300000-0000-0000-0000-000000000001', 'a8300000-0000-0000-0000-0000000000b1', 'a8300000-0000-0000-0000-0000000000b1', null, 'membership', 'member_month', 'cs_test_83g', 'GBP', 'pending');
    raise exception 'a membership on the site''s tenant'; exception when sqlstate 'AKT02' then null; end;

  -- The site and the channel never change afterwards; the status still does.
  begin update public.purchases set sale_tenant_id = 'a8300000-0000-0000-0000-0000000000b2' where id = v_a;
    raise exception 'the site of a sale was changed'; exception when insufficient_privilege then null; end;
  begin update public.purchases set sale_tenant_id = null where id = v_a;
    raise exception 'the site of a sale was cleared'; exception when insufficient_privilege then null; end;
  begin update public.purchases set channel = 'marketplace' where id = v_a;
    raise exception 'the channel of a tenant sale was changed'; exception when insufficient_privilege then null; end;
end $$;

-- ---------------------------------------------------------------------------
-- 5. Fulfilment: an account entitlement, the receipt and the royalty line
-- ---------------------------------------------------------------------------
do $$
declare v_a uuid; v_b uuid; cfg public.royalty_config; s record; v text;
begin
  select id into v_a from public.purchases where stripe_checkout_session_id = 'cs_test_83a';
  select id into v_b from public.purchases where stripe_checkout_session_id = 'cs_test_83b';
  -- Not yet paid: nothing opens.
  select * into s from public.tenant_checkout_reader_state('a8300000-0000-0000-0000-000000000001', 'a8300000-0000-0000-0000-0000000000b1', 'a8300000-0000-0000-0000-0000000000d1');
  if not s.listed or s.opens or s.owns then raise exception 'reader state before payment is wrong: %', s; end if;

  perform public.grant_purchase_entitlement(v_a, 'pi_test_83a', null, 899, 149, 'GBP');
  perform public.grant_purchase_entitlement(v_b, 'pi_test_83b', null, 899, 149, 'GBP');
  -- The entitlement is the account's, on the workbook's own tenant: it opens on the Akana site too.
  if not app.has_entitlement('a8300000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000a', 'a8300000-0000-0000-0000-0000000000d1') then
    raise exception 'a tenant sale did not open the title on the Akana site';
  end if;
  -- And on every site that lists it.
  select * into s from public.tenant_checkout_reader_state('a8300000-0000-0000-0000-000000000001', 'a8300000-0000-0000-0000-0000000000b2', 'a8300000-0000-0000-0000-0000000000d1');
  if not (s.listed and s.opens and s.owns) then raise exception 'reader state on another listing site is wrong: %', s; end if;
  -- Not on a site that does not list it.
  select * into s from public.tenant_checkout_reader_state('a8300000-0000-0000-0000-000000000001', 'a8300000-0000-0000-0000-0000000000b2', 'a8300000-0000-0000-0000-0000000000d4');
  if s.listed or s.opens then raise exception 'an unlisted title opens: %', s; end if;

  v := public.record_sale_receipt(v_a, false, null, 50);
  if v <> 'recorded' then raise exception 'receipt A: %', v; end if;
  v := public.record_sale_receipt(v_b, false, null, 50);
  if v <> 'recorded' then raise exception 'receipt B: %', v; end if;
  cfg := app.royalty_config();
  if (select sale_tenant_id from public.royalty_receipts where purchase_id = v_a) <> 'a8300000-0000-0000-0000-0000000000b1' then raise exception 'receipt A does not name the site'; end if;
  if (select l.sale_tenant_id from public.royalty_lines l join public.royalty_receipts r on r.id = l.receipt_id where r.purchase_id = v_a) <> 'a8300000-0000-0000-0000-0000000000b1' then
    raise exception 'royalty line A does not name the site';
  end if;
  if (select l.rate from public.royalty_lines l join public.royalty_receipts r on r.id = l.receipt_id where r.purchase_id = v_a) <> cfg.sale_rate_author_link then
    raise exception 'own site sale is not at the own-link rate';
  end if;
  if (select l.rate from public.royalty_lines l join public.royalty_receipts r on r.id = l.receipt_id where r.purchase_id = v_b) <> cfg.sale_rate_author then
    raise exception 'another site''s sale is not at the normal sale rate';
  end if;
  if (select l.sale_tenant_id from public.royalty_lines l join public.royalty_receipts r on r.id = l.receipt_id where r.purchase_id = v_b) <> 'a8300000-0000-0000-0000-0000000000b2' then
    raise exception 'royalty line B does not name the site';
  end if;
end $$;

-- A sale on the Akana site is unchanged: no site, its own channel.
do $$
declare v uuid;
begin
  insert into public.purchases (user_id, tenant_id, workbook_id, kind, price_point_id, stripe_checkout_session_id, currency, amount_minor, status, channel)
  values ('a8300000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-00000000000a', 'a8300000-0000-0000-0000-0000000000d4', 'workbook', 'p2', 'cs_test_83m', 'GBP', 899, 'pending', 'author_link')
  returning id into v;
  if (select channel from public.purchases where id = v) <> 'author_link' or (select sale_tenant_id from public.purchases where id = v) is not null then
    raise exception 'a sale on the Akana site was changed';
  end if;
  perform public.grant_purchase_entitlement(v, 'pi_test_83m', null, 899, 149, 'GBP');
  perform public.record_sale_receipt(v, false, null, 50);
  if (select sale_tenant_id from public.royalty_receipts where purchase_id = v) is not null then raise exception 'an Akana site receipt names a site'; end if;
end $$;
select set_config('request.jwt.claims', '', true);

-- ---------------------------------------------------------------------------
-- 6. Switching sign-in off for a tenant closes its checkout too
-- ---------------------------------------------------------------------------
select test_as('a8300000-0000-0000-0000-000000000009', array['owner']);
select public.set_tenant_sign_in('a8300000-0000-0000-0000-0000000000b2', false, 'test');
reset role;
select set_config('request.jwt.claims', '', true);
do $$ begin
  if public.tenant_checkout_enabled('a8300000-0000-0000-0000-0000000000b2') then raise exception 'checkout stayed on with sign-in off'; end if;
end $$;

rollback;
