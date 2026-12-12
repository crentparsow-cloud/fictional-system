-- 0090 Subscription regime, part B (DMCC Act 2024 Part 4 Chapter 2, from
-- 1 January 2027). Build round 3, agent M.
--
-- Depends on 0009 (subscriptions, invoices), 0019 (checkout consents), 0087
-- (payment acknowledgement, due notices) and 0089 (organisation terms
-- acceptances). Nothing earlier is edited. Safe to run twice, in number
-- order or in production order.
--
-- 1. Discounted periods. A membership can start at a lower price for a time:
--    the student price, a promotion code, or a friend's invitation that
--    takes an amount off the first payment. When the lower price ends, the
--    regime treats the first payment at the full price as a relevant
--    renewal: a reminder before it, and a new 14-day cooling-off period
--    after it, with a notice.
--      * subscription_invoices.discount_minor: what the discounts took off
--        that invoice, from Stripe's invoice (the webhook records it through
--        public.record_invoice_discount after record_subscription_invoice).
--      * subscriptions.full_price_from: when the first full-price payment
--        after a discounted one was taken. record_invoice_discount sets it
--        when a paid renewal has no discount and the paid invoice before it
--        had one. The cancel page counts the new 14 days from it, as the
--        refund code does from Stripe's own invoices.
--      * app.due_subscription_notices gains two kinds:
--          discount_ending        an active membership whose last payment
--                                 was discounted, renewing in 1 to 7 days.
--                                 The job asks Stripe for the next invoice
--                                 and sends only when the discount has gone
--                                 from it, with the full amount.
--          cooling_off_full_price the first full-price payment was taken in
--                                 the last 3 days (monthly plans; a yearly
--                                 renewal already has its own notice).
--        The other kinds and their windows are unchanged from 0087.
--
-- 2. Group plan bought by a person for their own group (a community group
--    organiser, buyer_type consumer since 0031). The order form shows the
--    key information and a separate unticked box: "I understand I will pay
--    [price] every month until I cancel." public.org_payment_acks keeps each
--    tick against the organisation terms acceptance recorded for the same
--    order (0089), with the words, amount, currency and period. Service role
--    only: the server works out the amount from the Stripe price and the
--    number of places. Business, charity and small organisation plans are
--    bought for an organisation and are not consumer contracts; they do not
--    use this table.
--
-- Error codes: AKC01 not allowed, AKC02 unknown wording, AKC03 a field
-- failed validation (as 0087).

-- ---------------------------------------------------------------------------
-- 1. Discounted periods
-- ---------------------------------------------------------------------------
alter table public.subscription_invoices
  add column if not exists discount_minor integer not null default 0;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'subscription_invoices_discount_minor_check') then
    alter table public.subscription_invoices add constraint subscription_invoices_discount_minor_check check (discount_minor >= 0);
  end if;
end $$;

alter table public.subscriptions
  add column if not exists full_price_from timestamptz;

-- Records what the discounts took off an invoice. Returns 'full_price' when
-- this paid renewal is the first at the full price after a discounted one,
-- 'recorded' otherwise, 'unknown' when the invoice is not on record yet.
create or replace function app.record_invoice_discount(p_invoice text, p_discount_minor integer)
returns text
language plpgsql volatile security definer set search_path = '' as $$
declare
  i     public.subscription_invoices%rowtype;
  v_at  timestamptz;
  v_prev integer;
begin
  if not app.is_service_role() then
    raise exception 'only the service role records invoices' using errcode = 'insufficient_privilege';
  end if;
  if p_discount_minor is null or p_discount_minor < 0 then
    raise exception 'consent_invalid: discount' using errcode = 'AKC03';
  end if;
  select * into i from public.subscription_invoices where stripe_invoice_id = p_invoice for update;
  if not found then return 'unknown'; end if;
  if i.discount_minor is distinct from p_discount_minor then
    update public.subscription_invoices set discount_minor = p_discount_minor where id = i.id;
  end if;

  if i.status <> 'paid' or p_discount_minor > 0 or i.amount_minor <= 0
     or coalesce(i.billing_reason, '') <> 'subscription_cycle' then
    return 'recorded';
  end if;
  v_at := coalesce(i.paid_at, i.created_at);
  select x.discount_minor into v_prev
    from public.subscription_invoices x
   where x.stripe_subscription_id = i.stripe_subscription_id
     and x.status = 'paid' and x.id <> i.id
     and coalesce(x.paid_at, x.created_at) < v_at
   order by coalesce(x.paid_at, x.created_at) desc
   limit 1;
  if coalesce(v_prev, 0) = 0 then return 'recorded'; end if;

  update public.subscriptions s
     set full_price_from = v_at
   where s.stripe_subscription_id = i.stripe_subscription_id
     and (s.full_price_from is null or s.full_price_from < v_at);
  return 'full_price';
end $$;

create or replace function public.record_invoice_discount(p_invoice text, p_discount_minor integer)
returns text language sql volatile security invoker set search_path = '' as $$
  select app.record_invoice_discount(p_invoice, p_discount_minor)
$$;
revoke execute on function app.record_invoice_discount(text, integer) from public, anon, authenticated;
revoke execute on function public.record_invoice_discount(text, integer) from public, anon, authenticated;
grant execute on function app.record_invoice_discount(text, integer), public.record_invoice_discount(text, integer) to service_role;

-- The notices due at p_now. Copied from 0087 with two kinds added (marked 0090).
create or replace function app.due_subscription_notices(p_now timestamptz default now())
returns table (
  notice                 text,
  stripe_subscription_id text,
  email                  text,
  plan                   text,
  due_at                 timestamptz,
  amount_minor           integer,
  currency               char(3)
)
language plpgsql stable security definer set search_path = '' as $$
declare
  v_now timestamptz := coalesce(p_now, now());
begin
  if not app.is_service_role() then
    raise exception 'only the service role reads due notices' using errcode = 'insufficient_privilege';
  end if;
  return query
    with live as (
      select s.*, u.email::text as addr
        from public.subscriptions s
        join auth.users u on u.id = s.user_id
       where s.plan in ('member_month','member_year','member_two_month','member_two_year')
         and s.status in ('active','trialing')
         and s.ended_at is null
         and u.email is not null
         and not exists (
           select 1 from public.account_deletion_requests d
            where d.user_id = s.user_id and d.cancelled_at is null and d.completed_at is null)
    ),
    priced as (
      select l.*,
             coalesce(i.amount_minor, a.amount_minor) as amt,
             coalesce(i.currency, a.currency) as cur,
             -- 0090: the last paid invoice, discounted or not
             coalesce(lp.discount_minor, 0) > 0 as last_discounted
        from live l
        left join lateral (
          select x.amount_minor, x.currency
            from public.subscription_invoices x
           where x.stripe_subscription_id = l.stripe_subscription_id and x.status = 'paid' and x.amount_minor > 0
           order by coalesce(x.paid_at, x.created_at) desc
           limit 1) i on true
        left join lateral (
          select x.discount_minor
            from public.subscription_invoices x
           where x.stripe_subscription_id = l.stripe_subscription_id and x.status = 'paid'
           order by coalesce(x.paid_at, x.created_at) desc
           limit 1) lp on true
        left join lateral (
          select k.amount_minor, k.currency
            from public.purchases p
            join public.checkout_consents c on c.stripe_checkout_session_id = p.stripe_checkout_session_id
            join public.subscription_payment_acks k on k.checkout_consent_id = c.id
           where p.stripe_subscription_id = l.stripe_subscription_id
           order by k.acknowledged_at desc
           limit 1) a on true
    )
    select 'renewal_early'::text, q.stripe_subscription_id, q.addr, q.plan, q.current_period_end, q.amt, q.cur
      from priced q
     where q.plan in ('member_year','member_two_year') and q.status = 'active'
       and not q.cancel_at_period_end and q.cancel_at is null
       and q.current_period_end >= v_now + interval '21 days'
       and q.current_period_end <= v_now + interval '30 days'
    union all
    select 'renewal_final'::text, q.stripe_subscription_id, q.addr, q.plan, q.current_period_end, q.amt, q.cur
      from priced q
     where q.plan in ('member_year','member_two_year') and q.status = 'active'
       and not q.cancel_at_period_end and q.cancel_at is null
       and q.current_period_end >= v_now + interval '3 days'
       and q.current_period_end <= v_now + interval '7 days'
    union all
    select 'trial_ending'::text, q.stripe_subscription_id, q.addr, q.plan, q.trial_end, q.amt, q.cur
      from priced q
     where q.status = 'trialing' and q.trial_end is not null
       and not q.cancel_at_period_end and q.cancel_at is null
       and q.trial_end >= v_now + interval '2 days'
       and q.trial_end <= v_now + interval '3 days'
    union all
    -- 0090: a discounted membership renewing soon. The job confirms with Stripe that the discount ends.
    select 'discount_ending'::text, q.stripe_subscription_id, q.addr, q.plan, q.current_period_end, q.amt, q.cur
      from priced q
     where q.status = 'active' and q.last_discounted
       and not q.cancel_at_period_end and q.cancel_at is null
       and q.current_period_end >= v_now + interval '1 day'
       and q.current_period_end <= v_now + interval '7 days'
    union all
    select 'cooling_off'::text, q.stripe_subscription_id, q.addr, q.plan, x.period_start, x.amount_minor, x.currency
      from priced q
      join public.subscription_invoices x
        on x.stripe_subscription_id = q.stripe_subscription_id
       and x.status = 'paid' and x.amount_minor > 0
       and x.billing_reason = 'subscription_cycle'
       and x.period_start is not null
       and coalesce(x.paid_at, x.created_at) >= v_now - interval '3 days'
       and coalesce(x.paid_at, x.created_at) <= v_now
     where q.status = 'active'
       and (q.plan in ('member_year','member_two_year')
            or (q.trial_end is not null
                and x.period_start >= q.trial_end - interval '1 day'
                and x.period_start <= q.trial_end + interval '1 day'))
    union all
    -- 0090: the first full-price payment after a lower price, on a monthly plan.
    select 'cooling_off_full_price'::text, q.stripe_subscription_id, q.addr, q.plan, q.full_price_from, q.amt, q.cur
      from priced q
     where q.status = 'active'
       and q.plan in ('member_month','member_two_month')
       and q.full_price_from is not null
       and q.full_price_from >= v_now - interval '3 days'
       and q.full_price_from <= v_now
       and not (q.trial_end is not null
                and q.full_price_from >= q.trial_end - interval '1 day'
                and q.full_price_from <= q.trial_end + interval '1 day')
     order by 1, 5, 2;
end $$;

create or replace function public.due_subscription_notices(p_now timestamptz default now())
returns table (
  notice                 text,
  stripe_subscription_id text,
  email                  text,
  plan                   text,
  due_at                 timestamptz,
  amount_minor           integer,
  currency               char(3)
)
language sql stable security invoker set search_path = '' as $$
  select * from app.due_subscription_notices(p_now)
$$;
revoke execute on function app.due_subscription_notices(timestamptz) from public, anon, authenticated;
revoke execute on function public.due_subscription_notices(timestamptz) from public, anon, authenticated;
grant execute on function app.due_subscription_notices(timestamptz), public.due_subscription_notices(timestamptz) to service_role;

-- ---------------------------------------------------------------------------
-- 2. The Group plan organiser's acknowledgement of the duty to pay
-- ---------------------------------------------------------------------------
create table if not exists public.org_payment_acks (
  id                      bigint generated always as identity primary key,
  org_terms_acceptance_id bigint not null unique references public.org_terms_acceptances(id) on delete cascade,
  kind                    text not null default 'subscription_payment' check (kind = 'subscription_payment'),
  version                 text not null,
  plan                    text not null check (plan = 'group_member_month'),
  places                  integer not null check (places between 1 and 1000),
  amount_minor            integer not null check (amount_minor > 0),
  currency                char(3) not null check (currency ~ '^[A-Z]{3}$'),
  billing_interval        text not null check (billing_interval in ('month','year')),
  wording                 text not null check (char_length(wording) between 20 and 300),
  acknowledged_at         timestamptz not null default now(),
  constraint org_payment_acks_wording_fk foreign key (kind, version)
    references public.checkout_consent_wordings (kind, version)
);

drop trigger if exists org_payment_acks_append_only on public.org_payment_acks;
create trigger org_payment_acks_append_only before update on public.org_payment_acks
  for each row execute function app.checkout_wordings_append_only();

alter table public.org_payment_acks enable row level security;
revoke all on public.org_payment_acks from anon, authenticated;
grant select (id, org_terms_acceptance_id, kind, version, plan, places, amount_minor, currency, billing_interval, wording, acknowledged_at)
  on public.org_payment_acks to authenticated;
grant select, insert on public.org_payment_acks to service_role;

-- The buyer reads their own; staff read all. Answers yes or no only.
create or replace function app.can_read_org_payment_ack(p_acceptance bigint) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.org_terms_acceptances a
                  where a.id = p_acceptance and a.user_id is not null and a.user_id = app.uid())
      or app.is_staff()
$$;
revoke execute on function app.can_read_org_payment_ack(bigint) from public, anon;
grant execute on function app.can_read_org_payment_ack(bigint) to authenticated;

drop policy if exists org_payment_acks_read on public.org_payment_acks;
create policy org_payment_acks_read on public.org_payment_acks for select to authenticated
  using (app.can_read_org_payment_ack(org_terms_acceptance_id));

-- Service role only. The acceptance must be p_user's, for the Group plan, at
-- checkout, not yet linked to a session and under an hour old. The words
-- must be the template with the period filled in and a price named.
create or replace function app.record_org_payment_ack(
  p_user uuid, p_acceptance bigint, p_version text, p_plan text, p_places integer,
  p_amount_minor integer, p_currency text, p_interval text, p_wording text
) returns bigint
language plpgsql volatile security definer set search_path = '' as $$
declare
  a     public.org_terms_acceptances%rowtype;
  v_tpl text;
  v_id  bigint;
begin
  if not app.is_service_role() then
    raise exception 'only the service role records payment acknowledgements' using errcode = 'insufficient_privilege';
  end if;
  if p_user is null or p_acceptance is null then
    raise exception 'consent_invalid: acceptance' using errcode = 'AKC03';
  end if;
  select * into a from public.org_terms_acceptances where id = p_acceptance for update;
  if not found or a.user_id is distinct from p_user then
    raise exception 'not your order' using errcode = 'AKC01';
  end if;
  if a.context <> 'checkout' or a.plan is distinct from p_plan or p_plan <> 'group_member_month' then
    raise exception 'consent_invalid: plan' using errcode = 'AKC03';
  end if;
  if a.stripe_checkout_session_id is not null or a.accepted_at < now() - interval '1 hour' then
    raise exception 'consent_invalid: acceptance' using errcode = 'AKC03';
  end if;
  select w.wording into v_tpl from public.checkout_consent_wordings w
   where w.kind = 'subscription_payment' and w.version = p_version;
  if v_tpl is null then
    raise exception 'unknown checkout consent wording' using errcode = 'AKC02';
  end if;
  if p_interval is distinct from 'month' then
    raise exception 'consent_invalid: interval' using errcode = 'AKC03';
  end if;
  if p_places is null or p_places < 1 or p_places > 1000 then
    raise exception 'consent_invalid: places' using errcode = 'AKC03';
  end if;
  if p_amount_minor is null or p_amount_minor <= 0 then
    raise exception 'consent_invalid: amount' using errcode = 'AKC03';
  end if;
  if p_currency is null or p_currency !~ '^[A-Z]{3}$' then
    raise exception 'consent_invalid: currency' using errcode = 'AKC03';
  end if;
  if p_wording is null
     or p_wording not like replace(replace(v_tpl, '{period}', p_interval), '{price}', '%')
     or p_wording like '%{%' then
    raise exception 'consent_invalid: wording' using errcode = 'AKC03';
  end if;

  insert into public.org_payment_acks (org_terms_acceptance_id, version, plan, places, amount_minor, currency, billing_interval, wording)
  values (p_acceptance, p_version, p_plan, p_places, p_amount_minor, p_currency, p_interval, p_wording)
  on conflict (org_terms_acceptance_id) do nothing
  returning id into v_id;
  if v_id is null then
    raise exception 'consent_invalid: already acknowledged' using errcode = 'AKC03';
  end if;
  return v_id;
end $$;

create or replace function public.record_org_payment_ack(
  p_user uuid, p_acceptance bigint, p_version text, p_plan text, p_places integer,
  p_amount_minor integer, p_currency text, p_interval text, p_wording text
) returns bigint
language sql volatile security invoker set search_path = '' as $$
  select app.record_org_payment_ack(p_user, p_acceptance, p_version, p_plan, p_places, p_amount_minor, p_currency, p_interval, p_wording)
$$;
revoke execute on function app.record_org_payment_ack(uuid, bigint, text, text, integer, integer, text, text, text) from public, anon, authenticated;
revoke execute on function public.record_org_payment_ack(uuid, bigint, text, text, integer, integer, text, text, text) from public, anon, authenticated;
grant execute on function app.record_org_payment_ack(uuid, bigint, text, text, integer, integer, text, text, text),
  public.record_org_payment_ack(uuid, bigint, text, text, integer, integer, text, text, text) to service_role;
