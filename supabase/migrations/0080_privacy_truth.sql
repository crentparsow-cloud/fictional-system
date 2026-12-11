-- 0080 Privacy says what the code does (fix plan 2, batch 3, December 2026).
--
-- Same rules as every migration here: RLS on, grants revoked then given back
-- narrowly, helpers security definer with search_path pinned to ''. Safe to
-- run twice. Nothing in 0001 to 0077 is edited. It needs 0073 (tenant sign-in
-- codes), which production applies before 0078 onwards, so it works in both
-- the number order and the production order.
--
-- 1. PO-02. Erasure found records by user id only. When a deletion completes,
--    app.erase_by_email() now also clears what was keyed by the person's
--    email address or name: contact form messages and sales enquiries
--    (name, address and text), organisation and seat invitations (address,
--    and the invitation closed), unclaimed workbook gifts sent to them,
--    tenant sign-in codes, their author record (display name, legal name,
--    slug, bio, photo, website) and the name on comments they wrote on a
--    workbook. It runs from a trigger on the deletion request, as 0076 does
--    for files, so app.complete_due_deletions() is not edited.
--    Kept on purpose, and named in the privacy notice: the deletion request
--    row (an id and dates), audit entries (an account id, never a name or an
--    address), and a check-in partner row that ANOTHER reader made naming
--    this person (it is that reader's record; the partner can stop it from
--    any email, and 6 below clears the address once it has ended).
-- 2. PO-03. terms_acceptances and checkout_consents were deleted with the
--    account. The notice keeps them for 6 years after deletion. They now
--    work as consent_history does (0076): the user id is set to null, a
--    keyed hash of it is kept with the date, and the prune removes the row 72
--    months later. Nothing else in either row can change.
-- 3. PO-04. Billing stops when deletion is asked for. The request action sets
--    every live membership to end at the period end in Stripe and records it
--    in deletion_billing_holds. Cancelling the deletion undoes only the ones
--    it set. When the deletion completes, any membership invoice paid after
--    the request is refunded (public.due_deletion_refund_invoices()).
-- 4. PO-05. One-off, gift and bundle checkouts: public.due_deletion_checkout_sessions()
--    lists the Checkout Session ids, so the job can find any Stripe customer
--    those created and clear it as it does a membership customer.
-- 5. PO-10. Erasing an organisation member deleted the organisation's roster
--    row. org_seats.user_id is now set to null instead, and a seat still
--    open at that moment is released (account_deleted) with its address
--    cleared, so the organisation keeps the count and the seat comes back.
-- 6. PO-06 and ST-07. The retention prune also clears: ended check-in
--    partners' addresses, newsletter sign-ups never confirmed, invitations
--    long past expiry, the address on ended workbook gifts, tenant sign-in
--    codes a day after they expire, email send claims, and terms and
--    checkout consent records 72 months after the account went. Periods can
--    now be set in days. The audit log period is 90 days, as the privacy
--    notice says; money, consent, deletion and staff-privilege entries are
--    still never pruned (0076 RX-3), and a legal hold still stops every prune.
-- 7. PO-07. A data protection topic on the contact form. Each such message
--    gets a row in data_protection_requests with the date received and the
--    date a reply is due (one calendar month, UK GDPR Article 12(3)). The
--    row holds no name, address or text, so it outlives the message as the
--    record that the request was answered in time.
-- 8. PO-11. Social proof no longer counts staff or demo accounts.
-- 9. AC-08. Tenant offboarding: staff functions to suspend a tenant (which
--    ends its sessions, 0073), reinstate it, export its catalogue and reader
--    list for the owner, and remove it. docs/TENANT_OFFBOARDING.md is the
--    runbook.
--
-- The privacy notice, cookie statement and /trust were corrected to match
-- (docs/compliance/legal-corrections.md, rows added 7 December 2026).

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------
-- A period as an interval. Days win over months. Null switches a prune off.
alter table public.retention_periods add column if not exists days int check (days is null or days between 1 and 36500);

create or replace function app.retention_interval(p_key text) returns interval
language sql stable security definer set search_path = '' as $$
  select case
    when r.days is not null then make_interval(days => r.days)
    when r.months is not null then make_interval(months => r.months)
  end
  from public.retention_periods r where r.key = p_key
$$;
revoke execute on function app.retention_interval(text) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 2. PO-03: terms and checkout consents outlive the account as a hash
-- ---------------------------------------------------------------------------
alter table public.terms_acceptances add column if not exists subject_hash text
  check (subject_hash is null or subject_hash ~ '^[0-9a-f]{64}$');
alter table public.terms_acceptances add column if not exists erased_at timestamptz;
alter table public.terms_acceptances alter column user_id drop not null;
alter table public.checkout_consents add column if not exists subject_hash text
  check (subject_hash is null or subject_hash ~ '^[0-9a-f]{64}$');
alter table public.checkout_consents add column if not exists erased_at timestamptz;
alter table public.checkout_consents alter column user_id drop not null;

do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'terms_acceptances_subject') then
    alter table public.terms_acceptances add constraint terms_acceptances_subject
      check (user_id is not null or subject_hash is not null);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'checkout_consents_subject') then
    alter table public.checkout_consents add constraint checkout_consents_subject
      check (user_id is not null or subject_hash is not null);
  end if;
end $$;
create index if not exists terms_acceptances_erased_idx on public.terms_acceptances(erased_at) where erased_at is not null;
create index if not exists checkout_consents_erased_idx on public.checkout_consents(erased_at) where erased_at is not null;

-- Replace a cascading key to auth.users with on delete set null, once.
create or replace function pg_temp.set_null_key(p_table text, p_column text, p_name text) returns void
language plpgsql as $$
declare v_con text; v_action "char";
begin
  select c.conname, c.confdeltype into v_con, v_action
    from pg_constraint c
    join pg_attribute a on a.attrelid = c.conrelid and a.attnum = any (c.conkey)
   where c.contype = 'f' and c.conrelid = ('public.' || p_table)::regclass
     and c.confrelid = 'auth.users'::regclass and a.attname = p_column
   limit 1;
  if v_con is not null and v_action = 'n' then return; end if;
  if v_con is not null then
    execute format('alter table public.%I drop constraint %I', p_table, v_con);
  end if;
  execute format('alter table public.%I add constraint %I foreign key (%I) references auth.users(id) on delete set null not valid',
    p_table, p_name, p_column);
  execute format('alter table public.%I validate constraint %I', p_table, p_name);
end $$;

select pg_temp.set_null_key('terms_acceptances', 'user_id', 'terms_acceptances_user_id_fkey');
select pg_temp.set_null_key('checkout_consents', 'user_id', 'checkout_consents_user_id_fkey');

-- terms_acceptances: still never edited, with one exception, the swap of the
-- id for the keyed hash when the auth user goes.
create or replace function app.terms_acceptances_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if old.user_id is not null and new.user_id is null and old.subject_hash is null
     and (to_jsonb(old) - array['user_id', 'subject_hash', 'erased_at']) = (to_jsonb(new) - array['user_id', 'subject_hash', 'erased_at']) then
    new.subject_hash := app.keyed_hash('consent_subject', old.user_id::text);
    new.erased_at := now();
    return new;
  end if;
  raise exception '% is append only', tg_table_name using errcode = 'insufficient_privilege';
end $$;
revoke execute on function app.terms_acceptances_guard() from public, anon, authenticated;
drop trigger if exists terms_acceptances_append_only on public.terms_acceptances;
create trigger terms_acceptances_append_only before update on public.terms_acceptances
  for each row execute function app.terms_acceptances_guard();

-- checkout_consents: as 0019, plus the same one exception.
create or replace function app.checkout_consents_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_old jsonb;
  v_new jsonb;
begin
  if old.user_id is not null and new.user_id is null and old.subject_hash is null
     and (to_jsonb(old) - array['user_id', 'subject_hash', 'erased_at']) = (to_jsonb(new) - array['user_id', 'subject_hash', 'erased_at']) then
    new.subject_hash := app.keyed_hash('consent_subject', old.user_id::text);
    new.erased_at := now();
    return new;
  end if;
  v_old := to_jsonb(old) - array['stripe_checkout_session_id', 'linked_at', 'tenant_id', 'workbook_id'];
  v_new := to_jsonb(new) - array['stripe_checkout_session_id', 'linked_at', 'tenant_id', 'workbook_id'];
  if v_old <> v_new
     or (new.tenant_id is distinct from old.tenant_id and new.tenant_id is not null)
     or (new.workbook_id is distinct from old.workbook_id and new.workbook_id is not null)
     or (old.stripe_checkout_session_id is not null
         and (new.stripe_checkout_session_id is distinct from old.stripe_checkout_session_id
              or new.linked_at is distinct from old.linked_at)) then
    raise exception 'checkout_consents is append only' using errcode = 'insufficient_privilege';
  end if;
  return new;
end $$;

-- ---------------------------------------------------------------------------
-- 5. PO-10: the roster row stays, the seat is released
-- ---------------------------------------------------------------------------
alter table public.org_seats alter column user_id drop not null;
select pg_temp.set_null_key('org_seats', 'user_id', 'org_seats_user_id_fkey');

-- If the auth user goes some other way than the deletion job (which releases
-- the seat first, 0024), the seat is released here as the link goes.
create or replace function app.org_seats_on_user_gone() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if old.user_id is not null and new.user_id is null and new.released_at is null then
    new.released_at := now();
    new.released_reason := 'account_deleted';
    new.roster_email := null;
  end if;
  return new;
end $$;
revoke execute on function app.org_seats_on_user_gone() from public, anon, authenticated;
drop trigger if exists org_seats_user_gone on public.org_seats;
create trigger org_seats_user_gone before update of user_id on public.org_seats
  for each row execute function app.org_seats_on_user_gone();

-- ---------------------------------------------------------------------------
-- 1. PO-02: erasure by email address and name
-- ---------------------------------------------------------------------------
create or replace function app.erase_by_email(p_user uuid, p_email text) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_email text := lower(btrim(coalesce(p_email, '')));
  v_norm  text;
  n int;
  v_out jsonb := '{}'::jsonb;
begin
  if p_user is null then return v_out; end if;
  v_norm := case when v_email = '' then null else app.norm_email(v_email) end;
  if v_email = '' then v_email := null; end if;

  -- Contact form messages. The topic, status and dates stay; who wrote and what.
  update public.support_messages m
     set name = 'Removed', email = 'removed', message = 'Removed when the account was deleted.', user_id = null, ip_hash = null
   where m.user_id = p_user or (v_email is not null and lower(m.email::text) = v_email);
  get diagnostics n = row_count; v_out := v_out || jsonb_build_object('support_messages', n);

  -- Sales enquiries.
  update public.leads l
     set name = 'Removed', email = 'removed', organisation = null, message = null, book_title = null, book_ref = null,
         ip_hash = null, user_agent_hash = null
   where v_email is not null and lower(l.email::text) = v_email;
  get diagnostics n = row_count; v_out := v_out || jsonb_build_object('leads', n);

  -- Organisation invitations. An open one is closed; the address is replaced
  -- by one that cannot be delivered and names nobody.
  update public.org_invitations i
     set email = 'erased-' || replace(i.id::text, '-', '') || '@erased.invalid',
         revoked_at = case when i.accepted_at is null and i.revoked_at is null then now() else i.revoked_at end
   where (v_email is not null and i.email = v_email) or i.accepted_by = p_user;
  get diagnostics n = row_count; v_out := v_out || jsonb_build_object('org_invitations', n);

  update public.org_seat_invitations i
     set email = null,
         email_hash = app.sha256_hex('erased:' || i.id::text),
         revoked_at = case when num_nonnulls(i.accepted_at, i.declined_at, i.revoked_at) = 0 then now() else i.revoked_at end
   where (v_email is not null and i.email = v_email)
      or (v_email is not null and i.email_hash = app.sha256_hex(v_email))
      or i.accepted_by = p_user;
  get diagnostics n = row_count; v_out := v_out || jsonb_build_object('org_seat_invitations', n);

  -- Workbook gifts sent to this person and not claimed (0067 already clears
  -- the ones they gave and the ones they claimed).
  update public.workbook_gifts g
     set recipient_email = null, recipient_norm = 'erased:' || g.id::text,
         status = case when g.status = 'sent' then 'cancelled' else g.status end
   where g.status <> 'claimed'
     and ((v_norm is not null and g.recipient_norm = v_norm) or (v_email is not null and lower(g.recipient_email) = v_email));
  get diagnostics n = row_count; v_out := v_out || jsonb_build_object('workbook_gifts', n);

  -- Tenant sign-in codes are keyed by address.
  if v_email is not null then
    delete from public.tenant_sign_in_codes c where c.email = v_email;
    get diagnostics n = row_count; v_out := v_out || jsonb_build_object('tenant_sign_in_codes', n);
  end if;

  -- Their author record. Published workbooks keep pointing at it, so the row
  -- stays with no name, no photo and a slug that says nothing.
  update public.authors a
     set display_name = 'Former author', legal_name = null, bio = null, photo_path = null, website = null, country = null,
         slug = 'former-author-' || left(replace(a.id::text, '-', ''), 12)
   where a.user_id = p_user;
  get diagnostics n = row_count; v_out := v_out || jsonb_build_object('authors', n);

  -- Comments they wrote on a workbook are the organisation's working record.
  -- The text stays; their name goes.
  update public.workbook_comments c set author_name = 'Former member' where c.author_id = p_user;
  get diagnostics n = row_count; v_out := v_out || jsonb_build_object('workbook_comments', n);

  return v_out;
end $$;
revoke execute on function app.erase_by_email(uuid, text) from public, anon, authenticated, service_role;

-- Comments stay append only (0027). The one more change allowed: the name of
-- a person whose account was deleted becomes 'Former member', nothing else.
create or replace function app.workbook_comments_guard() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'comments are kept: add a new comment instead' using errcode = 'insufficient_privilege';
  end if;
  if new.author_id is null and old.author_id is not null
     and (new.id, new.workbook_id, new.org_id, new.side, new.author_name, new.body, new.created_at)
         is not distinct from (old.id, old.workbook_id, old.org_id, old.side, old.author_name, old.body, old.created_at) then
    return new;
  end if;
  if new.author_name = 'Former member' and old.author_id is not null
     and (new.author_id is null or new.author_id = old.author_id)
     and (new.id, new.workbook_id, new.org_id, new.side, new.body, new.created_at)
         is not distinct from (old.id, old.workbook_id, old.org_id, old.side, old.body, old.created_at) then
    return new;
  end if;
  raise exception 'comments are kept: add a new comment instead' using errcode = 'insufficient_privilege';
end $$;

create or replace function app.deletion_erases_by_email() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_email text; v_counts jsonb;
begin
  if new.completed_at is not null and old.completed_at is null then
    select u.email::text into v_email from auth.users u where u.id = new.user_id;
    v_counts := app.erase_by_email(new.user_id, v_email);
    perform app.audit('account.deletion_erased_by_email', 'user:' || new.user_id::text, null, null, null, null, v_counts);
  end if;
  return new;
end $$;
revoke execute on function app.deletion_erases_by_email() from public, anon, authenticated;
drop trigger if exists account_deletion_requests_privacy_truth on public.account_deletion_requests;
create trigger account_deletion_requests_privacy_truth after update of completed_at on public.account_deletion_requests
  for each row execute function app.deletion_erases_by_email();

-- ---------------------------------------------------------------------------
-- 3. PO-04: billing stops when deletion is asked for
-- ---------------------------------------------------------------------------
-- Which memberships the request action set to end at the period end, so a
-- cancelled deletion undoes those and only those. Stripe ids and dates only.
create table if not exists public.deletion_billing_holds (
  request_id             uuid not null references public.account_deletion_requests(id) on delete cascade,
  requested_at           timestamptz not null,
  stripe_subscription_id text not null check (stripe_subscription_id ~ '^sub_[A-Za-z0-9]+$'),
  held_at                timestamptz not null default now(),
  released_at            timestamptz,
  primary key (request_id, requested_at, stripe_subscription_id)
);
alter table public.deletion_billing_holds enable row level security;
revoke all on public.deletion_billing_holds from public, anon, authenticated, service_role;
grant select on public.deletion_billing_holds to service_role;

create or replace function public.deletion_billing_hold_record(p_user uuid, p_subscription text) returns boolean
language plpgsql volatile security definer set search_path = '' as $$
declare d public.account_deletion_requests; n int;
begin
  if not app.is_service_role() then
    raise exception 'only the service role records a billing hold' using errcode = 'insufficient_privilege';
  end if;
  select * into d from public.account_deletion_requests x
   where x.user_id = p_user and x.cancelled_at is null and x.completed_at is null;
  if not found then return false; end if;
  if not exists (select 1 from public.subscriptions s where s.user_id = p_user and s.stripe_subscription_id = p_subscription) then
    return false;
  end if;
  insert into public.deletion_billing_holds (request_id, requested_at, stripe_subscription_id)
  values (d.id, d.requested_at, p_subscription)
  on conflict do nothing;
  get diagnostics n = row_count;
  return n = 1;
end $$;

-- The holds to undo after the reader cancelled their deletion.
create or replace function public.deletion_billing_holds_to_release(p_user uuid)
returns table (stripe_subscription_id text, requested_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not app.is_service_role() then
    raise exception 'only the service role reads billing holds' using errcode = 'insufficient_privilege';
  end if;
  return query
    select h.stripe_subscription_id, h.requested_at
      from public.deletion_billing_holds h
      join public.account_deletion_requests d on d.id = h.request_id
     where d.user_id = p_user and d.cancelled_at is not null and h.released_at is null
     order by h.held_at;
end $$;

create or replace function public.deletion_billing_hold_release(p_user uuid, p_subscription text) returns boolean
language plpgsql volatile security definer set search_path = '' as $$
declare n int;
begin
  if not app.is_service_role() then
    raise exception 'only the service role releases a billing hold' using errcode = 'insufficient_privilege';
  end if;
  update public.deletion_billing_holds h set released_at = now()
    from public.account_deletion_requests d
   where d.id = h.request_id and d.user_id = p_user and h.stripe_subscription_id = p_subscription and h.released_at is null;
  get diagnostics n = row_count;
  return n > 0;
end $$;

-- Membership invoices paid on or after the deletion request, for readers
-- whose deletion is due. The job refunds what is left of each.
create or replace function public.due_deletion_refund_invoices()
returns table (user_id uuid, stripe_invoice_id text, stripe_subscription_id text)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not app.is_service_role() then
    raise exception 'only the service role reads due deletions' using errcode = 'insufficient_privilege';
  end if;
  return query
    select i.user_id, i.stripe_invoice_id, i.stripe_subscription_id
      from public.account_deletion_requests d
      join public.subscription_invoices i on i.user_id = d.user_id
     where d.cancelled_at is null and d.completed_at is null and d.cancel_before <= now()
       and i.status = 'paid' and i.amount_minor > 0 and i.paid_at >= d.requested_at
     order by d.cancel_before, i.paid_at;
end $$;

-- ---------------------------------------------------------------------------
-- 4. PO-05: one-off, gift and bundle checkouts of a reader whose deletion is due
-- ---------------------------------------------------------------------------
create or replace function public.due_deletion_checkout_sessions()
returns table (user_id uuid, stripe_checkout_session_id text)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not app.is_service_role() then
    raise exception 'only the service role reads due deletions' using errcode = 'insufficient_privilege';
  end if;
  return query
    with due as (
      select d.user_id from public.account_deletion_requests d
       where d.cancelled_at is null and d.completed_at is null and d.cancel_before <= now()
    )
    select x.user_id, x.sid from (
      select p.user_id, p.stripe_checkout_session_id as sid from public.purchases p join due on due.user_id = p.user_id
      union
      select b.user_id, b.stripe_checkout_session_id from public.bundle_purchases b join due on due.user_id = b.user_id
      union
      select g.buyer_id, g.stripe_checkout_session_id from public.gift_memberships g join due on due.user_id = g.buyer_id
    ) x
    where x.sid ~ '^cs_[A-Za-z0-9_]+$'
    order by x.user_id, x.sid;
end $$;

revoke execute on function public.deletion_billing_hold_record(uuid, text), public.deletion_billing_holds_to_release(uuid),
  public.deletion_billing_hold_release(uuid, text), public.due_deletion_refund_invoices(), public.due_deletion_checkout_sessions()
  from public, anon, authenticated;
grant execute on function public.deletion_billing_hold_record(uuid, text), public.deletion_billing_holds_to_release(uuid),
  public.deletion_billing_hold_release(uuid, text), public.due_deletion_refund_invoices(), public.due_deletion_checkout_sessions()
  to service_role;

-- ---------------------------------------------------------------------------
-- 6. PO-06 and ST-07: the retention prune
-- ---------------------------------------------------------------------------
-- New periods. Conservative defaults for the owner and the solicitor to
-- confirm. Rows are only added, never overwritten, except the audit log,
-- which 0076 left off and the privacy notice says is 90 days: it is set only
-- if nobody has set a period for it since.
insert into public.retention_periods (key, months, days, note) values
  ('partners_ended', 6, null, 'A check-in partner''s address, from the day they declined or the check-ins stopped. The row stays with the reader. Default, to be confirmed.'),
  ('newsletter_unconfirmed', 1, null, 'Newsletter sign-ups never confirmed, from the sign-up. Default, to be confirmed.'),
  ('invitations_expired', 3, null, 'Organisation and seat invitations never accepted, and the address on ended workbook gifts, from the expiry. Default, to be confirmed.'),
  ('tenant_sign_in_codes', null, 1, 'Tenant site sign-in codes, from the expiry.'),
  ('email_claims', 13, null, 'Keys that stop an email being sent twice, from the send. Long enough to cover a yearly renewal. Default, to be confirmed.'),
  ('consent_records_after_deletion', 72, null, 'Terms acceptances and checkout consents, from the date the account was deleted. Privacy notice section 6.')
on conflict (key) do nothing;
update public.retention_periods
   set days = 90, updated_at = now(),
       note = 'Ordinary audit entries, from the date written: 90 days, as the privacy notice says. Money, consent, deletion and staff-privilege entries are never pruned.'
 where key = 'audit_log' and months is null and days is null;

alter table public.partners alter column partner_email drop not null;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'partners_email_while_live') then
    alter table public.partners add constraint partners_email_while_live
      check (partner_email is not null or status in ('declined', 'stopped'));
  end if;
end $$;

create or replace function app.prune_retention() returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  p interval;
  n_leads int := 0; n_support int := 0; n_takedown int := 0; n_audit int := 0; n_roster int := 0;
  n_news int := 0; n_consent int := 0; n_events int := 0; n_files int := 0;
  n_partners int := 0; n_pending int := 0; n_invites int := 0; n_gifts int := 0; n_codes int := 0;
  n_claims int := 0; n_records int := 0; n int;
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
      'tenant_sign_in_codes', 0, 'email_claims', 0, 'consent_records', 0, 'legal_hold', true);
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

  -- PO-06. A partner who declined, or whose check-ins stopped: the address goes.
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

  -- ST-07. The dedupe keys carry no address, but they are not kept for ever.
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

  v_out := jsonb_build_object('leads', n_leads, 'support_messages', n_support, 'takedown_notices_redacted', n_takedown,
    'audit_log', n_audit, 'org_roster_archive', n_roster, 'newsletter_unsubscribed', n_news,
    'consent_history', n_consent, 'email_webhook_events', n_events, 'storage_erasure_done', n_files,
    'partners_ended', n_partners, 'newsletter_unconfirmed', n_pending, 'invitations_expired', n_invites,
    'workbook_gifts_ended', n_gifts, 'tenant_sign_in_codes', n_codes, 'email_claims', n_claims, 'consent_records', n_records);
  if n_leads + n_support + n_takedown + n_audit + n_roster + n_news + n_consent + n_partners + n_pending + n_invites
     + n_gifts + n_records > 0 then
    perform app.audit('retention.pruned', 'retention', null, null, null, null, v_out);
  end if;
  return v_out;
end $$;
revoke execute on function app.prune_retention() from public, anon, authenticated;
grant execute on function app.prune_retention() to service_role;

-- ---------------------------------------------------------------------------
-- 7. PO-07: data protection requests through the contact form
-- ---------------------------------------------------------------------------
alter table public.support_messages drop constraint if exists support_messages_topic_check;
alter table public.support_messages add constraint support_messages_topic_check
  check (topic in ('refund','access','deletion','payout','worried','other','safeguarding','data_protection'));

-- The log. No name, address or text: the reference, the dates and the outcome.
create table if not exists public.data_protection_requests (
  id                 uuid primary key default gen_random_uuid(),
  reference          text not null unique default ('DP-' || upper(left(replace(gen_random_uuid()::text, '-', ''), 10))),
  support_message_id uuid unique references public.support_messages(id) on delete set null,
  received_at        timestamptz not null default now(),
  respond_by         timestamptz not null,
  acknowledged_at    timestamptz,
  extended_to        timestamptz,
  closed_at          timestamptz,
  outcome            text check (outcome in ('answered', 'refused', 'withdrawn', 'not_data_protection')),
  constraint data_protection_requests_closed check ((closed_at is null) = (outcome is null)),
  constraint data_protection_requests_extension check (extended_to is null or extended_to > respond_by)
);
create index if not exists data_protection_requests_open_idx on public.data_protection_requests(respond_by) where closed_at is null;
alter table public.data_protection_requests enable row level security;
revoke all on public.data_protection_requests from public, anon, authenticated, service_role;
grant select on public.data_protection_requests to authenticated, service_role;
drop policy if exists data_protection_requests_staff_read on public.data_protection_requests;
create policy data_protection_requests_staff_read on public.data_protection_requests for select to authenticated
  using ((select app.is_platform(array['owner', 'support'])));

-- One calendar month from the day received (Article 12(3)).
create or replace function app.data_protection_log() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.topic = 'data_protection' then
    insert into public.data_protection_requests (support_message_id, received_at, respond_by)
    values (new.id, new.created_at, new.created_at + interval '1 month')
    on conflict (support_message_id) do nothing;
  end if;
  return new;
end $$;
revoke execute on function app.data_protection_log() from public, anon, authenticated;
drop trigger if exists support_messages_data_protection on public.support_messages;
create trigger support_messages_data_protection after insert on public.support_messages
  for each row execute function app.data_protection_log();

-- The contact form takes the new topic. Otherwise as 0016.
create or replace function app.submit_support_message(
  p_topic text, p_name text, p_email text, p_message text, p_consent boolean, p_ip_hash text
) returns uuid
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_name   text := nullif(btrim(coalesce(p_name, '')), '');
  v_email  text := lower(nullif(btrim(coalesce(p_email, '')), ''));
  v_msg    text := nullif(btrim(coalesce(p_message, '')), '');
  v_recent int;
  v_id     uuid;
begin
  if p_consent is distinct from true then
    raise exception 'consent to store and reply is required' using errcode = 'AKH01';
  end if;
  if p_topic is null or p_topic not in ('refund','access','deletion','payout','worried','other','data_protection') then
    raise exception 'support_invalid: topic' using errcode = 'AKH02';
  end if;
  if v_name is null or char_length(v_name) > 200 then
    raise exception 'support_invalid: name' using errcode = 'AKH02';
  end if;
  if v_email is null or char_length(v_email) > 254 or v_email !~ '^[^\s@]+@[^\s@]+\.[^\s@]+$' then
    raise exception 'support_invalid: email' using errcode = 'AKH02';
  end if;
  if v_msg is null or char_length(v_msg) > 4000 then
    raise exception 'support_invalid: message' using errcode = 'AKH02';
  end if;
  if p_ip_hash is null or p_ip_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'support_invalid: ip_hash' using errcode = 'AKH02';
  end if;

  perform pg_advisory_xact_lock(hashtext('support:' || p_ip_hash));
  select count(*) into v_recent from public.support_messages where ip_hash = p_ip_hash and created_at > now() - interval '1 hour';
  if v_recent >= 5 then
    raise exception 'rate_limited: too many messages from this address' using errcode = 'AKH29';
  end if;
  select count(*) into v_recent from public.support_messages where created_at > now() - interval '1 hour';
  if v_recent >= 300 then
    raise exception 'rate_limited: too many messages' using errcode = 'AKH29';
  end if;

  insert into public.support_messages (topic, name, email, message, consent_contact, user_id, ip_hash)
  values (p_topic, v_name, v_email, v_msg, true, app.uid(), p_ip_hash)
  returning id into v_id;
  return v_id;
end $$;

-- The form shows the reference and the date; the server records that the
-- acknowledgement was sent. Service role only.
create or replace function public.data_protection_request_for(p_message uuid)
returns table (reference text, received_at timestamptz, respond_by timestamptz)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not app.is_service_role() then
    raise exception 'only the service role reads the request log' using errcode = 'insufficient_privilege';
  end if;
  return query select r.reference, r.received_at, r.respond_by from public.data_protection_requests r where r.support_message_id = p_message;
end $$;

create or replace function public.data_protection_acknowledged(p_message uuid) returns boolean
language plpgsql volatile security definer set search_path = '' as $$
declare n int;
begin
  if not app.is_service_role() then
    raise exception 'only the service role records an acknowledgement' using errcode = 'insufficient_privilege';
  end if;
  update public.data_protection_requests r set acknowledged_at = now()
   where r.support_message_id = p_message and r.acknowledged_at is null;
  get diagnostics n = row_count;
  return n = 1;
end $$;

-- Staff close a request with its outcome, or extend it by up to two further
-- months where Article 12(3) allows. Both are audited.
create or replace function public.data_protection_close(p_id uuid, p_outcome text) returns boolean
language plpgsql volatile security definer set search_path = '' as $$
declare n int;
begin
  if not app.is_platform(array['owner', 'support']) then
    raise exception 'only support staff close a data protection request' using errcode = 'insufficient_privilege';
  end if;
  if p_outcome is null or p_outcome not in ('answered', 'refused', 'withdrawn', 'not_data_protection') then
    raise exception 'unknown outcome' using errcode = 'check_violation';
  end if;
  update public.data_protection_requests r set closed_at = now(), outcome = p_outcome where r.id = p_id and r.closed_at is null;
  get diagnostics n = row_count;
  if n = 1 then
    perform app.audit('data_protection.closed', 'data_protection_request:' || p_id::text, null, null, null, null,
      jsonb_build_object('outcome', p_outcome));
  end if;
  return n = 1;
end $$;

create or replace function public.data_protection_extend(p_id uuid, p_months int, p_reason text) returns boolean
language plpgsql volatile security definer set search_path = '' as $$
declare n int;
begin
  if not app.is_platform(array['owner', 'support']) then
    raise exception 'only support staff extend a data protection request' using errcode = 'insufficient_privilege';
  end if;
  if p_months is null or p_months not between 1 and 2 or p_reason is null or char_length(btrim(p_reason)) not between 10 and 500 then
    raise exception 'one or two months, with a reason' using errcode = 'check_violation';
  end if;
  update public.data_protection_requests r set extended_to = r.respond_by + make_interval(months => p_months)
   where r.id = p_id and r.closed_at is null and r.extended_to is null;
  get diagnostics n = row_count;
  if n = 1 then
    perform app.audit('data_protection.extended', 'data_protection_request:' || p_id::text, btrim(p_reason), null, null, null,
      jsonb_build_object('months', p_months));
  end if;
  return n = 1;
end $$;

revoke execute on function public.data_protection_request_for(uuid), public.data_protection_acknowledged(uuid),
  public.data_protection_close(uuid, text), public.data_protection_extend(uuid, int, text) from public, anon, authenticated, service_role;
grant execute on function public.data_protection_request_for(uuid), public.data_protection_acknowledged(uuid) to service_role;
grant execute on function public.data_protection_close(uuid, text), public.data_protection_extend(uuid, int, text) to authenticated;

-- ---------------------------------------------------------------------------
-- 8. PO-11: social proof counts readers, not staff or demo accounts
-- ---------------------------------------------------------------------------
create or replace function app.refresh_social_proof() returns int
language plpgsql security definer set search_path = '' as $$
declare
  v_min int := app.conv_config_int('social_proof_min', 100);
  n int;
begin
  if not app.is_service_role() then
    raise exception 'only the service role refreshes social proof' using errcode = 'insufficient_privilege';
  end if;
  drop table if exists pg_temp.sp_new;
  create temp table pg_temp.sp_new (scope text, tenant_id uuid, workbook_id uuid, readers int) on commit drop;

  insert into pg_temp.sp_new
  select 'readers_started', e.tenant_id, e.workbook_id, count(distinct e.user_id)::int
    from public.enrolments e
    join public.workbooks w on w.id = e.workbook_id
   where w.status = 'live' and not w.is_demo and w.safety_tier = 'none'
     and not exists (select 1 from public.demo_accounts da where da.user_id = e.user_id)
     and not exists (select 1 from public.platform_roles pr where pr.user_id = e.user_id)
   group by e.tenant_id, e.workbook_id
  having count(distinct e.user_id) > v_min;

  insert into pg_temp.sp_new
  select 'readers_total', e.tenant_id, null, count(distinct e.user_id)::int
    from public.enrolments e
    join public.workbooks w on w.id = e.workbook_id
   where w.status = 'live' and not w.is_demo
     and not exists (select 1 from public.demo_accounts da where da.user_id = e.user_id)
     and not exists (select 1 from public.platform_roles pr where pr.user_id = e.user_id)
   group by e.tenant_id
  having count(distinct e.user_id) > v_min;

  delete from public.social_proof_counts c
   where not exists (select 1 from pg_temp.sp_new x
                      where x.scope = c.scope and x.tenant_id = c.tenant_id and x.workbook_id is not distinct from c.workbook_id);
  insert into public.social_proof_counts (scope, tenant_id, workbook_id, readers, computed_at)
  select scope, tenant_id, workbook_id, readers, now() from pg_temp.sp_new
  on conflict (scope, tenant_id, workbook_id) do update set readers = excluded.readers, computed_at = excluded.computed_at;
  select count(*) into n from public.social_proof_counts;
  return n;
end $$;

-- ---------------------------------------------------------------------------
-- 9. AC-08: tenant offboarding
-- ---------------------------------------------------------------------------
-- Platform owners only (0074: a platform_roles row and a second-factor
-- session). Audit actions are tenant_offboarding.*, an area the audit prune
-- never touches. A tenant is suspended, then exported, then removed:
--   suspend    status suspended. 0073 ends every reader session on its hosts.
--   reinstate  status active again. Readers sign in again.
--   export     the catalogue, the domains and the reader list (address,
--              role, date joined) for the owner. Never answers or progress.
--   remove     only a suspended tenant exported since it was suspended, and
--              only with its slug typed back. Status closed; domains,
--              listings, memberships, sign-in codes and session rows go.
--              The tenant row stays: purchases and enrolments point at it.
--              Readers keep their Akana accounts and their work.
create or replace function app.tenant_offboarding_target(p_tenant uuid) returns public.tenants
language plpgsql stable security definer set search_path = '' as $$
declare t public.tenants;
begin
  if not app.is_platform(array['owner']) then
    raise exception 'only a platform owner offboards a tenant' using errcode = 'insufficient_privilege';
  end if;
  select * into t from public.tenants x where x.id = p_tenant;
  if not found or t.kind <> 'white_label' then
    raise exception 'not a white-label tenant' using errcode = 'no_data_found';
  end if;
  return t;
end $$;
revoke execute on function app.tenant_offboarding_target(uuid) from public, anon, authenticated, service_role;

create or replace function app.offboarding_reason(p_reason text) returns text
language plpgsql immutable set search_path = '' as $$
begin
  if p_reason is null or char_length(btrim(p_reason)) not between 10 and 500 then
    raise exception 'a reason of 10 to 500 characters is required' using errcode = 'check_violation';
  end if;
  return btrim(p_reason);
end $$;

create or replace function public.staff_tenant_suspend(p_tenant uuid, p_reason text) returns text
language plpgsql volatile security definer set search_path = '' as $$
declare t public.tenants; v_reason text := app.offboarding_reason(p_reason);
begin
  t := app.tenant_offboarding_target(p_tenant);
  if t.status <> 'active' then return t.status; end if;
  update public.tenants x set status = 'suspended' where x.id = t.id;
  perform app.audit('tenant_offboarding.suspended', 'tenant:' || t.id::text, v_reason, t.id, t.org_id,
    jsonb_build_object('status', t.status), jsonb_build_object('status', 'suspended'));
  return 'suspended';
end $$;

create or replace function public.staff_tenant_reinstate(p_tenant uuid, p_reason text) returns text
language plpgsql volatile security definer set search_path = '' as $$
declare t public.tenants; v_reason text := app.offboarding_reason(p_reason);
begin
  t := app.tenant_offboarding_target(p_tenant);
  if t.status <> 'suspended' then
    raise exception 'only a suspended tenant can be reinstated' using errcode = 'object_not_in_prerequisite_state';
  end if;
  update public.tenants x set status = 'active' where x.id = t.id;
  perform app.audit('tenant_offboarding.reinstated', 'tenant:' || t.id::text, v_reason, t.id, t.org_id,
    jsonb_build_object('status', 'suspended'), jsonb_build_object('status', 'active'));
  return 'active';
end $$;

create or replace function public.staff_tenant_export(p_tenant uuid) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare t public.tenants; v_out jsonb; v_readers int; v_titles int;
begin
  t := app.tenant_offboarding_target(p_tenant);
  select jsonb_build_object(
    'format', 'akana.tenant_export', 'version', 1, 'exported_at', now(),
    'tenant', jsonb_build_object('id', t.id, 'slug', t.slug, 'name', t.name, 'status', t.status,
      'organisation', (select o.display_name from public.organisations o where o.id = t.org_id)),
    'domains', coalesce((select jsonb_agg(jsonb_build_object('host', d.host, 'verified_at', d.verified_at) order by d.host)
                           from public.tenant_domains d where d.tenant_id = t.id), '[]'::jsonb),
    'catalogue', coalesce((select jsonb_agg(jsonb_build_object('code', w.code, 'title', w.title, 'visible', l.visible,
                                   'featured', l.featured, 'sort', l.sort) order by l.sort, w.code)
                             from public.tenant_listings l join public.workbooks w on w.id = l.workbook_id
                            where l.tenant_id = t.id), '[]'::jsonb),
    'readers', coalesce((select jsonb_agg(jsonb_build_object('email', u.email, 'role', m.role, 'joined_at', m.joined_at)
                                  order by m.joined_at, u.email)
                           from public.tenant_members m join auth.users u on u.id = m.user_id
                          where m.tenant_id = t.id), '[]'::jsonb))
    into v_out;
  v_readers := jsonb_array_length(v_out -> 'readers');
  v_titles := jsonb_array_length(v_out -> 'catalogue');
  perform app.audit('tenant_offboarding.exported', 'tenant:' || t.id::text, null, t.id, t.org_id, null,
    jsonb_build_object('readers', v_readers, 'titles', v_titles));
  return v_out;
end $$;

create or replace function public.staff_tenant_remove(p_tenant uuid, p_slug text, p_reason text) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  t public.tenants;
  v_reason text := app.offboarding_reason(p_reason);
  v_suspended_at timestamptz;
  n_domains int; n_listings int; n_members int; n_codes int; n_sessions int;
  v_out jsonb;
begin
  t := app.tenant_offboarding_target(p_tenant);
  if p_slug is distinct from t.slug then
    raise exception 'type the tenant''s slug to confirm' using errcode = 'check_violation';
  end if;
  if t.status <> 'suspended' then
    raise exception 'suspend the tenant first' using errcode = 'object_not_in_prerequisite_state';
  end if;
  select max(a.at) into v_suspended_at from public.audit_log a
   where a.action = 'tenant_offboarding.suspended' and a.target = 'tenant:' || t.id::text;
  if v_suspended_at is null or not exists (
       select 1 from public.audit_log a
        where a.action = 'tenant_offboarding.exported' and a.target = 'tenant:' || t.id::text and a.at >= v_suspended_at) then
    raise exception 'export the tenant for its owner after suspending it' using errcode = 'object_not_in_prerequisite_state';
  end if;

  perform app.revoke_tenant_sessions(t.id, null, 'tenant removed');
  delete from public.tenant_browser_sessions b where b.tenant_id = t.id;
  delete from public.tenant_session_scopes s where s.tenant_id = t.id;
  get diagnostics n_sessions = row_count;
  delete from public.tenant_sign_in_codes c where c.tenant_id = t.id;
  get diagnostics n_codes = row_count;
  delete from public.tenant_domains d where d.tenant_id = t.id;
  get diagnostics n_domains = row_count;
  delete from public.tenant_listings l where l.tenant_id = t.id;
  get diagnostics n_listings = row_count;
  delete from public.tenant_members m where m.tenant_id = t.id;
  get diagnostics n_members = row_count;
  update public.tenants x set status = 'closed' where x.id = t.id;

  v_out := jsonb_build_object('domains', n_domains, 'listings', n_listings, 'members', n_members,
    'sign_in_codes', n_codes, 'sessions', n_sessions, 'status', 'closed');
  perform app.audit('tenant_offboarding.removed', 'tenant:' || t.id::text, v_reason, t.id, t.org_id,
    jsonb_build_object('status', 'suspended'), v_out);
  return v_out;
end $$;

revoke execute on function public.staff_tenant_suspend(uuid, text), public.staff_tenant_reinstate(uuid, text),
  public.staff_tenant_export(uuid), public.staff_tenant_remove(uuid, text, text) from public, anon, service_role;
grant execute on function public.staff_tenant_suspend(uuid, text), public.staff_tenant_reinstate(uuid, text),
  public.staff_tenant_export(uuid), public.staff_tenant_remove(uuid, text, text) to authenticated;
revoke execute on function app.offboarding_reason(text) from public, anon, authenticated;
