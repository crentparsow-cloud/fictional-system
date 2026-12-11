-- 0078 Close the doors: fixes from the second review (6 December 2026).
--
-- Each section names the finding it closes. Nothing earlier is edited.
--
-- Order. Production applies 0001 to 0072, 0074 to 0077, then 0073, then
-- this file. Staging applied 0001 to 0077 in number order. Either way every
-- object from 0001 to 0077 exists when this runs. Where 0073 and a later
-- file both touch something, this file redefines it outright, so the result
-- is the same in both orders.
--
--   1. AC-04  default privileges in public no longer grant to anon and authenticated
--   2. AS-02  wrong sign-in codes on the Akana site are counted per address and per IP
--   3. AC-07  clearing recovery codes needs a second-factor session
--   4. AC-01  only Akana staff set or undo public domain on a book
--   5. RT-01  a seat invitation can only be taken by the invited address
--   6. RT-02  a person the organisation removed cannot take a seat again with a join link
--   7. AC-02  tenant re-consent also reads consent_history; withdrawals backfilled
--   8. AC-05  anon and readers no longer read feature_flags.updated_by and reason
--   9. AC-06  an enrolment is finished only by its own progress; explore_signals has a minimum
--  10. AC-09  only the server's own DNS check can record a custom domain as verified
--
-- AC-10 (moving tenant_sign_in_codes, tenant_browser_sessions and
-- tenant_session_scopes out of public) is not done here. The tenant session
-- store reads tenant_browser_sessions through the Data API, which serves
-- public only, and other work in flight names the three tables in public.
-- They keep RLS on and every client grant revoked (0073).
--
-- New error codes:
--   AKO15  this seat invitation is for a different address
--   AKO16  the organisation removed this person from the licence; a join link cannot bring them back
--   AKD07  a pass can only come from the server's own DNS check

-- ===========================================================================
-- 1. AC-04. Default privileges.
-- ===========================================================================
-- Supabase grants anon and authenticated every privilege on tables,
-- sequences and functions created in public. Each migration here revokes
-- and grants by name, and 0074's sweep test looks for misses, but a table
-- added without its revoke was still open to the Data API until the sweep
-- ran. From here a new object in public starts with no client grant at all.
-- Objects that already exist keep the grants they were given. The defaults
-- of supabase_admin can only be changed by that role; where this migration
-- may not, it says so and carries on (objects made by migrations belong to
-- postgres).
alter default privileges in schema public revoke all on tables from anon, authenticated;
alter default privileges in schema public revoke all on sequences from anon, authenticated;
alter default privileges in schema public revoke all on functions from anon, authenticated;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'supabase_admin') and current_user <> 'supabase_admin' then
    begin
      execute 'alter default privileges for role supabase_admin in schema public revoke all on tables from anon, authenticated';
      execute 'alter default privileges for role supabase_admin in schema public revoke all on sequences from anon, authenticated';
      execute 'alter default privileges for role supabase_admin in schema public revoke all on functions from anon, authenticated';
    exception when insufficient_privilege then
      raise notice '0078: the defaults of supabase_admin were left as they are (not permitted from this role)';
    end;
  end if;
end $$;

-- ===========================================================================
-- 2. AS-02. Wrong sign-in codes on the Akana site.
-- ===========================================================================
-- The six to ten digit code in the sign-in email was checked by Supabase
-- alone. Supabase counts verify calls per IP, and every server-side verify
-- shares the host's IPs, so the app kept no count of its own. Now each try
-- is counted here first, by a salted hash of the address (never the address)
-- and, when the app knows it, a salted hash of the IP.
--
-- Per address: five tries per code, as on tenant hosts (0073). Sending a new
-- code opens a new window of five; the existing limit of five emails an hour
-- per address (signin_email, 0027) bounds that to 25 tries an hour. A window
-- older than an hour is stale (Supabase codes last an hour at most) and
-- starts again. The right code clears the count.
-- Per IP: the same 20 an hour as the existing sign-in limit per IP
-- (signin_ip, 0027), held as its own rule so it can be tuned apart.
-- Service role only. Over a limit the app gives the same answer as a wrong code.
insert into public.rate_limit_rules (bucket, max_hits, window_seconds, self_service) values
  ('signin_code_ip', 20, 3600, false)
on conflict (bucket) do nothing;

create table if not exists public.signin_code_tries (
  key_hash          text primary key check (key_hash ~ '^[0-9a-f]{64}$'),
  window_started_at timestamptz not null default now(),
  tries             smallint not null default 0 check (tries >= 0)
);
create index if not exists signin_code_tries_window_idx on public.signin_code_tries (window_started_at);
alter table public.signin_code_tries enable row level security;
revoke all on public.signin_code_tries from public, anon, authenticated;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'tenant_reader') then
    execute 'revoke all on public.signin_code_tries from tenant_reader';
  end if;
end $$;
grant select, insert, update, delete on public.signin_code_tries to service_role;

-- A new code was sent to this address: five fresh tries. Old rows go.
create or replace function public.signin_code_window(p_email_hash text) returns boolean
language plpgsql volatile security definer set search_path = '' as $$
begin
  if app.is_service_role() is not true then
    raise exception 'only the service role counts sign-in codes' using errcode = 'insufficient_privilege';
  end if;
  if p_email_hash is null or p_email_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'signin_code_invalid: key' using errcode = 'AKX02';
  end if;
  delete from public.signin_code_tries t where t.window_started_at < now() - interval '1 day';
  insert into public.signin_code_tries as t (key_hash, window_started_at, tries) values (p_email_hash, now(), 0)
  on conflict (key_hash) do update set window_started_at = now(), tries = 0;
  return true;
end $$;

-- One try. True when it may go to Supabase (and is counted), false when the
-- address has used its five tries for this code, or the IP its hourly limit.
-- A blocked try is not counted against the IP.
create or replace function public.signin_code_try(p_email_hash text, p_ip_hash text) returns boolean
language plpgsql volatile security definer set search_path = '' as $$
declare
  t public.signin_code_tries%rowtype;
begin
  if app.is_service_role() is not true then
    raise exception 'only the service role counts sign-in codes' using errcode = 'insufficient_privilege';
  end if;
  if p_email_hash is null or p_email_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'signin_code_invalid: key' using errcode = 'AKX02';
  end if;
  if p_ip_hash is not null and p_ip_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'signin_code_invalid: ip' using errcode = 'AKX02';
  end if;
  insert into public.signin_code_tries (key_hash) values (p_email_hash) on conflict (key_hash) do nothing;
  select * into t from public.signin_code_tries x where x.key_hash = p_email_hash for update;
  if t.window_started_at <= now() - interval '1 hour' then
    t.tries := 0;
    update public.signin_code_tries x set window_started_at = now(), tries = 0 where x.key_hash = p_email_hash;
  end if;
  if t.tries >= 5 then
    return false;
  end if;
  if p_ip_hash is not null and not app.rate_hit('signin_code_ip', p_ip_hash) then
    return false;
  end if;
  update public.signin_code_tries x set tries = x.tries + 1 where x.key_hash = p_email_hash;
  return true;
end $$;

-- The right code: the count for the address goes.
create or replace function public.signin_code_passed(p_email_hash text) returns boolean
language plpgsql volatile security definer set search_path = '' as $$
begin
  if app.is_service_role() is not true then
    raise exception 'only the service role counts sign-in codes' using errcode = 'insufficient_privilege';
  end if;
  delete from public.signin_code_tries t where t.key_hash = p_email_hash;
  return true;
end $$;

revoke execute on function public.signin_code_window(text), public.signin_code_try(text, text), public.signin_code_passed(text)
  from public, anon, authenticated;
grant execute on function public.signin_code_window(text), public.signin_code_try(text, text), public.signin_code_passed(text)
  to service_role;

-- ===========================================================================
-- 3. AC-07 (AS-03). Clearing recovery codes.
-- ===========================================================================
-- 0037 let any signed-in session clear the codes, including one that had
-- only passed the email code. Now the session must have passed the
-- authenticator just now (aal2), as issuing codes does. The one exception is
-- an account with no verified authenticator left: that is the recovery path,
-- where the server has just removed the factor after a recovery code was
-- spent, and the codes are of no further use to anyone.
create or replace function public.mfa_recovery_codes_clear() returns int
language plpgsql volatile security definer set search_path = '' as $$
declare v_n int;
begin
  if app.uid() is null then
    raise exception 'sign in first' using errcode = 'AKR01';
  end if;
  if not app.session_mfa_verified()
     and exists (select 1 from auth.mfa_factors f where f.user_id = app.uid() and f.status::text = 'verified') then
    raise exception 'verify with your authenticator app first' using errcode = 'AKR04';
  end if;
  delete from public.mfa_recovery_codes where user_id = app.uid();
  get diagnostics v_n = row_count;
  if v_n > 0 then
    perform app.audit('mfa_recovery.cleared', 'user:' || app.uid()::text, null, null, null, jsonb_build_object('count', v_n), null);
  end if;
  return v_n;
end $$;

-- ===========================================================================
-- 4. AC-01. books.rights_status.
-- ===========================================================================
-- A public domain book makes its workbooks licence exempt and allowed in the
-- membership (app.workbook_licence_exempt, app.licence_allows_membership).
-- That is Akana's call, not the publisher's. For anyone but Akana's editors
-- and owners, a new book asked to be public domain is stored as licensed, and
-- a change into or out of public domain is ignored. "I wrote it" and "we
-- hold the rights" stay the publisher's to choose: neither opens a gate.
-- This covers book_save and a direct update through the Data API alike.
-- The service role and migrations (no signed-in user) are not limited.
create or replace function app.guard_book_rights_status() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if app.uid() is null or app.studio_staff() then
    return new;
  end if;
  if tg_op = 'INSERT' then
    if new.rights_status = 'public_domain' then
      new.rights_status := 'licensed';
    end if;
  elsif new.rights_status is distinct from old.rights_status
        and (new.rights_status = 'public_domain' or old.rights_status = 'public_domain') then
    new.rights_status := old.rights_status;
  end if;
  return new;
end $$;
revoke execute on function app.guard_book_rights_status() from public, anon, authenticated;

drop trigger if exists books_rights_status_guard on public.books;
create trigger books_rights_status_guard before insert or update of rights_status on public.books
  for each row execute function app.guard_book_rights_status();

-- ===========================================================================
-- 5. RT-01. A seat invitation binds to the invited address.
-- ===========================================================================
-- org_invite_accept (0013) checks the caller's address against the
-- invitation; org_seat_claim (0024) did not, so anyone holding the link took
-- the seat and the roster still showed the invited address. The 0024 body is
-- kept as org_seat_claim_core, reached only through the check below.
alter function app.org_seat_claim(text, boolean) rename to org_seat_claim_core;
revoke execute on function app.org_seat_claim_core(text, boolean) from public, anon, authenticated;

create or replace function app.org_seat_claim(p_token_hash text, p_adult boolean)
returns table (seat_id uuid, org_id uuid, organisation_name text, already boolean)
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_uid  uuid := app.uid();
  v_mail text := app.caller_email();
  v_want text;
begin
  if v_uid is null then
    raise exception 'sign in first' using errcode = 'AKO01';
  end if;
  -- The core answers a malformed link or a missing 18 or over tick first, as before.
  if p_adult is true and p_token_hash is not null and p_token_hash ~ '^[0-9a-f]{64}$' then
    select i.email into v_want from public.org_seat_invitations i
     where i.token_hash = p_token_hash and i.accepted_at is null and i.declined_at is null
       and i.revoked_at is null and i.expires_at > now();
    if v_want is not null and (v_mail is null or v_mail <> lower(v_want)) then
      raise exception 'this invitation is for a different address' using errcode = 'AKO15';
    end if;
  end if;
  return query select * from app.org_seat_claim_core(p_token_hash, p_adult);
end $$;
revoke execute on function app.org_seat_claim(text, boolean) from public, anon;
grant execute on function app.org_seat_claim(text, boolean) to authenticated;

-- ===========================================================================
-- 6. RT-02. A removed member and the join link.
-- ===========================================================================
-- An organisation that releases someone's seat (or Akana staff on its
-- behalf) has removed them. The same live join link no longer gives them a
-- place on that licence. A seat invitation still can, so the organisation
-- decides. People who left by themselves may come back with the link.
alter function app.org_join_link_claim(text, boolean) rename to org_join_link_claim_core;
revoke execute on function app.org_join_link_claim_core(text, boolean) from public, anon, authenticated;

create or replace function app.org_join_link_claim(p_token_hash text, p_adult boolean)
returns table (seat_id uuid, org_id uuid, organisation_name text, already boolean)
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_uid uuid := app.uid();
  v_lic uuid;
begin
  if v_uid is null then
    raise exception 'sign in first' using errcode = 'AKO01';
  end if;
  if p_adult is true and p_token_hash is not null and p_token_hash ~ '^[0-9a-f]{64}$' then
    select k.licence_id into v_lic from public.org_join_links k where k.token_hash = p_token_hash;
    if v_lic is not null
       and not exists (select 1 from public.org_seats s where s.licence_id = v_lic and s.user_id = v_uid and s.released_at is null)
       and exists (select 1 from public.org_seats s where s.licence_id = v_lic and s.user_id = v_uid
                     and s.released_reason in ('released_by_organisation', 'released_by_staff')) then
      raise exception 'your organisation removed you from this licence' using errcode = 'AKO16';
    end if;
  end if;
  return query select * from app.org_join_link_claim_core(p_token_hash, p_adult);
end $$;
revoke execute on function app.org_join_link_claim(text, boolean) from public, anon;
grant execute on function app.org_join_link_claim(text, boolean) to authenticated;

-- ===========================================================================
-- 7. AC-02. Tenant re-consent and consent_history.
-- ===========================================================================
-- 0076 records every withdrawal in consent_history. 0073's table
-- health_consent_withdrawals only has withdrawals made after 0073 itself,
-- and on production 0073 went on after 0076. The withdrawals in between are
-- copied across here, and the tenant function reads both from now on.
insert into public.health_consent_withdrawals (user_id, withdrawn_at)
select h.user_id, max(h.at)
  from public.consent_history h
  join auth.users u on u.id = h.user_id
 where h.kind = 'health' and h.action = 'withdrawn' and h.user_id is not null
 group by h.user_id
on conflict (user_id) do nothing;

create or replace function public.tenant_reader_set_health_consent(p_version text) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := tenant_scope.uid();
  v_cur text;
begin
  if v_uid is null or tenant_scope.tenant() is null then
    raise exception 'tenant reader session required' using errcode = 'insufficient_privilege';
  end if;
  if app.account_read_only(v_uid) then
    raise exception 'read only while your account deletion is pending' using errcode = 'AKR01';
  end if;
  select c.value #>> '{}' into v_cur from public.app_config c where c.key = 'health_consent_version';
  if v_cur is null or p_version is distinct from v_cur then
    raise exception 'not the current consent version' using errcode = 'check_violation';
  end if;
  -- A reader who has ever withdrawn this consent gives it again on the Akana
  -- site only, whatever the account holds now (R2-1). Either record counts.
  if exists (select 1 from public.health_consent_withdrawals w where w.user_id = v_uid)
     or exists (select 1 from public.consent_history h where h.user_id = v_uid and h.kind = 'health' and h.action = 'withdrawn') then
    raise exception 'health consent was withdrawn: manage it on the Akana site' using errcode = 'AKH09';
  end if;
  insert into public.profiles (user_id, health_consent_at, health_consent_version) values (v_uid, now(), v_cur)
  on conflict (user_id) do update
    set health_consent_at = excluded.health_consent_at, health_consent_version = excluded.health_consent_version
    where public.profiles.health_consent_at is null or public.profiles.health_consent_version is distinct from v_cur;
  return true;
end $$;
revoke execute on function public.tenant_reader_set_health_consent(text) from public, anon, authenticated;
grant execute on function public.tenant_reader_set_health_consent(text) to tenant_reader;

-- ===========================================================================
-- 8. AC-05. feature_flags columns.
-- ===========================================================================
-- Flag values are not secret; who changed a flag and why are. Clients read
-- the value columns only. Staff read the reason through the function below.
revoke select on public.feature_flags from anon, authenticated;
grant select (key, scope, scope_id, enabled, rollout_percent, cohort, updated_at) on public.feature_flags to anon, authenticated;

create or replace function public.staff_feature_flags(p_keys text[])
returns table (key text, enabled boolean, rollout_percent smallint, reason text, updated_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not app.is_staff() then
    raise exception 'staff only' using errcode = 'insufficient_privilege';
  end if;
  return query
    select f.key, f.enabled, f.rollout_percent, f.reason, f.updated_at
      from public.feature_flags f
     where f.scope = 'global' and f.key = any (coalesce(p_keys, '{}'::text[]))
     order by f.key;
end $$;
revoke execute on function public.staff_feature_flags(text[]) from public, anon;
grant execute on function public.staff_feature_flags(text[]) to authenticated;

-- ===========================================================================
-- 9. AC-06. Finished, and the Explore counts.
-- ===========================================================================
-- A reader could set status = 'finished' on their own enrolment with no
-- progress at all, which awarded milestones and raised the public finish
-- count. Now the database marks an enrolment finished when its 'finished'
-- progress event is recorded, and a client may not set it otherwise.
create or replace function app.enrolment_has_finish(p_enrolment uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.progress_events p where p.enrolment_id = p_enrolment and p.kind = 'finished')
$$;
revoke execute on function app.enrolment_has_finish(uuid) from public, anon;
grant execute on function app.enrolment_has_finish(uuid) to authenticated, service_role;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'tenant_reader') then
    execute 'grant execute on function app.enrolment_has_finish(uuid) to tenant_reader';
  end if;
end $$;

-- Runs as the caller, like guard_enrolment_pins, so server code passes.
create or replace function app.guard_enrolment_finish() returns trigger
language plpgsql set search_path = '' as $$
begin
  if current_user in ('anon', 'authenticated', 'tenant_reader')
     and (new.status = 'finished' or new.finished_at is not null)
     and (tg_op = 'INSERT' or new.status is distinct from old.status or new.finished_at is distinct from old.finished_at)
     and not app.enrolment_has_finish(new.id) then
    raise exception 'an enrolment is finished by its progress, not set by hand' using errcode = 'insufficient_privilege';
  end if;
  return new;
end $$;
drop trigger if exists enrolments_finish_guard on public.enrolments;
create trigger enrolments_finish_guard before insert or update on public.enrolments
  for each row execute function app.guard_enrolment_finish();

create or replace function app.mark_enrolment_finished() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  update public.enrolments e set status = 'finished', finished_at = coalesce(e.finished_at, new.at)
   where e.id = new.enrolment_id and e.status is distinct from 'finished';
  return null;
end $$;
revoke execute on function app.mark_enrolment_finished() from public, anon, authenticated;
drop trigger if exists progress_events_mark_finished on public.progress_events;
create trigger progress_events_mark_finished after insert on public.progress_events
  for each row when (new.kind = 'finished') execute function app.mark_enrolment_finished();

-- Finishes set by hand before this migration are undone; those with a
-- 'finished' event are kept, and enrolments with the event get the status.
update public.enrolments e set status = 'active', finished_at = null
 where e.status = 'finished' and not app.enrolment_has_finish(e.id);
update public.enrolments e set status = 'finished',
       finished_at = coalesce(e.finished_at, (select min(p.at) from public.progress_events p where p.enrolment_id = e.id and p.kind = 'finished'))
 where e.status <> 'finished' and app.enrolment_has_finish(e.id);

-- Explore counts are public. A title shows them only once it has as many
-- starts as social proof needs (app_config social_proof_min, 0055).
create or replace function public.explore_signals(p_tenant uuid)
returns table (workbook_id uuid, starts bigint, finishes bigint)
language sql stable security definer set search_path = '' as $$
  select e.workbook_id, count(*), count(*) filter (where e.status = 'finished')
    from public.enrolments e
    join public.workbooks w on w.id = e.workbook_id and w.status = 'live' and w.tenant_id = p_tenant
   where e.tenant_id = p_tenant
   group by e.workbook_id
  having count(*) >= app.conv_config_int('social_proof_min', 100)
$$;
revoke execute on function public.explore_signals(uuid) from public;
grant execute on function public.explore_signals(uuid) to anon, authenticated;

-- ===========================================================================
-- 10. AC-09. Custom domain checks.
-- ===========================================================================
-- The staff function took the check's result from its caller, so a staff
-- session could mark any host verified through the Data API. A pass now
-- comes only from the server, which looks the TXT record up itself and
-- records it with the service role: the daily cron (record_tenant_domain_check_job)
-- or the Verify button (record_tenant_domain_check_server). The staff
-- function still records a failed or inconclusive check.
create or replace function public.record_tenant_domain_check(p_host text, p_result text)
returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
begin
  if not app.is_platform(array['owner','editor']) then
    raise exception 'only platform owners and editors verify a custom domain' using errcode = 'insufficient_privilege';
  end if;
  if p_result = 'ok' then
    raise exception 'a pass can only come from the server''s own DNS check' using errcode = 'AKD07';
  end if;
  return app.record_tenant_domain_check(p_host, p_result, 'staff check');
end $$;
revoke execute on function public.record_tenant_domain_check(text, text) from public, anon;
grant execute on function public.record_tenant_domain_check(text, text) to authenticated;

create or replace function public.record_tenant_domain_check_server(p_host text, p_result text, p_source text)
returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
begin
  if app.is_service_role() is not true then
    raise exception 'only the server records a domain check' using errcode = 'insufficient_privilege';
  end if;
  if p_source is null or p_source not in ('staff check', 'daily check') then
    raise exception 'check source not recognised' using errcode = 'AKD06';
  end if;
  return app.record_tenant_domain_check(p_host, p_result, p_source);
end $$;
revoke execute on function public.record_tenant_domain_check_server(text, text, text) from public, anon, authenticated;
grant execute on function public.record_tenant_domain_check_server(text, text, text) to service_role;
