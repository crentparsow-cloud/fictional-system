-- 0091 Governance and safety (build round 3 part B, agent G, 12 December 2026).
--
-- 1. Retention for the two record tables round 3 added.
--      subscription_payment_acks (0087) hangs off a checkout consent. It is
--        kept as long as the consent: while the account exists, then 72
--        months after the account is deleted (consent_records_after_deletion,
--        0080). The prune now removes it in its own step, so the count shows.
--      org_terms_acceptances (0089) is a contract record. It is kept while
--        the organisation exists, then 72 months after the organisation is
--        deleted. An order that never completed (no organisation was made)
--        is kept while the account that accepted exists, then 72 months after
--        it is deleted. erased_at marks the start of that period and is set
--        only by the guard trigger, when the foreign key goes null.
--    app.prune_retention is as 0088 with these steps added, plus the two
--    moderation tables of section 2 (72 months).
-- 2. Online safety moderation (docs/compliance/online-safety-assessment.md,
--    docs/compliance/moderation-procedure.md).
--      public.account_restrictions: a suspended account, or one feature
--        stopped for one sender (gift messages, check-in notes, or replies
--        from one check-in partner). Enforced in the database by triggers on
--        the tables those features write.
--      public.moderation_actions: the log of every removal, stop, suspension
--        and restore, with the reason given to the person and the staff note.
--      Staff functions, each with a role check, a reason and an audit row:
--        staff_moderation_find, staff_remove_message, staff_restrict,
--        staff_lift_restriction, and moderation_notified (service role, to
--        record the email). Suspending also deletes the account's sign-in
--        sessions, so no new token can be had from them; the server bans the
--        account in Supabase Auth as well.
--      Report references for the three pages that show one person's words
--        to another: gift_report_ref (claim page) and certificate_report_ref.
--        Replies carry their own id on the You page.
--      The contact form takes a new topic, online_safety.
-- 3. The licence end email (0089 left staff to tell the author). The sweep
--    route reads public.licence_end_notices and emails the owners of the
--    licensee organisation, once each, claimed in public.email_claims.
-- 4. Accepting a new version of the organisation terms. An owner of the
--    organisation accepts the pair in force from the console. The row is
--    written like the first acceptance, with context 'console'.
--
-- Error codes: AKM01 not allowed, AKM02 a field failed validation, AKM04
-- not found, AKM05 the target cannot be acted on, AKX24 gift messages are
-- stopped for this account, AKP03 check-in notes or replies are stopped.
-- AKT01 to AKT03 as 0089.
--
-- Safe to run twice. Depends on 0087, 0088 and 0089.

-- ---------------------------------------------------------------------------
-- 1. Retention
-- ---------------------------------------------------------------------------
update public.retention_periods
   set note = 'Terms acceptances, checkout consents and the payment acknowledgements tied to them, from the date the account was deleted. Privacy notice section 8.',
       updated_at = now()
 where key = 'consent_records_after_deletion'
   and note is distinct from 'Terms acceptances, checkout consents and the payment acknowledgements tied to them, from the date the account was deleted. Privacy notice section 8.';

insert into public.retention_periods (key, months, days, note) values
  ('org_terms_records', 72, null, 'Organisation terms and DPA acceptances, from the date the organisation was deleted, or for an order never completed, from the date the account that accepted was deleted.'),
  ('moderation_records', 72, null, 'Online safety actions, from the date of the action, and lifted restrictions, from the date lifted. Active restrictions are kept while they last.'),
  ('subscription_notice_claims', 72, null, 'The send record (email_claims) of each subscription notice: reminders, cooling-off notices and cancellation confirmations. Kept as proof the notice was given (DMCC Act burden of proof). Other email claims follow email_claims.')
on conflict (key) do nothing;

-- Review 3 (R3-03): the dedupe keys of the subscription notices, which are
-- the record that a notice went. Kept for subscription_notice_claims, not
-- the 13 months of other claims. Keep in step with
-- apps/web/lib/membership-schedule.ts and lib/org-billing-mail.ts.
create or replace function app.is_subscription_notice_claim(p_key text) returns boolean
language sql immutable set search_path = '' as $$
  select p_key ~ '^(renewal_early|renewal_notice|trial_reminder|cooling_off_notice|discount_ending|membership_terms_reminder|org_terms_reminder|cancellation):'
$$;
revoke execute on function app.is_subscription_notice_claim(text) from public, anon, authenticated;

alter table public.org_terms_acceptances add column if not exists erased_at timestamptz;
create index if not exists org_terms_acceptances_erased_idx on public.org_terms_acceptances(erased_at) where erased_at is not null;

-- Rows already cut loose before this migration start their period now. The
-- 0089 guard does not look at erased_at, and on a second run nothing matches.
update public.org_terms_acceptances
   set erased_at = now()
 where erased_at is null and org_id is null and (user_id is null or attached_at is not null);

-- As 0089, plus erased_at: nobody may write it, the trigger stamps it when
-- the organisation goes, or when the account goes from a row that never had
-- an organisation; and a delete is allowed only once the retention period
-- after that stamp has passed and no legal hold is open.
create or replace function app.org_terms_acceptances_guard() returns trigger
language plpgsql set search_path = '' as $$
declare p interval;
begin
  if tg_op = 'DELETE' then
    p := app.retention_interval('org_terms_records');
    if old.erased_at is not null and p is not null and old.erased_at < now() - p and not app.legal_hold_active() then
      return old;
    end if;
    raise exception 'org_terms_acceptances is append only' using errcode = 'insufficient_privilege';
  end if;
  if (new.id, new.org_name, new.plan, new.terms_doc, new.terms_version, new.dpa_doc, new.dpa_version, new.context, new.note, new.accepted_at)
     is distinct from (old.id, old.org_name, old.plan, old.terms_doc, old.terms_version, old.dpa_doc, old.dpa_version, old.context, old.note, old.accepted_at)
     or (new.user_id is distinct from old.user_id and new.user_id is not null)
     or (new.recorded_by is distinct from old.recorded_by and new.recorded_by is not null)
     or (old.stripe_checkout_session_id is not null and new.stripe_checkout_session_id is distinct from old.stripe_checkout_session_id)
     or (old.linked_at is not null and new.linked_at is distinct from old.linked_at)
     or (old.attached_at is not null and new.attached_at is distinct from old.attached_at)
     or (new.org_id is distinct from old.org_id and new.org_id is not null and (old.org_id is not null or new.attached_at is null))
     or new.erased_at is distinct from old.erased_at then
    raise exception 'org_terms_acceptances is append only' using errcode = 'insufficient_privilege';
  end if;
  if old.erased_at is null and new.org_id is null
     and (old.org_id is not null or (old.user_id is not null and new.user_id is null and old.attached_at is null)) then
    new.erased_at := now();
  end if;
  return new;
end $$;
revoke execute on function app.org_terms_acceptances_guard() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 2. Online safety moderation
-- ---------------------------------------------------------------------------
-- The reasons a person is told, from reader terms sections 12 and 13. The
-- staff note is never sent.
create or replace function app.moderation_reason_ok(p text) returns boolean
language sql immutable set search_path = '' as $$
  select p in ('unlawful', 'sexual_hateful', 'private_info', 'spam', 'acceptable_use')
$$;

create table if not exists public.account_restrictions (
  id          bigint generated always as identity primary key,
  user_id     uuid references auth.users(id) on delete cascade,
  partner_id  uuid references public.partners(id) on delete cascade,
  feature     text not null check (feature in ('account', 'gift_message', 'partner_note', 'partner_reply')),
  reason_code text not null check (app.moderation_reason_ok(reason_code)),
  note        text not null check (char_length(note) between 5 and 500 and note !~ '[<>[:cntrl:]]'),
  started_by  uuid references auth.users(id) on delete set null,
  started_at  timestamptz not null default now(),
  lifted_by   uuid references auth.users(id) on delete set null,
  lifted_at   timestamptz,
  lift_note   text check (lift_note is null or (char_length(lift_note) between 5 and 500 and lift_note !~ '[<>[:cntrl:]]')),
  constraint account_restrictions_subject check (
    (feature = 'partner_reply' and partner_id is not null and user_id is null)
    or (feature <> 'partner_reply' and user_id is not null and partner_id is null)),
  constraint account_restrictions_lifted check ((lifted_at is null) = (lift_note is null))
);
create unique index if not exists account_restrictions_user_active on public.account_restrictions(user_id, feature)
  where lifted_at is null and user_id is not null;
create unique index if not exists account_restrictions_partner_active on public.account_restrictions(partner_id, feature)
  where lifted_at is null and partner_id is not null;
create index if not exists account_restrictions_lifted_idx on public.account_restrictions(lifted_at) where lifted_at is not null;

create table if not exists public.moderation_actions (
  id                 bigint generated always as identity primary key,
  action             text not null check (action in ('message_removed', 'restricted', 'lifted')),
  subject            text not null check (subject in ('gift_message', 'partner_note', 'partner_reply', 'certificate_link', 'account')),
  user_id            uuid references auth.users(id) on delete set null,
  partner_id         uuid references public.partners(id) on delete set null,
  ref                text check (ref is null or ref ~ '^[a-z_]{1,20}:[0-9a-f-]{1,40}$'),
  restriction_id     bigint references public.account_restrictions(id) on delete set null,
  reason_code        text check (reason_code is null or app.moderation_reason_ok(reason_code)),
  note               text not null check (char_length(note) between 5 and 500 and note !~ '[<>[:cntrl:]]'),
  support_message_id uuid references public.support_messages(id) on delete set null,
  staff_id           uuid references auth.users(id) on delete set null,
  at                 timestamptz not null default now(),
  notified_at        timestamptz,
  constraint moderation_actions_reason check (action = 'lifted' or reason_code is not null)
);
create index if not exists moderation_actions_at_idx on public.moderation_actions(at desc);
create index if not exists moderation_actions_user_idx on public.moderation_actions(user_id, at desc);

-- Append only, except the one stamp that the email went, and keys going null.
create or replace function app.moderation_actions_guard() returns trigger
language plpgsql set search_path = '' as $$
begin
  if (new.id, new.action, new.subject, new.ref, new.reason_code, new.note, new.at)
     is distinct from (old.id, old.action, old.subject, old.ref, old.reason_code, old.note, old.at)
     or (new.user_id is distinct from old.user_id and new.user_id is not null)
     or (new.partner_id is distinct from old.partner_id and new.partner_id is not null)
     or (new.restriction_id is distinct from old.restriction_id and new.restriction_id is not null)
     or (new.support_message_id is distinct from old.support_message_id and new.support_message_id is not null)
     or (new.staff_id is distinct from old.staff_id and new.staff_id is not null)
     or (old.notified_at is not null and new.notified_at is distinct from old.notified_at) then
    raise exception 'moderation_actions is append only' using errcode = 'insufficient_privilege';
  end if;
  return new;
end $$;
revoke execute on function app.moderation_actions_guard() from public, anon, authenticated;
drop trigger if exists moderation_actions_guard on public.moderation_actions;
create trigger moderation_actions_guard before update on public.moderation_actions
  for each row execute function app.moderation_actions_guard();

alter table public.account_restrictions enable row level security;
alter table public.moderation_actions enable row level security;
revoke all on public.account_restrictions, public.moderation_actions from public, anon, authenticated;
grant select on public.account_restrictions, public.moderation_actions to authenticated;
grant select on public.account_restrictions, public.moderation_actions to service_role;
drop policy if exists account_restrictions_staff_read on public.account_restrictions;
create policy account_restrictions_staff_read on public.account_restrictions for select to authenticated
  using ((select app.is_platform(array['owner', 'editor', 'support'])));
drop policy if exists moderation_actions_staff_read on public.moderation_actions;
create policy moderation_actions_staff_read on public.moderation_actions for select to authenticated
  using ((select app.is_platform(array['owner', 'editor', 'support'])));

-- Is this feature stopped for this account? A suspended account counts as
-- stopped for every feature.
create or replace function app.feature_stopped(p_user uuid, p_feature text) returns boolean
language sql stable security definer set search_path = '' as $$
  select p_user is not null and exists (
    select 1 from public.account_restrictions r
     where r.user_id = p_user and r.lifted_at is null and r.feature in ('account', p_feature))
$$;
revoke execute on function app.feature_stopped(uuid, text) from public, anon, authenticated;

-- Enforcement. Gift messages: on the row the gift checkout writes.
create or replace function app.guard_gift_message_stopped() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.message is not null and (tg_op = 'INSERT' or new.message is distinct from old.message)
     and app.feature_stopped(new.buyer_id, 'gift_message') then
    raise exception 'gift messages are switched off for this account' using errcode = 'AKX24';
  end if;
  return new;
end $$;
revoke execute on function app.guard_gift_message_stopped() from public, anon, authenticated;
drop trigger if exists gift_memberships_message_stopped on public.gift_memberships;
create trigger gift_memberships_message_stopped before insert or update of message on public.gift_memberships
  for each row execute function app.guard_gift_message_stopped();

-- Check-in notes: on the partner row the reader's settings write.
create or replace function app.guard_partner_note_stopped() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.note is not null and (tg_op = 'INSERT' or new.note is distinct from old.note)
     and app.feature_stopped(new.user_id, 'partner_note') then
    raise exception 'check-in notes are switched off for this account' using errcode = 'AKP03';
  end if;
  return new;
end $$;
revoke execute on function app.guard_partner_note_stopped() from public, anon, authenticated;
drop trigger if exists partners_note_stopped on public.partners;
create trigger partners_note_stopped before insert or update of note on public.partners
  for each row execute function app.guard_partner_note_stopped();

-- Replies: from one partner, who has no account.
create or replace function app.guard_partner_reply_stopped() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from public.account_restrictions r
              where r.partner_id = new.partner_id and r.feature = 'partner_reply' and r.lifted_at is null) then
    raise exception 'replies are switched off for this partner' using errcode = 'AKP03';
  end if;
  return new;
end $$;
revoke execute on function app.guard_partner_reply_stopped() from public, anon, authenticated;
drop trigger if exists partner_replies_stopped on public.partner_replies;
create trigger partner_replies_stopped before insert on public.partner_replies
  for each row execute function app.guard_partner_reply_stopped();

-- The contact form's new topic, for a report about a message or a link.
alter table public.support_messages drop constraint if exists support_messages_topic_check;
alter table public.support_messages add constraint support_messages_topic_check
  check (topic in ('refund','access','deletion','payout','worried','other','safeguarding','data_protection','online_safety'));

-- As 0080, with online_safety.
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
  if p_topic is null or p_topic not in ('refund','access','deletion','payout','worried','other','data_protection','online_safety') then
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

-- Report references. Holding the claim link (or the certificate link) is
-- what lets someone see the words, so it is enough to get the reference.
-- The reference names a row id only. Service role only: the page asks on
-- the server, so no new function is open to signed-out callers.
create or replace function public.gift_report_ref(p_token text) returns text
language plpgsql stable security definer set search_path = '' as $$
begin
  if not app.is_service_role() then
    raise exception 'only the service role reads a gift reference' using errcode = 'insufficient_privilege';
  end if;
  return (select 'gift:' || g.id::text
            from public.gift_memberships g
           where p_token is not null and char_length(p_token) >= 32
             and (g.claim_token_hash = app.sha256_hex(p_token) or g.claim_token_hash_alt = app.sha256_hex(p_token))
             and g.status in ('paid', 'claimed') and g.message is not null
           limit 1);
end $$;
revoke execute on function public.gift_report_ref(text) from public, anon, authenticated;
grant execute on function public.gift_report_ref(text) to service_role;

create or replace function public.certificate_report_ref(p_hash text) returns text
language plpgsql stable security definer set search_path = '' as $$
begin
  if not app.is_service_role() then
    raise exception 'only the service role reads a shared certificate' using errcode = 'insufficient_privilege';
  end if;
  return (select 'certificate:' || c.id::text from public.certificates c
           where p_hash ~ '^[0-9a-f]{64}$' and c.share_hash = p_hash limit 1);
end $$;
revoke execute on function public.certificate_report_ref(text) from public, anon, authenticated;
grant execute on function public.certificate_report_ref(text) to service_role;

-- Who may do what. Support, editors and owners read reports, remove messages
-- and stop a feature. Suspending or restoring a whole account is for owners
-- and editors. Every platform role counts only on a second-factor session (0074).
create or replace function app.moderation_staff() returns boolean
language sql stable security definer set search_path = '' as $$ select app.is_platform(array['owner', 'editor', 'support']) $$;
create or replace function app.moderation_suspender() returns boolean
language sql stable security definer set search_path = '' as $$ select app.is_platform(array['owner', 'editor']) $$;
revoke execute on function app.moderation_staff(), app.moderation_suspender() from public, anon;
grant execute on function app.moderation_staff(), app.moderation_suspender() to authenticated;

create or replace function app.moderation_note(p text) returns text
language sql immutable set search_path = '' as $$
  select case when x is not null and char_length(x) >= 5 and x !~ '[<>]' then x end
    from (select app.clean_text(p, 500) as x) s
$$;

-- What staff see for a report: the account and the messages it sent or got.
-- The query is the account's sign-in email, or a reference from a report
-- (gift:, reply:, certificate: and the row id). Never an answer: nothing
-- here reads a sealed field. Audited with the reason.
create or replace function app.staff_moderation_find(p_query text, p_reason text) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_q      text := lower(btrim(coalesce(p_query, '')));
  v_reason text := app.moderation_note(p_reason);
  v_user   uuid;
  v_id     uuid;
  v_kind   text;
  v_email  text;
  v_partner public.partners%rowtype;
  v_out    jsonb;
begin
  if not app.moderation_staff() then
    raise exception 'not allowed' using errcode = 'AKM01';
  end if;
  if v_reason is null then
    raise exception 'moderation_invalid: reason' using errcode = 'AKM02';
  end if;
  if v_q ~ '^(gift|reply|certificate):[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    v_kind := split_part(v_q, ':', 1);
    v_id := split_part(v_q, ':', 2)::uuid;
    if v_kind = 'gift' then
      select g.buyer_id into v_user from public.gift_memberships g where g.id = v_id;
    elsif v_kind = 'reply' then
      select p.user_id into v_user from public.partner_replies r join public.partners p on p.id = r.partner_id where r.id = v_id;
    else
      select c.user_id into v_user from public.certificates c where c.id = v_id;
    end if;
  elsif v_q ~ '^[^\s@]+@[^\s@]+\.[^\s@]+$' and char_length(v_q) <= 254 then
    select u.id into v_user from auth.users u where lower(u.email) = v_q;
  else
    raise exception 'moderation_invalid: query' using errcode = 'AKM02';
  end if;
  perform app.audit('moderation.lookup', coalesce('user:' || v_user::text, 'moderation:none'), v_reason, null, null, null,
    jsonb_build_object('by', case when v_kind is null then 'email' else v_kind end, 'found', v_user is not null));
  if v_user is null then
    return jsonb_build_object('found', false);
  end if;
  select u.email into v_email from auth.users u where u.id = v_user;
  select * into v_partner from public.partners p where p.user_id = v_user;
  v_out := jsonb_build_object(
    'found', true,
    'user_id', v_user,
    'email', v_email,
    'is_staff', exists (select 1 from public.platform_roles pr where pr.user_id = v_user),
    'gifts', coalesce((select jsonb_agg(jsonb_build_object('id', g.id, 'created_at', g.created_at, 'status', g.status, 'message', g.message) order by g.created_at desc)
                         from (select * from public.gift_memberships x where x.buyer_id = v_user and x.message is not null order by x.created_at desc limit 20) g), '[]'::jsonb),
    'partner', case when v_partner.id is null then null else jsonb_build_object('id', v_partner.id, 'status', v_partner.status, 'note', v_partner.note,
                 'partner_name', v_partner.partner_name) end,
    'replies', coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'created_at', r.created_at, 'body', r.body) order by r.created_at desc)
                           from (select * from public.partner_replies x where x.partner_id = v_partner.id order by x.created_at desc limit 20) r), '[]'::jsonb),
    'certificates', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'holder_name', c.holder_name, 'shared', c.share_hash is not null) order by c.created_at desc)
                                from (select * from public.certificates x where x.user_id = v_user and x.share_hash is not null order by x.created_at desc limit 20) c), '[]'::jsonb),
    'restrictions', coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'feature', r.feature, 'reason_code', r.reason_code, 'started_at', r.started_at) order by r.started_at desc)
                                from public.account_restrictions r
                               where r.lifted_at is null and (r.user_id = v_user or (v_partner.id is not null and r.partner_id = v_partner.id))), '[]'::jsonb),
    'actions', coalesce((select jsonb_agg(jsonb_build_object('id', a.id, 'action', a.action, 'subject', a.subject, 'reason_code', a.reason_code, 'at', a.at, 'notified', a.notified_at is not null) order by a.at desc)
                           from (select * from public.moderation_actions x
                                  where x.user_id = v_user or (v_partner.id is not null and x.partner_id = v_partner.id)
                                  order by x.at desc limit 20) a), '[]'::jsonb));
  return v_out;
end $$;

-- Remove one message or link. gift_message: the gift's message is cleared.
-- partner_note: the reader's note to their partner is cleared, so it does
-- not go out. partner_reply: the reply is deleted. certificate_link: the
-- shared link is turned off (the reader can turn on a new one unless staff
-- also act on the account). Returns who to tell: the sender.
create or replace function app.staff_remove_message(p_kind text, p_id uuid, p_reason_code text, p_note text, p_support uuid default null)
returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_note    text := app.moderation_note(p_note);
  v_user    uuid;
  v_partner uuid;
  v_action  bigint;
  v_found   boolean := false;
begin
  if not app.moderation_staff() then
    raise exception 'not allowed' using errcode = 'AKM01';
  end if;
  if p_kind is null or p_kind not in ('gift_message', 'partner_note', 'partner_reply', 'certificate_link') or p_id is null then
    raise exception 'moderation_invalid: kind' using errcode = 'AKM02';
  end if;
  if not coalesce(app.moderation_reason_ok(p_reason_code), false) then
    raise exception 'moderation_invalid: reason_code' using errcode = 'AKM02';
  end if;
  if v_note is null then
    raise exception 'moderation_invalid: note' using errcode = 'AKM02';
  end if;
  if p_support is not null and not exists (select 1 from public.support_messages s where s.id = p_support) then
    raise exception 'moderation_invalid: support' using errcode = 'AKM02';
  end if;

  -- Review 3 (R3-04): staff accounts are managed through platform roles, not
  -- here, as in staff_restrict. A reply's sender is a partner with no account.
  select case p_kind
           when 'gift_message' then (select g.buyer_id from public.gift_memberships g where g.id = p_id)
           when 'partner_note' then (select p.user_id from public.partners p where p.id = p_id)
           when 'certificate_link' then (select c.user_id from public.certificates c where c.id = p_id)
         end into v_user;
  if v_user is not null and exists (select 1 from public.platform_roles pr where pr.user_id = v_user) then
    raise exception 'this is a staff account' using errcode = 'AKM05';
  end if;
  v_user := null;

  if p_kind = 'gift_message' then
    update public.gift_memberships g set message = null where g.id = p_id and g.message is not null returning g.buyer_id into v_user;
    v_found := found;
  elsif p_kind = 'partner_note' then
    update public.partners p set note = null, note_updated_at = now(), note_sent_at = null
     where p.id = p_id and p.note is not null returning p.user_id, p.id into v_user, v_partner;
    v_found := found;
  elsif p_kind = 'partner_reply' then
    delete from public.partner_replies r where r.id = p_id returning r.partner_id into v_partner;
    v_found := found;
  else
    update public.certificates c set share_hash = null where c.id = p_id and c.share_hash is not null returning c.user_id into v_user;
    v_found := found;
  end if;
  if not v_found then
    raise exception 'nothing to remove' using errcode = 'AKM04';
  end if;

  insert into public.moderation_actions (action, subject, user_id, partner_id, ref, reason_code, note, support_message_id, staff_id)
  values ('message_removed', p_kind, v_user, v_partner,
          case p_kind when 'gift_message' then 'gift:' when 'partner_note' then 'partner:' when 'partner_reply' then 'reply:' else 'certificate:' end || p_id::text,
          p_reason_code, v_note, p_support, app.uid())
  returning id into v_action;
  perform app.audit('moderation.message_removed', 'moderation_action:' || v_action::text, v_note, null, null, null,
    jsonb_build_object('kind', p_kind, 'reason_code', p_reason_code));
  -- The sender is told: the buyer, the reader, or for a reply the partner.
  return jsonb_build_object('action_id', v_action,
    'notify_user', case when p_kind <> 'partner_reply' then v_user end,
    'notify_partner', case when p_kind = 'partner_reply' then v_partner end);
end $$;

-- Suspend an account, or stop one feature for one sender. Suspending ends
-- the account's sessions here; the server also bans it in Supabase Auth.
-- A second call for the same thing returns the restriction in place.
create or replace function app.staff_restrict(p_feature text, p_target uuid, p_reason_code text, p_note text, p_support uuid default null)
returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_note     text := app.moderation_note(p_note);
  v_user     uuid;
  v_partner  uuid;
  v_existing bigint;
  v_id       bigint;
  v_action   bigint;
  v_ended    boolean := true;
begin
  if not app.moderation_staff() then
    raise exception 'not allowed' using errcode = 'AKM01';
  end if;
  if p_feature is null or p_feature not in ('account', 'gift_message', 'partner_note', 'partner_reply') or p_target is null then
    raise exception 'moderation_invalid: feature' using errcode = 'AKM02';
  end if;
  if p_feature = 'account' and not app.moderation_suspender() then
    raise exception 'only platform owners and editors suspend an account' using errcode = 'AKM01';
  end if;
  if not coalesce(app.moderation_reason_ok(p_reason_code), false) then
    raise exception 'moderation_invalid: reason_code' using errcode = 'AKM02';
  end if;
  if v_note is null then
    raise exception 'moderation_invalid: note' using errcode = 'AKM02';
  end if;
  if p_support is not null and not exists (select 1 from public.support_messages s where s.id = p_support) then
    raise exception 'moderation_invalid: support' using errcode = 'AKM02';
  end if;

  if p_feature = 'partner_reply' then
    select p.id into v_partner from public.partners p where p.id = p_target;
    if v_partner is null then
      raise exception 'no such partner' using errcode = 'AKM04';
    end if;
    select r.id into v_existing from public.account_restrictions r
     where r.partner_id = v_partner and r.feature = p_feature and r.lifted_at is null;
  else
    select u.id into v_user from auth.users u where u.id = p_target;
    if v_user is null then
      raise exception 'no such account' using errcode = 'AKM04';
    end if;
    -- Staff accounts are managed through platform roles, not here.
    if exists (select 1 from public.platform_roles pr where pr.user_id = v_user) then
      raise exception 'this is a staff account' using errcode = 'AKM05';
    end if;
    select r.id into v_existing from public.account_restrictions r
     where r.user_id = v_user and r.feature = p_feature and r.lifted_at is null;
  end if;
  if v_existing is not null then
    return jsonb_build_object('restriction_id', v_existing, 'already', true, 'notify_user', v_user, 'notify_partner', v_partner);
  end if;

  insert into public.account_restrictions (user_id, partner_id, feature, reason_code, note, started_by)
  values (v_user, v_partner, p_feature, p_reason_code, v_note, app.uid())
  returning id into v_id;

  if p_feature = 'account' then
    begin
      delete from auth.sessions s where s.user_id = v_user;
    exception when others then
      v_ended := false;
    end;
  end if;

  insert into public.moderation_actions (action, subject, user_id, partner_id, restriction_id, reason_code, note, support_message_id, staff_id)
  values ('restricted', p_feature, v_user, v_partner, v_id, p_reason_code, v_note, p_support, app.uid())
  returning id into v_action;
  perform app.audit('moderation.restricted', 'moderation_action:' || v_action::text, v_note, null, null, null,
    jsonb_build_object('feature', p_feature, 'reason_code', p_reason_code, 'restriction', v_id, 'sessions_ended', v_ended));
  return jsonb_build_object('restriction_id', v_id, 'action_id', v_action, 'already', false,
    'notify_user', v_user, 'notify_partner', v_partner, 'sessions_ended', v_ended);
end $$;

-- Restore: lift a suspension or a stopped feature, with a note.
create or replace function app.staff_lift_restriction(p_restriction bigint, p_note text) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_note   text := app.moderation_note(p_note);
  r        public.account_restrictions%rowtype;
  v_action bigint;
begin
  if not app.moderation_staff() then
    raise exception 'not allowed' using errcode = 'AKM01';
  end if;
  if v_note is null then
    raise exception 'moderation_invalid: note' using errcode = 'AKM02';
  end if;
  select * into r from public.account_restrictions x where x.id = p_restriction for update;
  if not found or r.lifted_at is not null then
    raise exception 'no restriction in place' using errcode = 'AKM04';
  end if;
  if r.feature = 'account' and not app.moderation_suspender() then
    raise exception 'only platform owners and editors restore an account' using errcode = 'AKM01';
  end if;
  update public.account_restrictions x set lifted_at = now(), lifted_by = app.uid(), lift_note = v_note where x.id = r.id;
  insert into public.moderation_actions (action, subject, user_id, partner_id, restriction_id, note, staff_id)
  values ('lifted', r.feature, r.user_id, r.partner_id, r.id, v_note, app.uid())
  returning id into v_action;
  perform app.audit('moderation.lifted', 'moderation_action:' || v_action::text, v_note, null, null, null,
    jsonb_build_object('feature', r.feature, 'restriction', r.id));
  return jsonb_build_object('action_id', v_action, 'feature', r.feature, 'notify_user', r.user_id, 'notify_partner', r.partner_id);
end $$;

-- The server records that the person was told. Service role only.
create or replace function public.moderation_notified(p_action bigint) returns boolean
language plpgsql volatile security definer set search_path = '' as $$
declare n int;
begin
  if not app.is_service_role() then
    raise exception 'only the service role records the email' using errcode = 'insufficient_privilege';
  end if;
  update public.moderation_actions a set notified_at = now() where a.id = p_action and a.notified_at is null;
  get diagnostics n = row_count;
  return n = 1;
end $$;

-- What a moderation email needs about a partner: their name and address.
-- Service role only.
create or replace function public.moderation_partner_contact(p_partner uuid)
returns table (partner_email text, partner_name text)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not app.is_service_role() then
    raise exception 'only the service role reads a partner address' using errcode = 'insufficient_privilege';
  end if;
  return query select p.partner_email, p.partner_name from public.partners p where p.id = p_partner;
end $$;

-- Wrappers. Security invoker: the app functions do the checks.
create or replace function public.staff_moderation_find(p_query text, p_reason text) returns jsonb
language sql volatile security invoker set search_path = '' as $$ select app.staff_moderation_find(p_query, p_reason) $$;
create or replace function public.staff_remove_message(p_kind text, p_id uuid, p_reason_code text, p_note text, p_support uuid default null) returns jsonb
language sql volatile security invoker set search_path = '' as $$ select app.staff_remove_message(p_kind, p_id, p_reason_code, p_note, p_support) $$;
create or replace function public.staff_restrict(p_feature text, p_target uuid, p_reason_code text, p_note text, p_support uuid default null) returns jsonb
language sql volatile security invoker set search_path = '' as $$ select app.staff_restrict(p_feature, p_target, p_reason_code, p_note, p_support) $$;
create or replace function public.staff_lift_restriction(p_restriction bigint, p_note text) returns jsonb
language sql volatile security invoker set search_path = '' as $$ select app.staff_lift_restriction(p_restriction, p_note) $$;

revoke execute on function app.moderation_reason_ok(text), app.moderation_note(text) from public, anon;
grant execute on function app.moderation_reason_ok(text), app.moderation_note(text) to authenticated, service_role;
revoke execute on function
  app.staff_moderation_find(text, text), app.staff_remove_message(text, uuid, text, text, uuid),
  app.staff_restrict(text, uuid, text, text, uuid), app.staff_lift_restriction(bigint, text),
  public.staff_moderation_find(text, text), public.staff_remove_message(text, uuid, text, text, uuid),
  public.staff_restrict(text, uuid, text, text, uuid), public.staff_lift_restriction(bigint, text)
  from public, anon, service_role;
grant execute on function
  app.staff_moderation_find(text, text), app.staff_remove_message(text, uuid, text, text, uuid),
  app.staff_restrict(text, uuid, text, text, uuid), app.staff_lift_restriction(bigint, text),
  public.staff_moderation_find(text, text), public.staff_remove_message(text, uuid, text, text, uuid),
  public.staff_restrict(text, uuid, text, text, uuid), public.staff_lift_restriction(bigint, text)
  to authenticated;
revoke execute on function public.moderation_notified(bigint), public.moderation_partner_contact(uuid) from public, anon, authenticated;
grant execute on function public.moderation_notified(bigint), public.moderation_partner_contact(uuid) to service_role;

-- ---------------------------------------------------------------------------
-- 3. Licence end email to the licensee organisation's owners
-- ---------------------------------------------------------------------------
-- Licences that ended in the last 14 days, once per owner. The route claims
-- licence_ended:<licence>:<user> in public.email_claims before each send, so
-- each owner gets one email and a failed send is tried again on the next
-- night. 14 days also covers a licence staff ended at once from admin.
-- Service role only.
create or replace function public.licence_end_notices()
returns table (licence_id uuid, licence_ref text, book_title text, ended_at timestamptz, end_party text,
               workbooks_off int, organisation_name text, user_id uuid, email text, display_name text)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not app.is_service_role() then
    raise exception 'only the service role reads licence end notices' using errcode = 'insufficient_privilege';
  end if;
  return query
  select l.id, l.ref, b.title, l.ended_at, coalesce(l.end_party, 'term'),
         (select count(*)::int from public.licence_offsale o where o.licence_id = l.id),
         o.display_name, m.user_id, u.email::text, p.display_name
    from public.licences l
    join public.books b on b.id = l.book_id
    join public.organisations o on o.id = l.org_id
    join public.org_members m on m.org_id = l.org_id and m.role = 'owner'
    join auth.users u on u.id = m.user_id
    left join public.profiles p on p.user_id = m.user_id
   where l.status = 'ended' and l.ended_at is not null and l.ended_at > now() - interval '14 days'
     and u.email is not null
   order by l.ended_at, l.id, m.user_id
   limit 500;
end $$;
revoke execute on function public.licence_end_notices() from public, anon, authenticated;
grant execute on function public.licence_end_notices() to service_role;

-- ---------------------------------------------------------------------------
-- 4. Accepting a new version of the organisation terms from the console
-- ---------------------------------------------------------------------------
alter table public.org_terms_acceptances drop constraint if exists org_terms_acceptances_context_check;
alter table public.org_terms_acceptances add constraint org_terms_acceptances_context_check
  check (context in ('checkout', 'written', 'console'));
alter table public.org_terms_acceptances drop constraint if exists org_terms_acceptances_written;
alter table public.org_terms_acceptances add constraint org_terms_acceptances_written
  check (context = 'checkout'
         or (context = 'written' and stripe_checkout_session_id is null and note is not null)
         or (context = 'console' and stripe_checkout_session_id is null));

-- An owner of the organisation accepts the pair in force, as shown on the
-- page. Recorded against the organisation, by the person, with the time.
create or replace function app.accept_org_terms_update(p_org uuid, p_terms_version text, p_dpa_version text) returns bigint
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_uid uuid := app.uid();
  o     public.organisations%rowtype;
  v_cur record;
  v_id  bigint;
begin
  if v_uid is null or p_org is null
     or not exists (select 1 from public.org_members m where m.org_id = p_org and m.user_id = v_uid and m.role = 'owner') then
    raise exception 'only an owner of the organisation accepts its terms' using errcode = 'AKT01';
  end if;
  select * into o from public.organisations x where x.id = p_org;
  if not found or o.kind = 'akana_house' then
    raise exception 'terms_invalid: org' using errcode = 'AKT03';
  end if;
  select * into v_cur from app.org_terms_current();
  if v_cur.terms_version is null or v_cur.dpa_version is null
     or p_terms_version is distinct from v_cur.terms_version or p_dpa_version is distinct from v_cur.dpa_version then
    raise exception 'these are not the organisation terms in force' using errcode = 'AKT02';
  end if;
  -- Already accepted: nothing new to record.
  select x.id into v_id from public.org_terms_acceptances x
   where x.org_id = p_org and x.terms_version = v_cur.terms_version and x.dpa_version = v_cur.dpa_version
   order by x.accepted_at desc limit 1;
  if v_id is not null then
    return v_id;
  end if;
  insert into public.org_terms_acceptances (user_id, org_id, org_name, plan, terms_version, dpa_version, context, attached_at)
  values (v_uid, o.id, left(regexp_replace(o.display_name, '[<>[:cntrl:]]', ' ', 'g'), 120), 'terms_update',
          v_cur.terms_version, v_cur.dpa_version, 'console', now())
  returning id into v_id;
  perform app.audit('org_terms.accepted', 'org_terms_acceptance:' || v_id::text, null, null, o.id, null,
    jsonb_build_object('terms_version', v_cur.terms_version, 'dpa_version', v_cur.dpa_version, 'context', 'console'));
  return v_id;
end $$;
create or replace function public.accept_org_terms_update(p_org uuid, p_terms_version text, p_dpa_version text) returns bigint
language sql volatile security invoker set search_path = '' as $$ select app.accept_org_terms_update(p_org, p_terms_version, p_dpa_version) $$;
revoke execute on function app.accept_org_terms_update(uuid, text, text), public.accept_org_terms_update(uuid, text, text) from public, anon, service_role;
grant execute on function app.accept_org_terms_update(uuid, text, text), public.accept_org_terms_update(uuid, text, text) to authenticated;

-- ---------------------------------------------------------------------------
-- 5. The retention prune: as 0088, plus payment acknowledgements,
-- organisation terms acceptances and the moderation records.
-- ---------------------------------------------------------------------------
create or replace function app.prune_retention() returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  p interval;
  n_leads int := 0; n_support int := 0; n_takedown int := 0; n_audit int := 0; n_roster int := 0;
  n_news int := 0; n_consent int := 0; n_events int := 0; n_files int := 0;
  n_partners int := 0; n_pending int := 0; n_invites int := 0; n_gifts int := 0; n_codes int := 0;
  n_claims int := 0; n_records int := 0; n_purchases int := 0; n_dp int := 0;
  n_acks int := 0; n_org_terms int := 0; n_moderation int := 0; n int;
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
      'purchases_anonymised', 0, 'data_protection_requests', 0,
      'payment_acknowledgements', 0, 'org_terms_records', 0, 'moderation_records', 0, 'legal_hold', true);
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
    -- Review 3 (R3-03): subscription notices are kept as proof for their own period.
    delete from public.email_claims
     where claimed_at < now() - p
       and (not app.is_subscription_notice_claim(dedupe_key)
            or claimed_at < now() - coalesce(app.retention_interval('subscription_notice_claims'), p));
    get diagnostics n_claims = row_count;
  end if;

  p := app.retention_interval('consent_records_after_deletion');
  if p is not null then
    -- 0091: a payment acknowledgement goes with its consent (it would go by
    -- cascade anyway); removed first so the count shows.
    delete from public.subscription_payment_acks k
     using public.checkout_consents c
     where c.id = k.checkout_consent_id and c.erased_at is not null and c.erased_at < now() - p;
    get diagnostics n_acks = row_count;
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

  -- 0091: organisation terms records, once the organisation (or, for an
  -- order never completed, the account) has been gone for the period. The
  -- guard trigger allows the delete only then.
  p := app.retention_interval('org_terms_records');
  if p is not null then
    delete from public.org_terms_acceptances where erased_at is not null and erased_at < now() - p;
    get diagnostics n_org_terms = row_count;
  end if;

  -- 0091: online safety records. Actions after the period; restrictions
  -- once lifted for the period. An active restriction is kept.
  p := app.retention_interval('moderation_records');
  if p is not null then
    delete from public.moderation_actions where at < now() - p;
    get diagnostics n = row_count; n_moderation := n_moderation + n;
    delete from public.account_restrictions where lifted_at is not null and lifted_at < now() - p;
    get diagnostics n = row_count; n_moderation := n_moderation + n;
  end if;

  v_out := jsonb_build_object('leads', n_leads, 'support_messages', n_support, 'takedown_notices_redacted', n_takedown,
    'audit_log', n_audit, 'org_roster_archive', n_roster, 'newsletter_unsubscribed', n_news,
    'consent_history', n_consent, 'email_webhook_events', n_events, 'storage_erasure_done', n_files,
    'partners_ended', n_partners, 'newsletter_unconfirmed', n_pending, 'invitations_expired', n_invites,
    'workbook_gifts_ended', n_gifts, 'tenant_sign_in_codes', n_codes, 'email_claims', n_claims, 'consent_records', n_records,
    'purchases_anonymised', n_purchases, 'data_protection_requests', n_dp,
    'payment_acknowledgements', n_acks, 'org_terms_records', n_org_terms, 'moderation_records', n_moderation);
  if n_leads + n_support + n_takedown + n_audit + n_roster + n_news + n_consent + n_partners + n_pending + n_invites
     + n_gifts + n_records + n_purchases + n_dp + n_acks + n_org_terms + n_moderation > 0 then
    perform app.audit('retention.pruned', 'retention', null, null, null, null, v_out);
  end if;
  return v_out;
end $$;
revoke execute on function app.prune_retention() from public, anon, authenticated;
grant execute on function app.prune_retention() to service_role;
