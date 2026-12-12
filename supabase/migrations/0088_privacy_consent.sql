-- 0088 Privacy and consent (build round 3, batch L2, 11 December 2026).
--
-- 1. Offers by email. public.marketing_optouts (0055) was only written by the
--    unsubscribe link in a win-back email. PECR reg 22(3) (soft opt-in) needs
--    a simple way to refuse when the details are collected, and in every
--    message. The reader can now refuse on the sign-up step (/welcome) and
--    switch it on or off in You. Each row records where the choice was made.
--    public.marketing_optout_set acts for the signed-in reader only: it takes
--    no user id. Every change is audited under "marketing.", an area the
--    audit prune never touches.
-- 2. The win-back sender checks the opt-out again when it claims the season,
--    so a reader who opts out after the list was read is not written to.
-- 3. Retention. Three periods the privacy notice states:
--      purchases        anonymised 6 years after the end of the UK tax year
--                       of the purchase, as the privacy notice says. Amounts,
--                       tax, dates and titles stay as the accounting record.
--                       Purchases, bundles and gift memberships lose the
--                       account, the Stripe references and any names or
--                       message; membership invoices lose the account and
--                       keep Stripe's invoice number.
--      takedown_notices personal details redacted 6 years after the decision
--                       (0076 left it off). Set only if nobody has set it.
--      data_protection_requests
--                       the log row is deleted 6 years after it was closed.
--                       Open requests are never pruned.
--    Six years follows the Limitation Act 1980 period for claims about a
--    contract or a decision, as is common UK practice.
--    A legal hold still stops every prune.
--
-- Safe to run twice: create or replace, if not exists, on conflict do nothing.

-- ---------------------------------------------------------------------------
-- 1. Offers by email
-- ---------------------------------------------------------------------------
alter table public.marketing_optouts add column if not exists source text not null default 'email';
alter table public.marketing_optouts drop constraint if exists marketing_optouts_source_check;
alter table public.marketing_optouts add constraint marketing_optouts_source_check
  check (source in ('email', 'signup', 'settings'));

-- The reader's own choice. True means "do not send me offers". Returns the
-- state after the call. Signed-in readers only; the service role and anon
-- are refused. Audited only when the state changes.
create or replace function app.marketing_optout_set(p_opt_out boolean, p_source text) returns boolean
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_user uuid := app.uid();
  n int;
begin
  if v_user is null then
    raise exception 'sign in to change email choices' using errcode = 'insufficient_privilege';
  end if;
  if p_opt_out is null or p_source is null or p_source not in ('signup', 'settings') then
    raise exception 'marketing_invalid' using errcode = '22023';
  end if;
  if p_opt_out then
    insert into public.marketing_optouts (user_id, source) values (v_user, p_source) on conflict (user_id) do nothing;
    get diagnostics n = row_count;
    if n = 1 then
      perform app.audit('marketing.opted_out', 'user:' || v_user::text, null, null, null, null, jsonb_build_object('source', p_source));
    end if;
    return true;
  end if;
  delete from public.marketing_optouts where user_id = v_user;
  get diagnostics n = row_count;
  if n = 1 then
    perform app.audit('marketing.opted_in', 'user:' || v_user::text, null, null, null, null, jsonb_build_object('source', p_source));
  end if;
  return false;
end $$;

create or replace function public.marketing_optout_set(p_opt_out boolean, p_source text) returns boolean
language sql volatile security invoker set search_path = '' as $$ select app.marketing_optout_set(p_opt_out, p_source) $$;

revoke execute on function app.marketing_optout_set(boolean, text) from public, anon, service_role;
revoke execute on function public.marketing_optout_set(boolean, text) from public, anon, service_role;
grant execute on function app.marketing_optout_set(boolean, text) to authenticated;
grant execute on function public.marketing_optout_set(boolean, text) to authenticated;

-- ---------------------------------------------------------------------------
-- 2. Win-back respects the opt-out at the moment of sending
-- ---------------------------------------------------------------------------
-- As 0055, plus: no claim (so no email) for a reader who has opted out.
create or replace function app.winback_claim(p_user uuid, p_kind text, p_season text, p_token_hash text) returns boolean
language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  if not app.is_service_role() then
    raise exception 'only the service role records win-back email' using errcode = 'insufficient_privilege';
  end if;
  if exists (select 1 from public.marketing_optouts o where o.user_id = p_user) then
    return false;
  end if;
  insert into public.winback_log (user_id, kind, season, unsub_token_hash) values (p_user, p_kind, p_season, p_token_hash)
  on conflict (user_id, season) do nothing;
  get diagnostics n = row_count;
  return n = 1;
end $$;

-- ---------------------------------------------------------------------------
-- 3. Retention
-- ---------------------------------------------------------------------------
insert into public.retention_periods (key, months, days, note) values
  ('purchases', 72, null, 'Purchases, bundles, gift memberships and membership invoices, from the end of the UK tax year (5 April) of the purchase. Then the account link and payment references go; amounts, tax and dates stay.'),
  ('data_protection_requests', 72, null, 'The data protection request log (reference, dates, outcome), from the date the request was closed. Open requests are kept.')
on conflict (key) do nothing;
update public.retention_periods
   set months = 72, updated_at = now(),
       note = 'Notices and counter notices, from the decision: 6 years. Personal details are redacted, the record is kept. Privacy notice section on retention.'
 where key = 'takedown_notices' and months is null and days is null;

-- The last 5 April on or before a date, in UK time. A purchase made on or
-- before that day belongs to a tax year that ended on or before it.
create or replace function app.uk_tax_year_cutoff(p_at timestamptz) returns date
language sql stable set search_path = '' as $$
  select case
    when (p_at at time zone 'Europe/London')::date >= make_date(extract(year from (p_at at time zone 'Europe/London'))::int, 4, 5)
      then make_date(extract(year from (p_at at time zone 'Europe/London'))::int, 4, 5)
    else make_date(extract(year from (p_at at time zone 'Europe/London'))::int - 1, 4, 5)
  end
$$;
revoke execute on function app.uk_tax_year_cutoff(timestamptz) from public, anon, authenticated;

-- As 0080, plus purchases, bundle purchases and the data protection log.
create or replace function app.prune_retention() returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  p interval;
  n_leads int := 0; n_support int := 0; n_takedown int := 0; n_audit int := 0; n_roster int := 0;
  n_news int := 0; n_consent int := 0; n_events int := 0; n_files int := 0;
  n_partners int := 0; n_pending int := 0; n_invites int := 0; n_gifts int := 0; n_codes int := 0;
  n_claims int := 0; n_records int := 0; n_purchases int := 0; n_dp int := 0; n int;
  v_before timestamptz;
  v_out jsonb;
begin
  if not (select app.is_service_role()) then
    raise exception 'only the service role prunes' using errcode = 'insufficient_privilege';
  end if;

  -- 0076 RX-3: a legal hold stops every prune below.
  if app.legal_hold_active() then
    return jsonb_build_object('leads', 0, 'support_messages', 0, 'takedown_notices_redacted', 0,
      'audit_log', 0, 'org_roster_archive', 0, 'newsletter_unsubscribed', 0,
      'consent_history', 0, 'email_webhook_events', 0, 'storage_erasure_done', 0,
      'partners_ended', 0, 'newsletter_unconfirmed', 0, 'invitations_expired', 0, 'workbook_gifts_ended', 0,
      'tenant_sign_in_codes', 0, 'email_claims', 0, 'consent_records', 0,
      'purchases_anonymised', 0, 'data_protection_requests', 0, 'legal_hold', true);
  end if;

  p := app.retention_interval('leads');
  if p is not null then
    delete from public.leads where created_at < now() - p;
    get diagnostics n_leads = row_count;
  end if;

  p := app.retention_interval('support_messages');
  if p is not null then
    delete from public.support_messages where created_at < now() - p;
    get diagnostics n_support = row_count;
  end if;

  p := app.retention_interval('takedown_notices');
  if p is not null then
    update public.takedown_notices
       set name = 'removed', email = 'removed', address = 'removed', phone = null, acting_for = case when relationship = 'agent' then 'removed' end,
           signature = 'removed', ip_hash = null
     where status not in ('received', 'reviewing')
       and coalesce(decided_at, created_at) < now() - p
       and (name <> 'removed' or email <> 'removed' or address <> 'removed' or signature <> 'removed' or phone is not null or ip_hash is not null);
    get diagnostics n_takedown = row_count;
  end if;

  p := app.retention_interval('audit_log');
  if p is not null then
    delete from public.audit_log where at < now() - p and app.audit_action_prunable(action);
    get diagnostics n_audit = row_count;
  end if;

  p := app.retention_interval('org_roster_archive');
  if p is not null then
    delete from public.org_roster_archive where archived_at < now() - p;
    get diagnostics n_roster = row_count;
  end if;

  p := app.retention_interval('newsletter_unsubscribed');
  if p is not null then
    delete from public.newsletter_subscribers
     where status = 'unsubscribed' and coalesce(unsubscribed_at, created_at) < now() - p;
    get diagnostics n_news = row_count;
  end if;

  p := app.retention_interval('consent_history_after_deletion');
  if p is not null then
    delete from public.consent_history where erased_at is not null and erased_at < now() - p;
    get diagnostics n_consent = row_count;
  end if;

  p := app.retention_interval('email_webhook_events');
  if p is not null then
    delete from public.email_webhook_events where received_at < now() - p;
    get diagnostics n_events = row_count;
  end if;

  p := app.retention_interval('storage_erasure_done');
  if p is not null then
    delete from public.storage_erasure_queue where removed_at is not null and removed_at < now() - p;
    get diagnostics n_files = row_count;
  end if;

  p := app.retention_interval('partners_ended');
  if p is not null then
    update public.partners
       set partner_email = null
     where status in ('declined', 'stopped') and partner_email is not null
       and coalesce(stopped_at, responded_at, invited_at) < now() - p;
    get diagnostics n_partners = row_count;
  end if;

  p := app.retention_interval('newsletter_unconfirmed');
  if p is not null then
    delete from public.newsletter_subscribers where status = 'pending' and created_at < now() - p;
    get diagnostics n_pending = row_count;
  end if;

  p := app.retention_interval('invitations_expired');
  if p is not null then
    delete from public.org_invitations
     where accepted_at is null and coalesce(revoked_at, expires_at) < now() - p;
    get diagnostics n = row_count; n_invites := n_invites + n;
    delete from public.org_seat_invitations
     where accepted_at is null and coalesce(declined_at, revoked_at, expires_at) < now() - p;
    get diagnostics n = row_count; n_invites := n_invites + n;
    update public.workbook_gifts
       set recipient_email = null, recipient_norm = 'ended:' || id::text
     where status in ('expired', 'cancelled') and recipient_norm not like 'e%ed:%' and expires_at < now() - p;
    get diagnostics n_gifts = row_count;
  end if;

  p := app.retention_interval('tenant_sign_in_codes');
  if p is not null then
    delete from public.tenant_sign_in_codes where expires_at < now() - p;
    get diagnostics n_codes = row_count;
  end if;

  p := app.retention_interval('email_claims');
  if p is not null then
    delete from public.email_claims where claimed_at < now() - p;
    get diagnostics n_claims = row_count;
  end if;

  p := app.retention_interval('consent_records_after_deletion');
  if p is not null then
    delete from public.terms_acceptances where erased_at is not null and erased_at < now() - p;
    get diagnostics n = row_count; n_records := n_records + n;
    delete from public.checkout_consents where erased_at is not null and erased_at < now() - p;
    get diagnostics n = row_count; n_records := n_records + n;
  end if;

  -- L2: purchase records. Anything bought on or before the last 5 April that
  -- is at least the period ago is past the end of its tax year plus the
  -- period. The row stays as the accounting record without the account or
  -- the Stripe references.
  p := app.retention_interval('purchases');
  if p is not null then
    v_before := ((app.uk_tax_year_cutoff(now() - p) + 1)::timestamp at time zone 'Europe/London');
    update public.purchases
       set user_id = null, stripe_payment_intent_id = null, stripe_subscription_id = null,
           stripe_checkout_session_id = 'pruned:' || id::text
     where coalesce(paid_at, created_at) < v_before
       and stripe_checkout_session_id not like 'pruned:%'
       -- Review 3 (R3-02): a membership's first purchase stays linked while
       -- the membership runs, and until 6 years after the tax year it ended.
       -- Later receipts take the branded site from it (0083), and the
       -- reminders read the acknowledged price through it (0087).
       and not (kind = 'membership' and stripe_subscription_id is not null and exists (
             select 1 from public.subscriptions s
              where s.stripe_subscription_id = purchases.stripe_subscription_id
                and coalesce(s.ended_at, case when s.status in ('canceled', 'incomplete_expired') then s.updated_at end, 'infinity'::timestamptz) >= v_before));
    get diagnostics n = row_count; n_purchases := n_purchases + n;
    update public.bundle_purchases
       set user_id = null, stripe_payment_intent_id = null,
           stripe_checkout_session_id = 'pruned:' || id::text
     where coalesce(paid_at, created_at) < v_before
       and stripe_checkout_session_id not like 'pruned:%';
    get diagnostics n = row_count; n_purchases := n_purchases + n;
    update public.gift_memberships
       set buyer_id = null, claimed_by = null, recipient_email = null, recipient_name = null, sender_name = null, message = null,
           stripe_payment_intent_id = null, stripe_checkout_session_id = 'pruned:' || id::text
     where coalesce(paid_at, created_at) < v_before
       and stripe_checkout_session_id not like 'pruned:%';
    get diagnostics n = row_count; n_purchases := n_purchases + n;
    -- Membership invoices keep Stripe's invoice number as the accounting
    -- reference; only the link to the account goes.
    update public.subscription_invoices set user_id = null
     where coalesce(paid_at, failed_at, created_at) < v_before and user_id is not null;
    get diagnostics n = row_count; n_purchases := n_purchases + n;
  end if;

  -- L2: the data protection request log, once closed.
  p := app.retention_interval('data_protection_requests');
  if p is not null then
    delete from public.data_protection_requests where closed_at is not null and closed_at < now() - p;
    get diagnostics n_dp = row_count;
  end if;

  v_out := jsonb_build_object('leads', n_leads, 'support_messages', n_support, 'takedown_notices_redacted', n_takedown,
    'audit_log', n_audit, 'org_roster_archive', n_roster, 'newsletter_unsubscribed', n_news,
    'consent_history', n_consent, 'email_webhook_events', n_events, 'storage_erasure_done', n_files,
    'partners_ended', n_partners, 'newsletter_unconfirmed', n_pending, 'invitations_expired', n_invites,
    'workbook_gifts_ended', n_gifts, 'tenant_sign_in_codes', n_codes, 'email_claims', n_claims, 'consent_records', n_records,
    'purchases_anonymised', n_purchases, 'data_protection_requests', n_dp);
  if n_leads + n_support + n_takedown + n_audit + n_roster + n_news + n_consent + n_partners + n_pending + n_invites
     + n_gifts + n_records + n_purchases + n_dp > 0 then
    perform app.audit('retention.pruned', 'retention', null, null, null, null, v_out);
  end if;
  return v_out;
end $$;
revoke execute on function app.prune_retention() from public, anon, authenticated;
grant execute on function app.prune_retention() to service_role;
