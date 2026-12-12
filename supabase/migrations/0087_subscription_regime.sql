-- 0087 Subscription contracts regime (DMCC Act 2024 Part 4 Chapter 2, from
-- 1 January 2027). Build round 3, batch L1.
--
-- Same rules as before. Depends on 0009 (subscriptions, invoices), 0010
-- (email_claims), 0018 (terms_versions), 0019 (checkout consents), 0045
-- (paused), 0075 (trial_end), 0080 (consent records kept after erasure).
-- Nothing earlier is edited. Safe to run twice, in number order or in
-- production order.
--
-- 1. The express acknowledgement of the duty to pay. At the last step before
--    Stripe a member ticks a separate, unticked box: "I understand I will pay
--    [price] every [period] until I cancel." The wording is a template in the
--    checkout wording register (kind subscription_payment). Each tick is one
--    row in public.subscription_payment_acks, tied to the membership consent
--    recorded for the same checkout, with the words exactly as shown and the
--    amount, currency and period they name. The checkout route refuses to
--    open Stripe without it (apps/web/app/api/checkout/membership). The row
--    lives as long as its consent row, so it is kept on account deletion in
--    the same way (0080), and it holds no name or address.
--
-- 2. Reminder and cooling-off notices. app.due_subscription_notices() lists,
--    for a daily job (apps/web/app/api/membership/reminders), every notice
--    due now:
--      renewal_early   yearly plan renewing in 21 to 30 days
--      renewal_final   yearly plan renewing in 3 to 7 days
--      trial_ending    trial ending in 2 to 3 days
--      cooling_off     a paid trial conversion or yearly renewal in the last
--                      3 days, which starts a new 14-day cancellation period
--    The six-monthly reminder for monthly plans stays in
--    app.due_terms_reminders (0011, 0041). The job claims a key per notice in
--    public.email_claims before it sends, which is the send log Akana relies
--    on to show a notice went. The windows match
--    apps/web/lib/membership-schedule.ts.
--
-- 3. Reader terms version reader-1.1: the terms and refund policy now state
--    the regime and exactly which notices Akana sends and when. The app
--    shows one version at a time and app.accept_terms refuses a version that
--    is not yet in effect, so it takes effect when this migration runs.
--
-- Error codes: AKC01 not allowed, AKC02 unknown wording, AKC03 a field
-- failed validation (the message names the field).

-- ---------------------------------------------------------------------------
-- 1. The wording register gains the payment acknowledgement
-- ---------------------------------------------------------------------------
alter table public.checkout_consent_wordings drop constraint if exists checkout_consent_wordings_kind_check;
alter table public.checkout_consent_wordings add constraint checkout_consent_wordings_kind_check
  check (kind in ('workbook','membership','subscription_payment'));

insert into public.checkout_consent_wordings (kind, version, wording, published_at) values
  ('subscription_payment', 'pay-until-cancel-2027-01',
   'I understand I will pay {price} every {period} until I cancel.',
   '2026-12-11 00:00:00+00')
on conflict (kind, version) do nothing;

create table if not exists public.subscription_payment_acks (
  id                  bigint generated always as identity primary key,
  checkout_consent_id bigint not null unique references public.checkout_consents(id) on delete cascade,
  kind                text not null default 'subscription_payment' check (kind = 'subscription_payment'),
  version             text not null,
  plan                text not null check (plan in ('member_month','member_year','member_two_month','member_two_year')),
  amount_minor        integer not null check (amount_minor > 0),
  currency            char(3) not null check (currency ~ '^[A-Z]{3}$'),
  billing_interval    text not null check (billing_interval in ('month','year')),
  wording             text not null check (char_length(wording) between 20 and 300),
  acknowledged_at     timestamptz not null default now(),
  constraint subscription_payment_acks_wording_fk foreign key (kind, version)
    references public.checkout_consent_wordings (kind, version)
);

-- Append only: an acknowledgement is never changed. It goes only with its consent row.
drop trigger if exists subscription_payment_acks_append_only on public.subscription_payment_acks;
create trigger subscription_payment_acks_append_only before update on public.subscription_payment_acks
  for each row execute function app.checkout_wordings_append_only();

alter table public.subscription_payment_acks enable row level security;
revoke all on public.subscription_payment_acks from anon, authenticated;
grant select (id, checkout_consent_id, kind, version, plan, amount_minor, currency, billing_interval, wording, acknowledged_at)
  on public.subscription_payment_acks to authenticated;
-- Readers cannot see checkout_consents.user_id (0019 column grants), so the
-- ownership test runs as definer and answers yes or no only.
create or replace function app.owns_checkout_consent(p_consent bigint) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.checkout_consents c
                  where c.id = p_consent and c.user_id is not null and c.user_id = app.uid())
$$;
revoke execute on function app.owns_checkout_consent(bigint) from public, anon;
grant execute on function app.owns_checkout_consent(bigint) to authenticated;

drop policy if exists subscription_payment_acks_own on public.subscription_payment_acks;
create policy subscription_payment_acks_own on public.subscription_payment_acks for select to authenticated
  using (app.owns_checkout_consent(checkout_consent_id));

-- ---------------------------------------------------------------------------
-- Record the acknowledgement for a membership consent the server has just
-- recorded for p_user. Service role only: the server passes the signed-in
-- reader and the amount it will charge. The database checks the rest: the
-- consent is that reader's, is a membership consent for the same plan, is
-- not yet linked to a Checkout Session, and is under an hour old; the
-- version is in the register; the words are the template filled with the
-- period, and name the amount.
-- ---------------------------------------------------------------------------
create or replace function app.record_subscription_payment_ack(
  p_user uuid, p_consent bigint, p_version text, p_plan text,
  p_amount_minor integer, p_currency text, p_interval text, p_wording text
) returns bigint
language plpgsql volatile security definer set search_path = '' as $$
declare
  c        public.checkout_consents%rowtype;
  v_tpl    text;
  v_id     bigint;
begin
  if not app.is_service_role() then
    raise exception 'only the service role records payment acknowledgements' using errcode = 'insufficient_privilege';
  end if;
  if p_user is null or p_consent is null then
    raise exception 'consent_invalid: consent' using errcode = 'AKC03';
  end if;
  select * into c from public.checkout_consents where id = p_consent for update;
  if not found or c.user_id is distinct from p_user then
    raise exception 'not your checkout' using errcode = 'AKC01';
  end if;
  if c.kind <> 'membership' or c.plan is distinct from p_plan then
    raise exception 'consent_invalid: plan' using errcode = 'AKC03';
  end if;
  if c.stripe_checkout_session_id is not null or c.consented_at < now() - interval '1 hour' then
    raise exception 'consent_invalid: consent' using errcode = 'AKC03';
  end if;
  select w.wording into v_tpl from public.checkout_consent_wordings w
   where w.kind = 'subscription_payment' and w.version = p_version;
  if v_tpl is null then
    raise exception 'unknown checkout consent wording' using errcode = 'AKC02';
  end if;
  if p_interval is null or p_interval not in ('month','year')
     or (p_plan in ('member_month','member_two_month')) <> (p_interval = 'month') then
    raise exception 'consent_invalid: interval' using errcode = 'AKC03';
  end if;
  if p_amount_minor is null or p_amount_minor <= 0 then
    raise exception 'consent_invalid: amount' using errcode = 'AKC03';
  end if;
  if p_currency is null or p_currency !~ '^[A-Z]{3}$' then
    raise exception 'consent_invalid: currency' using errcode = 'AKC03';
  end if;
  -- The words must be the template with the period filled in and a price where {price} was.
  if p_wording is null
     or p_wording not like replace(replace(v_tpl, '{period}', p_interval), '{price}', '%')
     or p_wording like '%{%' then
    raise exception 'consent_invalid: wording' using errcode = 'AKC03';
  end if;

  insert into public.subscription_payment_acks (checkout_consent_id, version, plan, amount_minor, currency, billing_interval, wording)
  values (p_consent, p_version, p_plan, p_amount_minor, p_currency, p_interval, p_wording)
  on conflict (checkout_consent_id) do nothing
  returning id into v_id;
  if v_id is null then
    raise exception 'consent_invalid: already acknowledged' using errcode = 'AKC03';
  end if;
  return v_id;
end $$;

create or replace function public.record_subscription_payment_ack(
  p_user uuid, p_consent bigint, p_version text, p_plan text,
  p_amount_minor integer, p_currency text, p_interval text, p_wording text
) returns bigint
language sql volatile security invoker set search_path = '' as $$
  select app.record_subscription_payment_ack(p_user, p_consent, p_version, p_plan, p_amount_minor, p_currency, p_interval, p_wording)
$$;

revoke execute on function app.record_subscription_payment_ack(uuid, bigint, text, text, integer, text, text, text) from public, anon, authenticated;
revoke execute on function public.record_subscription_payment_ack(uuid, bigint, text, text, integer, text, text, text) from public, anon, authenticated;
grant execute on function app.record_subscription_payment_ack(uuid, bigint, text, text, integer, text, text, text),
  public.record_subscription_payment_ack(uuid, bigint, text, text, integer, text, text, text) to service_role;

-- ---------------------------------------------------------------------------
-- 2. Notices due at p_now. Service role only. One row per notice, with the
--    reader's sign-in address so the job needs no second lookup, and the
--    amount: the last paid invoice above zero, else the amount the member
--    acknowledged at checkout. A row with no amount is still listed and the
--    job leaves it for a later run inside the window rather than send a
--    notice without a price.
-- ---------------------------------------------------------------------------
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
             coalesce(i.currency, a.currency) as cur
        from live l
        left join lateral (
          select x.amount_minor, x.currency
            from public.subscription_invoices x
           where x.stripe_subscription_id = l.stripe_subscription_id and x.status = 'paid' and x.amount_minor > 0
           order by coalesce(x.paid_at, x.created_at) desc
           limit 1) i on true
        left join lateral (
          select k.amount_minor, k.currency
            from public.purchases p
            join public.checkout_consents c on c.stripe_checkout_session_id = p.stripe_checkout_session_id
            join public.subscription_payment_acks k on k.checkout_consent_id = c.id
           where p.stripe_subscription_id = l.stripe_subscription_id
           order by k.acknowledged_at desc
           limit 1) a on true
    )
    -- Yearly plans: two reminders before each renewal, while nothing is set to end it.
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
    -- Any plan in a trial: one reminder before the first payment.
    select 'trial_ending'::text, q.stripe_subscription_id, q.addr, q.plan, q.trial_end, q.amt, q.cur
      from priced q
     where q.status = 'trialing' and q.trial_end is not null
       and not q.cancel_at_period_end and q.cancel_at is null
       and q.trial_end >= v_now + interval '2 days'
       and q.trial_end <= v_now + interval '3 days'
    union all
    -- The cooling-off notice: a paid renewal that opens a new 14-day period.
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

create index if not exists subscription_invoices_paid_cycle_idx on public.subscription_invoices (paid_at)
  where status = 'paid' and billing_reason = 'subscription_cycle';

-- ---------------------------------------------------------------------------
-- 3. Reader terms 1.1. Keep in step with READER_TERMS_VERSION in apps/web/lib/terms.ts.
-- ---------------------------------------------------------------------------
insert into public.terms_versions (doc, version, summary, is_draft, published_at, effective_at) values
  ('reader_terms', 'reader-1.1',
   'Reader terms and refund policy version 1.1: the subscription rules in force from 1 January 2027, the payment acknowledgement, which reminders and notices we send and when.',
   false, now(), now())
on conflict (doc, version) do nothing;
