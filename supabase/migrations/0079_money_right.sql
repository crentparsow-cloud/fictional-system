-- 0079 Money right (fix plan 2, batch 2). Second review findings MO-01,
-- MO-02, MO-03, MO-09 and MO-10. Safe to run twice. Works after 0073 in
-- either order (it touches nothing 0073 adds).
--
-- 1. MO-01. public.royalty_rates(): the author rates in force, for the
--    Publish page and anyone signed out. Rates only: no money, no
--    organisation, nothing else from royalty_config.
-- 2. MO-02. An annual membership payment goes into the pool across its 12
--    service months, not all in the month it arrived. The term is frozen per
--    receipt in public.membership_receipt_terms when the receipt is written.
--    Periods already closed are never reopened: an annual receipt whose own
--    month is closed was paid out in full that month, so it is not given a
--    term and is not spread again. The rule applies from the next open
--    period (see the backfill in section 2).
-- 3. MO-03. One title, two paid purchases. A refund, a dispute or staff
--    revoking one purchase moves access to the other paid purchase instead
--    of closing it. app.release_purchase_entitlements is the one rule; the
--    refund ledger, the revoke function and the dispute open all use it.
--    public.purchase_mark_duplicate marks the later of two paid purchases as
--    the duplicate, so the webhook refunds it (like M9 for memberships).
-- 4. MO-09. The author's referred-member share follows the ledger: a
--    dispute takes it back like a refund, a dispute won gives it back.
-- 5. MO-10. Disputes on gifts and bundles are recorded in payment_disputes.
\set ON_ERROR_STOP on

-- ---------------------------------------------------------------------------
-- 1. MO-01. The author rates in force, readable by anyone.
-- ---------------------------------------------------------------------------
create or replace function public.royalty_rates()
returns table (sale_rate_author numeric, sale_rate_author_link numeric, pool_share_author numeric, is_placeholder boolean)
language sql stable security definer set search_path = '' as $$
  select c.sale_rate_author, c.sale_rate_author_link, c.pool_share_author, c.is_placeholder
  from app.royalty_config() c
$$;
revoke execute on function public.royalty_rates() from public;
grant execute on function public.royalty_rates() to anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 2. MO-02. Annual membership receipts spread over their service months.
-- ---------------------------------------------------------------------------
create table if not exists public.membership_receipt_terms (
  receipt_id     uuid primary key references public.royalty_receipts(id),
  service_months smallint not null check (service_months between 2 and 24),
  created_at     timestamptz not null default now()
);
alter table public.membership_receipt_terms enable row level security;
revoke all on public.membership_receipt_terms from public, anon, authenticated;
grant select, insert on public.membership_receipt_terms to service_role;
drop policy if exists membership_receipt_terms_read on public.membership_receipt_terms;
create policy membership_receipt_terms_read on public.membership_receipt_terms for select to authenticated
  using ((select app.is_money_staff()));
grant select on public.membership_receipt_terms to authenticated;

-- 'YYYY-MM' moved by p_months.
create or replace function app.period_shift(p_period text, p_months int) returns text
language sql immutable set search_path = '' as $$
  select to_char(to_date(p_period || '-01', 'YYYY-MM-DD') + make_interval(months => p_months), 'YYYY-MM')
$$;

-- Months from p_from to p_to ('YYYY-MM').
create or replace function app.period_diff(p_from text, p_to text) returns int
language sql immutable set search_path = '' as $$
  select (left(p_to, 4)::int * 12 + right(p_to, 2)::int) - (left(p_from, 4)::int * 12 + right(p_from, 2)::int)
$$;

-- The part of one receipt's net that counts in the pool for p_target.
--   p_net     the receipt's net (negative for a refund)
--   p_months  the original payment's service months (1 for a monthly one)
--   p_first   the original payment's pool month
--   p_own     this receipt's own pool month
-- A one-month payment, and anything after the service months end, counts in
-- its own month. Otherwise the amount is spread over the service months from
-- its own month on, whole pence each, the remainder in the last month.
create or replace function app.membership_pool_slice(p_net bigint, p_months int, p_first text, p_own text, p_target text) returns bigint
language plpgsql immutable set search_path = '' as $$
declare
  v_start int;
  v_k     int;
  v_count int;
  v_each  bigint;
begin
  if p_net is null then return 0; end if;
  v_start := greatest(0, app.period_diff(p_first, p_own));
  if coalesce(p_months, 1) <= 1 or v_start >= p_months then
    return case when p_own = p_target then p_net else 0 end;
  end if;
  v_k := app.period_diff(p_first, p_target);
  if v_k < v_start or v_k >= p_months then return 0; end if;
  v_count := p_months - v_start;
  v_each := trunc(p_net::numeric / v_count)::bigint;
  if v_k = p_months - 1 then return p_net - v_each * (v_count - 1); end if;
  return v_each;
end $$;

-- The term of a membership payment, from the plan it paid for. Yearly plans
-- (one person or two) run 12 months. Others are not recorded (one month).
create or replace function app.membership_receipt_term() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_plan text;
begin
  if new.kind <> 'membership' or new.source <> 'membership' or new.subscription_invoice_id is null then return null; end if;
  select s.plan into v_plan
    from public.subscription_invoices i
    join public.subscriptions s on s.stripe_subscription_id = i.stripe_subscription_id
   where i.id = new.subscription_invoice_id;
  if v_plan in ('member_year', 'member_two_year') then
    insert into public.membership_receipt_terms (receipt_id, service_months) values (new.id, 12)
    on conflict (receipt_id) do nothing;
  end if;
  return null;
end $$;
revoke execute on function app.membership_receipt_term() from public, anon, authenticated;
drop trigger if exists royalty_receipts_membership_term on public.royalty_receipts;
create trigger royalty_receipts_membership_term after insert on public.royalty_receipts
  for each row execute function app.membership_receipt_term();

-- Backfill. An annual payment already in the ledger is spread only when its
-- own pool month is still open. One whose month has closed was allocated in
-- full that month; spreading it now would pay its later months twice, so it
-- stays as it was. The months after it are not reopened or changed.
create or replace function app.membership_terms_backfill() returns int
language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  insert into public.membership_receipt_terms (receipt_id, service_months)
  select x.id, 12
    from public.royalty_receipts x
    join public.subscription_invoices i on i.id = x.subscription_invoice_id
    join public.subscriptions s on s.stripe_subscription_id = i.stripe_subscription_id
   where x.kind = 'membership' and x.source = 'membership'
     and s.plan in ('member_year', 'member_two_year')
     and not exists (select 1 from public.pool_periods p
                      where p.tenant_id = x.tenant_id and p.period = x.period and p.currency = x.currency and p.livemode = x.livemode)
  on conflict (receipt_id) do nothing;
  get diagnostics n = row_count;
  return n;
end $$;
revoke execute on function app.membership_terms_backfill() from public, anon, authenticated;
do $$ begin perform app.membership_terms_backfill(); end $$;


-- ---------------------------------------------------------------------------
-- 3. MO-03. Two paid purchases of one title.
-- ---------------------------------------------------------------------------
-- The duplicate of a pair, set by public.purchase_mark_duplicate. The webhook
-- refunds a purchase marked here in full.
alter table public.purchases add column if not exists duplicate_of uuid references public.purchases(id);
create index if not exists purchases_duplicate_of_idx on public.purchases(duplicate_of) where duplicate_of is not null;
create index if not exists purchases_buyer_title_idx on public.purchases(user_id, tenant_id, workbook_id) where kind = 'workbook';

-- Another purchase that still pays for this purchase's title: paid, not
-- refunded, not marked a duplicate, and not under an open dispute.
create or replace function app.purchase_cover(p_purchase uuid) returns uuid
language sql stable security definer set search_path = '' as $$
  select q.id
    from public.purchases p
    join public.purchases q
      on q.user_id = p.user_id and q.tenant_id = p.tenant_id and q.workbook_id = p.workbook_id
     and q.kind = 'workbook' and q.id <> p.id
   where p.id = p_purchase and p.kind = 'workbook'
     and q.status = 'paid' and q.duplicate_of is null
     and not exists (select 1 from public.payment_disputes d where d.purchase_id = q.id and d.status in ('open', 'lost'))
   order by q.paid_at nulls last, q.created_at, q.id
   limit 1
$$;
revoke execute on function app.purchase_cover(uuid) from public, anon, authenticated;

-- The one rule for a purchase that stops paying (refunded, disputed or
-- revoked by staff): each entitlement it gave moves to another purchase of
-- the title that still pays, else it is revoked. Returns the ids revoked.
create or replace function app.release_purchase_entitlements(p_purchase uuid) returns uuid[]
language plpgsql security definer set search_path = '' as $$
declare
  v_cover uuid := app.purchase_cover(p_purchase);
  v_ids   uuid[] := '{}';
begin
  if v_cover is not null then
    update public.entitlements set purchase_id = v_cover
     where purchase_id = p_purchase and status <> 'revoked';
    return v_ids;
  end if;
  with x as (
    update public.entitlements set status = 'revoked'
     where purchase_id = p_purchase and status <> 'revoked' returning id
  ) select coalesce(array_agg(id), '{}') into v_ids from x;
  return v_ids;
end $$;
revoke execute on function app.release_purchase_entitlements(uuid) from public, anon, authenticated;

-- 0004's revoke, with the release rule. Same callers and checks.
create or replace function app.revoke_purchase_entitlement(p_purchase uuid, p_reason text default 'refund') returns int
language plpgsql security definer set search_path = '' as $$
declare
  p public.purchases%rowtype;
  n int := 0;
begin
  if not (app.is_service_role() or app.is_platform(array['owner','editor'])) then
    raise exception 'only the service role or platform owners and editors revoke entitlements' using errcode = 'insufficient_privilege';
  end if;

  select * into p from public.purchases where id = p_purchase for update;
  if not found then
    raise exception 'purchase % not found', p_purchase using errcode = 'no_data_found';
  end if;

  n := cardinality(app.release_purchase_entitlements(p_purchase));

  if p.status <> 'refunded' or n > 0 then
    update public.purchases set status = 'refunded', refunded_at = coalesce(refunded_at, now()) where id = p_purchase;
    perform app.audit('commerce.revoke_entitlement', 'purchase:' || p_purchase::text, p_reason, p.tenant_id, null,
      jsonb_build_object('status', p.status),
      jsonb_build_object('status', 'refunded', 'entitlements_revoked', n));
  end if;
  return n;
end $$;

-- Mark a paid purchase as the duplicate of an earlier paid purchase of the
-- same title, and point access at the one kept. Returns the kept purchase,
-- or null when this purchase is the only one that pays (or is not paid).
-- One at a time per reader and title, so of two purchases completing
-- together exactly one is marked: the second to ask.
create or replace function app.purchase_mark_duplicate(p_purchase uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  p       public.purchases%rowtype;
  v_keep  uuid;
begin
  if not app.is_service_role() then
    raise exception 'only the service role marks duplicates' using errcode = 'insufficient_privilege';
  end if;
  select * into p from public.purchases where id = p_purchase;
  if not found or p.kind <> 'workbook' then return null; end if;
  perform pg_advisory_xact_lock(hashtextextended('akana_purchase_title:' || p.user_id::text || ':' || p.tenant_id::text || ':' || p.workbook_id::text, 0));
  select * into p from public.purchases where id = p_purchase for update;
  if p.duplicate_of is not null then return p.duplicate_of; end if;
  if p.status <> 'paid' then return null; end if;
  v_keep := app.purchase_cover(p_purchase);
  if v_keep is null then return null; end if;
  update public.purchases set duplicate_of = v_keep where id = p_purchase;
  update public.entitlements set purchase_id = v_keep
   where purchase_id = p_purchase and status <> 'revoked';
  perform app.audit('commerce.duplicate_purchase', 'purchase:' || p_purchase::text, 'second paid purchase of one title', p.tenant_id, null,
    null, jsonb_build_object('kept', v_keep));
  return v_keep;
end $$;
create or replace function public.purchase_mark_duplicate(p_purchase uuid) returns uuid
language sql volatile security invoker set search_path = '' as $$ select app.purchase_mark_duplicate(p_purchase) $$;
revoke execute on function app.purchase_mark_duplicate(uuid), public.purchase_mark_duplicate(uuid) from public, anon, authenticated;
grant execute on function app.purchase_mark_duplicate(uuid), public.purchase_mark_duplicate(uuid) to service_role;

-- 0021's record_refund. Only the full-refund block changes: it uses the
-- release rule instead of revoking every entitlement the purchase gave.
create or replace function app.record_refund(
  p_kind text, p_ref text, p_payment_intent text, p_amount_minor int, p_currency text,
  p_livemode boolean, p_occurred_at timestamptz default null, p_reason text default null
) returns text
language plpgsql security definer set search_path = '' as $$
declare
  r        public.royalty_receipts%rowtype;
  l        public.royalty_lines%rowtype;
  v_sign   int := case when p_kind = 'dispute_reversal' then 1 else -1 end;
  v_taken  bigint;
  v_after  bigint;
  v_amount bigint := p_amount_minor;
  v_tax    bigint;
  v_rid    uuid;
  v_at     timestamptz := coalesce(p_occurred_at, now());
  v_left   bigint;
  v_share  bigint;
  v_author bigint;
  v_base   bigint;
  v_full   boolean;
  n        int;
begin
  if not (app.is_service_role() or app.is_money_staff()) then
    raise exception 'only the service role or owner and finance staff record refunds' using errcode = 'insufficient_privilege';
  end if;
  if p_kind is null or p_kind not in ('refund','dispute','dispute_reversal') then
    raise exception 'refund kind must be refund, dispute or dispute_reversal' using errcode = 'check_violation';
  end if;
  if p_amount_minor is null or p_amount_minor <= 0 then
    raise exception 'refund amount must be positive' using errcode = 'check_violation';
  end if;
  if p_ref is null or char_length(p_ref) < 3 then
    raise exception 'refund reference is required' using errcode = 'check_violation';
  end if;
  if exists (select 1 from public.royalty_receipts x where x.kind = p_kind and x.stripe_ref = p_ref) then return 'unchanged'; end if;

  select * into r from public.royalty_receipts x
   where x.payment_intent_id = p_payment_intent and x.kind in ('sale','membership')
   order by x.created_at limit 1
   for update;
  if not found then return 'no_receipt'; end if;
  if upper(coalesce(p_currency, r.currency)) <> r.currency then
    raise exception 'refund currency % does not match the payment currency %', p_currency, r.currency using errcode = 'check_violation';
  end if;

  -- What has already gone back: refunds and disputes, less disputes won.
  select coalesce(-sum(x.gross_minor), 0) into v_taken from public.royalty_receipts x
   where x.original_receipt_id = r.id and x.kind in ('refund','dispute','dispute_reversal');
  if v_sign < 0 then
    v_amount := least(v_amount, r.gross_minor - v_taken);
    if v_amount <= 0 then return 'nothing_left'; end if;
  else
    v_amount := least(v_amount, v_taken);
    if v_amount <= 0 then return 'nothing_left'; end if;
  end if;
  v_after := v_taken - v_sign * v_amount;
  v_full := v_sign < 0 and v_after >= r.gross_minor;
  v_tax := case when r.gross_minor > 0 then round(r.tax_minor::numeric * v_amount / r.gross_minor) else 0 end;

  insert into public.royalty_receipts (kind, source, tenant_id, user_id, purchase_id, subscription_invoice_id, workbook_id,
    original_receipt_id, stripe_ref, payment_intent_id, currency, gross_minor, tax_minor, fee_minor, livemode, period, occurred_at, reason)
  values (p_kind, r.source, r.tenant_id, r.user_id, r.purchase_id, r.subscription_invoice_id, r.workbook_id,
    r.id, p_ref, r.payment_intent_id, r.currency, v_sign * v_amount, v_sign * v_tax, 0, coalesce(p_livemode, r.livemode),
    app.money_month(v_at), v_at, left(p_reason, 200))
  returning id into v_rid;

  if r.source = 'purchase' then
    select * into l from public.royalty_lines x where x.receipt_id = r.id and x.kind = 'sale';
    if found then
      -- the author's whole share of this sale after fee corrections, and
      -- what they still hold of it after refunds and disputes
      select l.author_minor + coalesce(sum(x.author_minor) filter (where x.kind = 'fee_correction'), 0),
             l.author_minor + coalesce(sum(x.author_minor), 0)
        into v_share, v_left
        from public.royalty_lines x
       where x.reverses_line_id = l.id and x.kind in ('refund','dispute','dispute_reversal','fee_correction');
      if v_sign < 0 then
        v_author := case when v_full then v_left else least(v_left, floor(v_share::numeric * v_amount / r.gross_minor)) end;
        v_author := -greatest(v_author, 0);
      else
        v_author := least(v_share - v_left, floor(v_share::numeric * v_amount / r.gross_minor));
        v_author := greatest(v_author, 0);
      end if;
      v_base := v_sign * floor(l.net_base_minor::numeric * v_amount / r.gross_minor);
      insert into public.royalty_lines (org_id, workbook_id, tenant_id, kind, period, currency, livemode, units, gross_minor, tax_minor,
        fee_minor, net_base_minor, rate, author_minor, akana_minor, is_placeholder_rate, receipt_id, reverses_line_id, idem_key,
        note, created_by, occurred_at)
      values (l.org_id, l.workbook_id, l.tenant_id, p_kind, app.money_month(v_at), l.currency, l.livemode,
        case when v_full then -1 when p_kind = 'dispute_reversal' and v_after = 0 and v_taken >= r.gross_minor then 1 else 0 end,
        v_sign * v_amount, v_sign * v_tax, 0, v_base, l.rate, v_author, v_base - v_author, l.is_placeholder_rate, v_rid, l.id,
        p_kind || ':' || p_ref, left(p_reason, 300), app.uid(), v_at);
    end if;

    if v_full and p_kind = 'refund' and r.purchase_id is not null then
      -- 0079 (MO-03): access moves to another paid purchase of the same title when there is one.
      n := cardinality(app.release_purchase_entitlements(r.purchase_id));
      update public.purchases set status = 'refunded', refunded_at = coalesce(refunded_at, now())
       where id = r.purchase_id and status <> 'refunded';
      if n > 0 or found then
        perform app.audit('commerce.revoke_entitlement', 'purchase:' || r.purchase_id::text, 'refund', r.tenant_id, null,
          null, jsonb_build_object('status', 'refunded', 'entitlements_revoked', n));
      end if;
    end if;
  end if;

  perform app.audit('money.' || p_kind || '_recorded', 'receipt:' || r.id::text, left(p_reason, 200), r.tenant_id, l.org_id, null,
    jsonb_build_object('stripe_ref', p_ref, 'amount_minor', v_amount, 'currency', r.currency, 'full', v_full));
  return 'recorded';
end $$;

-- 0075's dispute_open. Only the workbook block changes: it suspends what no other
-- paid purchase of the title covers.
create or replace function app.dispute_open(p_dispute text, p_payment_intent text, p_invoice text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  d      public.payment_disputes%rowtype;
  p      public.purchases%rowtype;
  s      public.subscriptions%rowtype;
  v_sub  text;
  v_ids  uuid[] := '{}';
begin
  if not app.is_service_role() then
    raise exception 'only the service role records disputes' using errcode = 'insufficient_privilege';
  end if;
  if p_dispute is null or p_payment_intent is null then
    raise exception 'dispute and payment intent are required' using errcode = 'null_value_not_allowed';
  end if;
  -- One at a time per dispute, so two deliveries cannot both suspend.
  perform pg_advisory_xact_lock(hashtextextended('akana_dispute:' || p_dispute, 0));
  select * into d from public.payment_disputes where stripe_dispute_id = p_dispute for update;
  if found and d.kind <> 'unmatched' then
    return jsonb_build_object('kind', d.kind, 'status', d.status, 'changed', false,
      'subscription', (select x.stripe_subscription_id from public.subscriptions x where x.id = d.subscription_id));
  end if;

  select * into p from public.purchases
   where stripe_payment_intent_id = p_payment_intent and kind = 'workbook'
   order by created_at limit 1 for update;
  if found then
    if p.status = 'paid' then
      -- 0079 (MO-03): only what no other paid purchase of the title covers is suspended.
      v_ids := app.release_purchase_entitlements(p.id);
    end if;
    insert into public.payment_disputes (stripe_dispute_id, payment_intent_id, kind, purchase_id, user_id, tenant_id, suspended_entitlements)
    values (p_dispute, p_payment_intent, 'workbook', p.id, p.user_id, p.tenant_id, v_ids)
    on conflict (stripe_dispute_id) do update
      set kind = 'workbook', purchase_id = excluded.purchase_id, user_id = excluded.user_id,
          tenant_id = excluded.tenant_id, suspended_entitlements = excluded.suspended_entitlements;
    perform app.audit('commerce.dispute_suspended', 'purchase:' || p.id::text, 'dispute opened', p.tenant_id, null, null,
      jsonb_build_object('dispute', p_dispute, 'entitlements_suspended', cardinality(v_ids)));
    return jsonb_build_object('kind', 'workbook', 'status', 'open', 'changed', true, 'subscription', null);
  end if;

  select si.stripe_subscription_id into v_sub
    from public.royalty_receipts rc
    join public.subscription_invoices si on si.id = rc.subscription_invoice_id
   where rc.kind = 'membership' and rc.payment_intent_id = p_payment_intent
   limit 1;
  if v_sub is null and p_invoice is not null then
    select si.stripe_subscription_id into v_sub from public.subscription_invoices si where si.stripe_invoice_id = p_invoice;
  end if;
  if v_sub is not null then
    select * into s from public.subscriptions where stripe_subscription_id = v_sub for update;
  end if;
  if v_sub is not null and s.id is not null then
    -- The seat trigger on subscriptions re-syncs anyone holding a seat.
    update public.subscriptions set dispute_suspended_at = coalesce(dispute_suspended_at, now()) where id = s.id;
    perform app.membership_entitlement_apply(s.user_id, s.tenant_id);
    insert into public.payment_disputes (stripe_dispute_id, payment_intent_id, kind, subscription_id, user_id, tenant_id)
    values (p_dispute, p_payment_intent, 'membership', s.id, s.user_id, s.tenant_id)
    on conflict (stripe_dispute_id) do update
      set kind = 'membership', subscription_id = excluded.subscription_id, user_id = excluded.user_id, tenant_id = excluded.tenant_id;
    perform app.audit('commerce.dispute_suspended', 'subscription:' || s.stripe_subscription_id, 'dispute opened', s.tenant_id, null, null,
      jsonb_build_object('dispute', p_dispute));
    return jsonb_build_object('kind', 'membership', 'status', 'open', 'changed', true, 'subscription', s.stripe_subscription_id);
  end if;

  insert into public.payment_disputes (stripe_dispute_id, payment_intent_id, kind)
  values (p_dispute, p_payment_intent, 'unmatched')
  on conflict (stripe_dispute_id) do nothing;
  return jsonb_build_object('kind', 'unmatched', 'status', 'open', 'changed', false, 'subscription', null);
end $$;

-- 0041's close_pool_period. Only the reader membership net changes (MO-02).
create or replace function app.close_pool_period(p_tenant uuid, p_period text, p_currency text, p_livemode boolean)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  cfg      public.royalty_config := app.royalty_config();
  v_id     uuid;
  v_cur    text := upper(p_currency);
  v_from   timestamptz;
  v_to     timestamptz;
  v_net    bigint;
  v_pool   bigint;
  v_alloc  bigint;
  v_subs   int;
  v_active int;
begin
  if not (app.is_service_role() or app.is_money_staff()) then
    raise exception 'only the service role or owner and finance staff close the pool' using errcode = 'insufficient_privilege';
  end if;
  if p_period !~ '^[0-9]{4}-(0[1-9]|1[0-2])$' then
    raise exception 'period must be YYYY-MM' using errcode = 'check_violation';
  end if;
  select id into v_id from public.pool_periods
   where tenant_id = p_tenant and period = p_period and currency = v_cur and livemode = p_livemode;
  if v_id is not null then return v_id; end if;
  v_from := app.month_start(p_period);
  v_to := app.month_start(app.month_after(p_period));
  if now() < v_to + make_interval(days => cfg.refund_window_days) then
    raise exception 'the pool for % closes after the refund window', p_period using errcode = 'object_not_in_prerequisite_state';
  end if;

  -- 0030: one row per share. licence_id is null for a reader's membership.
  create temp table if not exists pg_temp.pool_net30 (user_id uuid, licence_id uuid, source text, net bigint) on commit drop;
  create temp table if not exists pg_temp.pool_steps30 (user_id uuid, licence_id uuid, workbook_id uuid, steps int) on commit drop;
  create temp table if not exists pg_temp.pool_lic30 (licence_id uuid, kind text, seats int, net bigint, holders int) on commit drop;
  truncate pg_temp.pool_net30, pg_temp.pool_steps30, pg_temp.pool_lic30;

  -- Each subscriber's own net receipts in this pool month (refunds and fee
  -- corrections in the month included). Deleted readers drop out: their
  -- money stays unallocated.
  insert into pg_temp.pool_net30 (user_id, licence_id, source, net)
  -- 0079 (MO-02): an annual payment counts in each of its 12 service months,
  -- one twelfth each in whole pence, the remainder in the last month. A
  -- refund, dispute or fee correction on it is spread over the service months
  -- left from its own month. Everything else counts in its own month as before.
  select x.user_id, null, 'reader_membership',
         sum(app.membership_pool_slice(
               x.gross_minor - x.tax_minor - case when cfg.fee_treatment = 'deduct' then coalesce(x.fee_minor, 0) else 0 end,
               coalesce(t.service_months, 1), coalesce(o.period, x.period), x.period, p_period))
    from public.royalty_receipts x
    left join public.royalty_receipts o on o.id = x.original_receipt_id
    left join public.membership_receipt_terms t on t.receipt_id = coalesce(x.original_receipt_id, x.id)
   where x.source = 'membership' and x.tenant_id = p_tenant and x.currency = v_cur and x.livemode = p_livemode
     and x.period between app.period_shift(p_period, -11) and p_period
   group by x.user_id;
  select coalesce(sum(greatest(net, 0)), 0) into v_net from pg_temp.pool_net30;

  -- 0030: each licence's net receipts in the month, and its seat holders.
  insert into pg_temp.pool_lic30 (licence_id, kind, seats, net, holders)
  select l.id, l.kind, l.seats_purchased,
         sum(x.gross_minor - x.tax_minor - case when cfg.fee_treatment = 'deduct' then coalesce(x.fee_minor, 0) else 0 end),
         (select count(distinct s.user_id)::int from public.org_seats s
           where s.licence_id = l.id and s.claimed_at < v_to and (s.released_at is null or s.released_at >= v_from))
    from public.royalty_receipts x
    join public.org_licences l on l.id = x.org_licence_id
   where x.source = 'org_licence' and x.tenant_id = p_tenant and x.period = p_period and x.currency = v_cur and x.livemode = p_livemode
     and l.kind <> 'pilot'
   group by l.id, l.kind, l.seats_purchased;
  select v_net + coalesce(sum(greatest(net, 0)), 0) into v_net from pg_temp.pool_lic30;

  insert into pg_temp.pool_net30 (user_id, licence_id, source, net)
  select h.user_id, c.licence_id, app.org_income_source(c.kind),
         floor(greatest(c.net, 0)::numeric / case when c.kind = 'church' then c.holders else greatest(c.seats, c.holders) end)
    from pg_temp.pool_lic30 c
    join (select distinct s.licence_id, s.user_id from public.org_seats s
           where s.claimed_at < v_to and (s.released_at is null or s.released_at >= v_from)) h on h.licence_id = c.licence_id
   where c.holders > 0 and c.net > 0;

  v_pool := floor(v_net * cfg.pool_share_author);

  -- Completed steps per subscriber per membership workbook, capped.
  -- 0041: on a two-person membership the invited member's steps count toward
  -- the buyer's share, while their seat was open. The buyer is the one
  -- subscriber (one receipt, so the money counts once); the pair share one
  -- cap per title. A step both people did counts once for each person.
  insert into pg_temp.pool_steps30 (user_id, licence_id, workbook_id, steps)
  select p.payer, null, p.workbook_id, least(count(distinct p.step_key), cfg.pool_step_cap)::int
    from (
      select coalesce(m.owner_user_id, e.user_id) as payer, e.workbook_id, e.user_id::text || ':' || pe.ref as step_key
        from public.progress_events pe
        join public.enrolments e on e.id = pe.enrolment_id
        join public.workbooks w on w.id = e.workbook_id
        left join public.membership_seats m
               on m.member_user_id = e.user_id and m.tenant_id = e.tenant_id
              and m.accepted_at <= pe.at and (m.ended_at is null or pe.at < m.ended_at)
       where pe.kind = 'step_done' and pe.ref is not null and pe.at >= v_from and pe.at < v_to
         and e.tenant_id = p_tenant and w.in_membership and not w.is_demo) p
   where p.payer in (select n.user_id from pg_temp.pool_net30 n where n.licence_id is null and n.user_id is not null and n.net > 0)
   group by p.payer, p.workbook_id;

  -- 0030: a seat holder's steps on titles in the licence's scope, while their
  -- seat was open and inside the licence's dates, capped the same way.
  insert into pg_temp.pool_steps30 (user_id, licence_id, workbook_id, steps)
  select e.user_id, n.licence_id, e.workbook_id, least(count(distinct pe.ref), cfg.pool_step_cap)::int
    from pg_temp.pool_net30 n
    join public.org_licences l on l.id = n.licence_id
    join public.enrolments e on e.user_id = n.user_id and e.tenant_id = p_tenant
    join public.workbooks w on w.id = e.workbook_id
    join public.progress_events pe on pe.enrolment_id = e.id
   where n.licence_id is not null and n.net > 0
     and pe.kind = 'step_done' and pe.ref is not null and pe.at >= v_from and pe.at < v_to
     and pe.at >= l.starts_at and pe.at < coalesce(l.ended_at, l.ends_at)
     and not w.is_demo and app.org_licence_scope_has(l.id, w.id)
     and exists (select 1 from public.org_seats s where s.licence_id = l.id and s.user_id = n.user_id
                  and pe.at >= s.claimed_at and (s.released_at is null or pe.at < s.released_at))
   group by e.user_id, n.licence_id, e.workbook_id;

  select count(*) into v_subs from pg_temp.pool_net30 where user_id is not null and net > 0;
  select count(*) into v_active from (
    select s.user_id, s.licence_id from pg_temp.pool_steps30 s group by s.user_id, s.licence_id
    having sum(s.steps) >= greatest(cfg.pool_activity_floor, 1)) a;

  insert into public.pool_periods (tenant_id, period, currency, livemode, net_receipts_minor, share_rate, pool_minor, allocated_minor,
    unallocated_minor, subscribers, active_subscribers, step_cap, activity_floor, fee_treatment, is_placeholder)
  values (p_tenant, p_period, v_cur, p_livemode, v_net, cfg.pool_share_author, v_pool, 0, v_pool, v_subs, v_active,
    cfg.pool_step_cap, cfg.pool_activity_floor, cfg.fee_treatment, cfg.is_placeholder)
  returning id into v_id;

  -- A reader's membership hashes as in 0021; a seat share adds the licence,
  -- so one person with a membership and a seat has two rows.
  insert into public.pool_usage (period_id, user_hash, workbook_id, steps_capped, net_share_minor, allocated_minor, source)
  select v_id,
         encode(sha256(convert_to(s.user_id::text || ':' || v_id::text || coalesce(':' || s.licence_id::text, ''), 'UTF8')), 'hex'),
         s.workbook_id, s.steps,
         floor(n.net::numeric * s.steps / t.total),
         floor(floor(n.net * cfg.pool_share_author) * s.steps / t.total),
         n.source
    from pg_temp.pool_steps30 s
    join pg_temp.pool_net30 n on n.user_id = s.user_id and n.licence_id is not distinct from s.licence_id
    join (select user_id, licence_id, sum(steps) as total from pg_temp.pool_steps30 group by user_id, licence_id) t
      on t.user_id = s.user_id and t.licence_id is not distinct from s.licence_id
   where t.total >= greatest(cfg.pool_activity_floor, 1);

  -- One pool line per workbook and income source for organisations that
  -- earn. Reader membership lines keep 0021's key; organisation income has
  -- its own line, which names the kind of income and never the organisation.
  insert into public.royalty_lines (org_id, workbook_id, tenant_id, kind, period, currency, livemode, net_base_minor, rate,
    author_minor, akana_minor, is_placeholder_rate, pool_period_id, idem_key, note, occurred_at, income_source)
  select w.org_id, u.workbook_id, p_tenant, 'pool', p_period, v_cur, p_livemode, sum(u.net_share_minor), cfg.pool_share_author,
         sum(u.allocated_minor), sum(u.net_share_minor) - sum(u.allocated_minor), cfg.is_placeholder, v_id,
         'pool:' || v_id::text || ':' || u.workbook_id::text || case when u.source = 'reader_membership' then '' else ':' || u.source end,
         case u.source when 'reader_membership' then 'Membership pool, '
                       when 'org_church' then 'Church licences pool, '
                       when 'org_group' then 'Group licences pool, '
                       else 'Teams licences pool, ' end || sum(u.steps_capped)::text || ' capped steps',
         v_to - interval '1 second', u.source
    from public.pool_usage u
    join public.workbooks w on w.id = u.workbook_id
   where u.period_id = v_id and app.org_earns(w.org_id)
   group by w.org_id, u.workbook_id, u.source
  having sum(u.allocated_minor) > 0;

  select coalesce(sum(author_minor), 0) into v_alloc from public.royalty_lines where pool_period_id = v_id;
  -- pool_periods is a record of the close; this is the one update it gets.
  update public.pool_periods set allocated_minor = v_alloc, unallocated_minor = v_pool - v_alloc where id = v_id;

  perform app.audit('money.pool_closed', 'pool_period:' || v_id::text, null, p_tenant, null, null,
    jsonb_build_object('period', p_period, 'currency', v_cur, 'livemode', p_livemode, 'pool_minor', v_pool, 'allocated_minor', v_alloc));
  return v_id;
end $$;

-- ---------------------------------------------------------------------------
-- 4. MO-09. The referred-member share follows refunds and disputes.
-- ---------------------------------------------------------------------------
-- Bring the reversal of one payment's referral share into line with what has
-- gone back on that payment: the larger of what the caller says was refunded
-- and what the ledger holds as refunded or disputed, less disputes won. Adds
-- a reversing line, or a restoring one after a dispute is won. Safe to repeat.
create or replace function app.referral_share_sync(p_receipt uuid, p_refunded_minor bigint default 0) returns text
language plpgsql security definer set search_path = '' as $$
declare
  rc       public.royalty_receipts%rowtype;
  l        public.royalty_lines%rowtype;
  v_taken  bigint;
  v_done   bigint;
  v_target bigint;
  v_delta  bigint;
  v_n      int;
begin
  select * into rc from public.royalty_receipts where id = p_receipt and kind = 'membership';
  if not found then return 'none'; end if;
  select * into l from public.royalty_lines where idem_key = 'refshare:' || rc.stripe_ref;
  if not found then return 'none'; end if;
  perform pg_advisory_xact_lock(hashtextextended('akana_refshare:' || l.id::text, 0));
  select coalesce(-sum(x.gross_minor), 0) into v_taken from public.royalty_receipts x
   where x.original_receipt_id = rc.id and x.kind in ('refund', 'dispute', 'dispute_reversal');
  v_taken := least(greatest(v_taken, coalesce(p_refunded_minor, 0), 0), rc.gross_minor);
  v_target := least(l.author_minor, floor(l.author_minor::numeric * v_taken / nullif(rc.gross_minor, 0)))::bigint;
  v_target := coalesce(v_target, 0);
  select coalesce(-sum(x.author_minor), 0), count(*) into v_done, v_n from public.royalty_lines x where x.reverses_line_id = l.id;
  v_delta := v_target - v_done;
  if v_delta = 0 then return 'unchanged'; end if;
  insert into public.royalty_lines (org_id, tenant_id, kind, period, currency, livemode, units, rate, author_minor, akana_minor,
    is_placeholder_rate, receipt_id, reverses_line_id, idem_key, note, occurred_at, channel)
  values (l.org_id, l.tenant_id, 'referral_share', app.money_month(now()), l.currency, l.livemode, 0, l.rate, -v_delta, v_delta,
    l.is_placeholder_rate, l.receipt_id, l.id, 'refshare_rev:' || rc.stripe_ref || ':' || v_target::text || ':' || v_n::text,
    case when v_delta > 0 then 'Reversal after a refund or dispute' else 'Restored after a dispute was won' end, now(), 'author_link')
  on conflict (idem_key) do nothing;
  return 'recorded';
end $$;
revoke execute on function app.referral_share_sync(uuid, bigint) from public, anon, authenticated;

-- 0052's entry point, same signature and callers (the growth webhook on
-- charge.refunded), now through the sync above.
create or replace function app.reverse_author_referral_share(p_payment_intent text, p_refunded_minor int, p_livemode boolean) returns text
language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  if not (app.is_service_role() or app.is_money_staff()) then
    raise exception 'only the service role records shares' using errcode = 'insufficient_privilege';
  end if;
  select id into v_id from public.royalty_receipts where kind = 'membership' and payment_intent_id = p_payment_intent;
  if v_id is null then return 'none'; end if;
  return app.referral_share_sync(v_id, p_refunded_minor);
end $$;

-- Every refund, dispute or dispute won on a membership payment keeps the
-- share in step, whoever recorded it (webhook, console or reconciliation).
create or replace function app.referral_share_on_receipt() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.source = 'membership' and new.kind in ('refund', 'dispute', 'dispute_reversal') and new.original_receipt_id is not null then
    perform app.referral_share_sync(new.original_receipt_id, 0);
  end if;
  return null;
end $$;
revoke execute on function app.referral_share_on_receipt() from public, anon, authenticated;
drop trigger if exists royalty_receipts_referral_share on public.royalty_receipts;
create trigger royalty_receipts_referral_share after insert on public.royalty_receipts
  for each row execute function app.referral_share_on_receipt();

-- ---------------------------------------------------------------------------
-- 5. MO-10. Gift and bundle disputes are recorded like the others.
-- ---------------------------------------------------------------------------
alter table public.payment_disputes drop constraint if exists payment_disputes_kind_check;
alter table public.payment_disputes add constraint payment_disputes_kind_check
  check (kind in ('workbook', 'membership', 'unmatched', 'gift', 'bundle'));

-- The conversion webhook ends the gift or bundle itself (gift_refund,
-- bundle_refund); this keeps the record staff work from. Idempotent.
create or replace function app.dispute_record_conversion(p_dispute text, p_payment_intent text, p_kind text) returns text
language plpgsql security definer set search_path = '' as $$
declare v_kind text;
begin
  if not app.is_service_role() then
    raise exception 'only the service role records disputes' using errcode = 'insufficient_privilege';
  end if;
  if p_kind is null or p_kind not in ('gift', 'bundle') then
    raise exception 'kind must be gift or bundle' using errcode = 'check_violation';
  end if;
  if p_dispute is null or p_payment_intent is null then
    raise exception 'dispute and payment intent are required' using errcode = 'null_value_not_allowed';
  end if;
  select kind into v_kind from public.payment_disputes where stripe_dispute_id = p_dispute;
  if v_kind = p_kind then return 'unchanged'; end if;
  insert into public.payment_disputes (stripe_dispute_id, payment_intent_id, kind)
  values (p_dispute, p_payment_intent, p_kind)
  on conflict (stripe_dispute_id) do update set kind = excluded.kind
   where public.payment_disputes.kind = 'unmatched';
  perform app.audit('commerce.dispute_recorded', p_kind || ':' || p_payment_intent, 'dispute opened', null, null, null,
    jsonb_build_object('dispute', p_dispute));
  return 'recorded';
end $$;
create or replace function public.dispute_record_conversion(p_dispute text, p_payment_intent text, p_kind text) returns text
language sql volatile security invoker set search_path = '' as $$ select app.dispute_record_conversion(p_dispute, p_payment_intent, p_kind) $$;
revoke execute on function app.dispute_record_conversion(text, text, text), public.dispute_record_conversion(text, text, text) from public, anon, authenticated;
grant execute on function app.dispute_record_conversion(text, text, text), public.dispute_record_conversion(text, text, text) to service_role;
