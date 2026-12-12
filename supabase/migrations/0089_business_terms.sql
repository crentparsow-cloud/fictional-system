-- 0089 Business terms, licence end and licence text approval (build round 3, batch L3, 11 December 2026).
--
-- Four things, each built so Akana can show what happened later.
--
-- 1. The organisation terms and the organisation data processing agreement
--    (docs/legal/organisation-terms.md and organisation-dpa.md, version 1.0)
--    join the terms register as two new documents, org_terms and org_dpa.
--    They are business documents, so the 15 days' notice rule of 0018
--    applies: published 11 December 2026, in force from 26 December 2026.
--    Keep in step with ORG_TERMS_VERSION and ORG_DPA_VERSION in
--    apps/web/lib/org-terms.ts.
--
-- 2. public.org_terms_acceptances records who accepted which versions of
--    both documents, for which organisation, and when. Self-serve checkout
--    writes the row before Stripe is called (the organisation does not exist
--    yet, so the name typed is kept); the row is then linked to the Checkout
--    Session, and the webhook attaches the organisation once it is made.
--    For a licence agreed in writing, staff record the acceptance against
--    the organisation with a note of how it was agreed. Rows are append
--    only, as terms_acceptances and checkout_consents are: the only changes
--    allowed are the link, the attachment and the foreign keys going null
--    when an account or organisation is deleted.
--
-- 3. Licence end. When an author licence's end date passes, or staff record
--    that either side has ended it, the nightly sweep (public.licence_end_sweep,
--    called from /api/ops/sweep) marks the licence ended and takes the
--    book's live and paused workbooks off sale: paused, out of the
--    membership, with a row in public.licence_offsale and an audit row. The
--    route opens a staff alert for each licence (new ops kind licence_ended).
--    Readers who bought a workbook keep it (author licence section 5, reader
--    terms): entitlements are not touched and a new read policy lets them
--    still read the workbook row. Resuming a workbook taken off sale, or
--    putting it back in the membership, is refused until the book has an
--    active licence again.
--
-- 4. Licence text approval needs no new SQL: public.licence_text_approve
--    (0013) already refuses anyone but a platform owner, and from 0074 a
--    platform role counts only on a second-factor session. The admin page
--    calls it.
--
-- Error codes: AKT01 not allowed, AKT02 version not in force, AKT03 a field
-- failed validation, AKT29 rate limited (as 0018). AKS01, AKS02 and AKS08 as
-- 0013 for the licence functions.
--
-- Safe to run twice. Depends on 0001 to 0086 only; nothing here depends on
-- 0087 or 0088.

-- ---------------------------------------------------------------------------
-- 1. The register takes the two organisation documents
-- ---------------------------------------------------------------------------
alter table public.terms_versions drop constraint if exists terms_versions_doc_check;
alter table public.terms_versions add constraint terms_versions_doc_check
  check (doc in ('reader_terms','author_terms','publisher_terms','saas_terms','dpa','subprocessors','org_terms','org_dpa'));

insert into public.terms_versions (doc, version, summary, is_draft, published_at, effective_at) values
  ('org_terms', 'org-1.0',
   'Akana for organisations terms version 1.0: orders at checkout or agreed in writing, places, renewals, pilots, group licences, refunds, liability, law.',
   false, '2026-12-11 00:00:00+00', '2026-12-26 00:00:00+00'),
  ('org_dpa', 'org-dpa-1.0',
   'Akana for organisations data processing agreement version 1.0, binding when the order is completed.',
   false, '2026-12-11 00:00:00+00', '2026-12-26 00:00:00+00')
on conflict (doc, version) do nothing;

-- The pair in force now: the latest non-draft version of each that has taken
-- effect. Null when either has none yet, which closes self-serve sign-up.
create or replace function app.org_terms_current()
returns table (terms_version text, dpa_version text)
language sql stable security definer set search_path = '' as $$
  select
    (select v.version from public.terms_versions v
      where v.doc = 'org_terms' and not v.is_draft and v.effective_at <= now()
      order by v.effective_at desc, v.id desc limit 1),
    (select v.version from public.terms_versions v
      where v.doc = 'org_dpa' and not v.is_draft and v.effective_at <= now()
      order by v.effective_at desc, v.id desc limit 1)
$$;

-- ---------------------------------------------------------------------------
-- 2. Acceptance records
-- ---------------------------------------------------------------------------
create table if not exists public.org_terms_acceptances (
  id                         bigint generated always as identity primary key,
  user_id                    uuid references auth.users(id) on delete set null,
  org_id                     uuid references public.organisations(id) on delete set null,
  org_name                   text not null check (char_length(org_name) between 1 and 120 and org_name !~ '[<>[:cntrl:]]'),
  plan                       text not null check (plan ~ '^[a-z0-9_]{1,40}$'),
  terms_doc                  text not null default 'org_terms' check (terms_doc = 'org_terms'),
  terms_version              text not null,
  dpa_doc                    text not null default 'org_dpa' check (dpa_doc = 'org_dpa'),
  dpa_version                text not null,
  context                    text not null check (context in ('checkout','written')),
  recorded_by                uuid references auth.users(id) on delete set null,
  note                       text check (note is null or (char_length(note) between 1 and 500 and note !~ '[<>]')),
  accepted_at                timestamptz not null default now(),
  stripe_checkout_session_id text unique check (stripe_checkout_session_id is null or stripe_checkout_session_id ~ '^cs_(test|live)_[A-Za-z0-9]{1,200}$'),
  linked_at                  timestamptz,
  attached_at                timestamptz,
  constraint org_terms_acceptances_terms_fk foreign key (terms_doc, terms_version) references public.terms_versions (doc, version),
  constraint org_terms_acceptances_dpa_fk foreign key (dpa_doc, dpa_version) references public.terms_versions (doc, version),
  constraint org_terms_acceptances_linked check ((stripe_checkout_session_id is null) = (linked_at is null)),
  constraint org_terms_acceptances_written check (context = 'checkout' or (stripe_checkout_session_id is null and note is not null))
);
create index if not exists org_terms_acceptances_user_idx on public.org_terms_acceptances (user_id, accepted_at desc);
create index if not exists org_terms_acceptances_org_idx on public.org_terms_acceptances (org_id, accepted_at desc) where org_id is not null;

-- Append only. Allowed: the session link and the organisation attachment,
-- each once, and a foreign key going null when its row is deleted.
create or replace function app.org_terms_acceptances_guard() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'org_terms_acceptances is append only' using errcode = 'insufficient_privilege';
  end if;
  if (new.id, new.org_name, new.plan, new.terms_doc, new.terms_version, new.dpa_doc, new.dpa_version, new.context, new.note, new.accepted_at)
     is distinct from (old.id, old.org_name, old.plan, old.terms_doc, old.terms_version, old.dpa_doc, old.dpa_version, old.context, old.note, old.accepted_at)
     or (new.user_id is distinct from old.user_id and new.user_id is not null)
     or (new.recorded_by is distinct from old.recorded_by and new.recorded_by is not null)
     or (old.stripe_checkout_session_id is not null and new.stripe_checkout_session_id is distinct from old.stripe_checkout_session_id)
     or (old.linked_at is not null and new.linked_at is distinct from old.linked_at)
     or (old.attached_at is not null and new.attached_at is distinct from old.attached_at)
     or (new.org_id is distinct from old.org_id and new.org_id is not null and (old.org_id is not null or new.attached_at is null)) then
    raise exception 'org_terms_acceptances is append only' using errcode = 'insufficient_privilege';
  end if;
  return new;
end $$;
drop trigger if exists org_terms_acceptances_guard on public.org_terms_acceptances;
create trigger org_terms_acceptances_guard before update or delete on public.org_terms_acceptances
  for each row execute function app.org_terms_acceptances_guard();

alter table public.org_terms_acceptances enable row level security;
revoke all on public.org_terms_acceptances from public, anon, authenticated;
grant select (id, org_id, org_name, plan, terms_version, dpa_version, context, note, accepted_at, linked_at, attached_at)
  on public.org_terms_acceptances to authenticated;
drop policy if exists org_terms_acceptances_read on public.org_terms_acceptances;
create policy org_terms_acceptances_read on public.org_terms_acceptances for select to authenticated
  using (user_id = (select app.uid())
         or (org_id is not null and (select app.org_can(org_id, 'organisation', 'manage')))
         or (select app.is_staff()));

-- The signed-in person accepts both documents before self-serve checkout.
-- The versions must be the pair in force now, so the page cannot offer an
-- older wording. Returns the row id for the Stripe metadata.
create or replace function app.record_org_terms_acceptance(
  p_terms_version text, p_dpa_version text, p_org_name text, p_plan text
) returns bigint
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_uid   uuid := app.uid();
  v_name  text := app.clean_text(p_org_name, 120);
  v_cur   record;
  v_count int;
  v_id    bigint;
begin
  if v_uid is null then
    raise exception 'sign in to accept the organisation terms' using errcode = 'AKT01';
  end if;
  select * into v_cur from app.org_terms_current();
  if v_cur.terms_version is null or v_cur.dpa_version is null
     or p_terms_version is distinct from v_cur.terms_version or p_dpa_version is distinct from v_cur.dpa_version then
    raise exception 'these are not the organisation terms in force' using errcode = 'AKT02';
  end if;
  if p_plan is null or p_plan not in ('group_member_month','teams_seat_month','teams_seat_year','small_org_year','group_licence_six') then
    raise exception 'terms_invalid: plan' using errcode = 'AKT03';
  end if;
  -- A group licence may leave its name blank; the row still needs one.
  v_name := coalesce(v_name, case when p_plan = 'group_licence_six' then 'Group licence' end);
  if v_name is null or v_name ~ '[<>]' then
    raise exception 'terms_invalid: org_name' using errcode = 'AKT03';
  end if;
  select count(*) into v_count from public.org_terms_acceptances a
   where a.user_id = v_uid and a.accepted_at > now() - interval '1 hour';
  if v_count >= 20 then
    raise exception 'too many acceptances, try again later' using errcode = 'AKT29';
  end if;
  insert into public.org_terms_acceptances (user_id, org_name, plan, terms_version, dpa_version, context)
  values (v_uid, v_name, p_plan, v_cur.terms_version, v_cur.dpa_version, 'checkout')
  returning id into v_id;
  return v_id;
end $$;

-- Link the caller's own row to the Checkout Session it led to. Once only.
create or replace function app.link_org_terms_acceptance(p_id bigint, p_session text) returns boolean
language plpgsql volatile security definer set search_path = '' as $$
declare v_uid uuid := app.uid(); n int;
begin
  if v_uid is null then
    raise exception 'sign in first' using errcode = 'AKT01';
  end if;
  if p_session is null or p_session !~ '^cs_(test|live)_[A-Za-z0-9]{1,200}$' then
    raise exception 'terms_invalid: session' using errcode = 'AKT03';
  end if;
  update public.org_terms_acceptances a
     set stripe_checkout_session_id = p_session, linked_at = now()
   where a.id = p_id and a.user_id = v_uid and a.context = 'checkout' and a.stripe_checkout_session_id is null;
  get diagnostics n = row_count;
  return n = 1;
end $$;

-- The webhook, once it has made the organisation: the row is attached to
-- the organisation that owns the licence. Service role only. The row must
-- belong to the buyer named in the metadata, and to this session if linked.
create or replace function app.org_terms_attach(p_id bigint, p_user uuid, p_session text, p_licence uuid) returns boolean
language plpgsql volatile security definer set search_path = '' as $$
declare
  a     public.org_terms_acceptances%rowtype;
  v_org uuid;
begin
  if not app.is_service_role() then
    raise exception 'service role only' using errcode = 'AKT01';
  end if;
  select l.org_id into v_org from public.org_licences l where l.id = p_licence;
  if v_org is null then
    raise exception 'terms_invalid: licence' using errcode = 'AKT03';
  end if;
  select * into a from public.org_terms_acceptances x where x.id = p_id for update;
  if not found or a.context <> 'checkout' or a.user_id is distinct from p_user
     or (a.stripe_checkout_session_id is not null and a.stripe_checkout_session_id is distinct from p_session) then
    return false;
  end if;
  if a.org_id is not null then
    return a.org_id = v_org;
  end if;
  update public.org_terms_acceptances x
     set org_id = v_org, attached_at = now(),
         stripe_checkout_session_id = coalesce(x.stripe_checkout_session_id,
           case when p_session ~ '^cs_(test|live)_[A-Za-z0-9]{1,200}$' then p_session end),
         linked_at = case when x.stripe_checkout_session_id is null and p_session ~ '^cs_(test|live)_[A-Za-z0-9]{1,200}$' then now() else x.linked_at end
   where x.id = a.id;
  perform app.audit('org_terms.attached', 'org_terms_acceptance:' || a.id::text, null, null, v_org, null,
    jsonb_build_object('terms_version', a.terms_version, 'dpa_version', a.dpa_version, 'plan', a.plan, 'licence', p_licence));
  return true;
end $$;

-- A licence agreed in writing (pilot or invoiced): staff record that the
-- organisation accepted the pair in force, and how (a note such as "signed
-- quote, 3 January 2027"). Platform owners and editors, as org_licence_create.
create or replace function app.record_org_terms_written(p_org uuid, p_note text) returns bigint
language plpgsql volatile security definer set search_path = '' as $$
declare
  o      public.organisations%rowtype;
  v_note text := app.clean_text(p_note, 500);
  v_cur  record;
  v_id   bigint;
begin
  if not app.is_platform(array['owner','editor']) then
    raise exception 'only platform owners and editors record agreed terms' using errcode = 'AKT01';
  end if;
  select * into o from public.organisations x where x.id = p_org;
  if not found or o.kind = 'akana_house' then
    raise exception 'terms_invalid: org' using errcode = 'AKT03';
  end if;
  if v_note is null or v_note ~ '[<>]' then
    raise exception 'terms_invalid: note' using errcode = 'AKT03';
  end if;
  select * into v_cur from app.org_terms_current();
  if v_cur.terms_version is null or v_cur.dpa_version is null then
    raise exception 'no organisation terms are in force yet' using errcode = 'AKT02';
  end if;
  insert into public.org_terms_acceptances (org_id, org_name, plan, terms_version, dpa_version, context, recorded_by, note, attached_at)
  values (o.id, left(regexp_replace(o.display_name, '[<>[:cntrl:]]', ' ', 'g'), 120), 'written', v_cur.terms_version, v_cur.dpa_version,
          'written', app.uid(), v_note, now())
  returning id into v_id;
  perform app.audit('org_terms.written', 'org_terms_acceptance:' || v_id::text, v_note, null, o.id, null,
    jsonb_build_object('terms_version', v_cur.terms_version, 'dpa_version', v_cur.dpa_version));
  return v_id;
end $$;

-- Where an organisation stands: the latest acceptance and whether it is of
-- the pair in force. Staff, or someone who manages the organisation.
create or replace function app.org_terms_status(p_org uuid)
returns table (terms_version text, dpa_version text, context text, accepted_at timestamptz,
               current_terms text, current_dpa text, is_current boolean)
language plpgsql stable security definer set search_path = '' as $$
declare v_cur record; a record;
begin
  if app.uid() is null or not (app.is_staff() or app.org_can(p_org, 'organisation', 'manage')) then
    raise exception 'not allowed to see this organisation' using errcode = 'AKT01';
  end if;
  select * into v_cur from app.org_terms_current();
  select x.terms_version, x.dpa_version, x.context, x.accepted_at into a
    from public.org_terms_acceptances x
   where x.org_id = p_org
   order by x.accepted_at desc, x.id desc limit 1;
  return query select a.terms_version, a.dpa_version, a.context, a.accepted_at, v_cur.terms_version, v_cur.dpa_version,
    (a.terms_version is not null and a.terms_version = v_cur.terms_version and a.dpa_version = v_cur.dpa_version);
end $$;

-- Wrappers. Security invoker: the app functions do the checks.
create or replace function public.org_terms_current()
returns table (terms_version text, dpa_version text)
language sql stable security invoker set search_path = '' as $$ select * from app.org_terms_current() $$;
create or replace function public.record_org_terms_acceptance(p_terms_version text, p_dpa_version text, p_org_name text, p_plan text)
returns bigint language sql volatile security invoker set search_path = '' as $$
  select app.record_org_terms_acceptance(p_terms_version, p_dpa_version, p_org_name, p_plan) $$;
create or replace function public.link_org_terms_acceptance(p_id bigint, p_session text)
returns boolean language sql volatile security invoker set search_path = '' as $$ select app.link_org_terms_acceptance(p_id, p_session) $$;
create or replace function public.org_terms_attach(p_id bigint, p_user uuid, p_session text, p_licence uuid)
returns boolean language sql volatile security invoker set search_path = '' as $$ select app.org_terms_attach(p_id, p_user, p_session, p_licence) $$;
create or replace function public.record_org_terms_written(p_org uuid, p_note text)
returns bigint language sql volatile security invoker set search_path = '' as $$ select app.record_org_terms_written(p_org, p_note) $$;
create or replace function public.org_terms_status(p_org uuid)
returns table (terms_version text, dpa_version text, context text, accepted_at timestamptz,
               current_terms text, current_dpa text, is_current boolean)
language sql stable security invoker set search_path = '' as $$ select * from app.org_terms_status(p_org) $$;

revoke execute on function app.org_terms_current(), app.org_terms_acceptances_guard(),
  app.record_org_terms_acceptance(text, text, text, text), app.link_org_terms_acceptance(bigint, text),
  app.org_terms_attach(bigint, uuid, text, uuid), app.record_org_terms_written(uuid, text), app.org_terms_status(uuid)
  from public, anon, authenticated;
revoke execute on function public.org_terms_current(), public.record_org_terms_acceptance(text, text, text, text),
  public.link_org_terms_acceptance(bigint, text), public.org_terms_attach(bigint, uuid, text, uuid),
  public.record_org_terms_written(uuid, text), public.org_terms_status(uuid)
  from public, anon, authenticated;

grant execute on function app.org_terms_current(), public.org_terms_current(),
  app.record_org_terms_acceptance(text, text, text, text), public.record_org_terms_acceptance(text, text, text, text),
  app.link_org_terms_acceptance(bigint, text), public.link_org_terms_acceptance(bigint, text),
  app.record_org_terms_written(uuid, text), public.record_org_terms_written(uuid, text),
  app.org_terms_status(uuid), public.org_terms_status(uuid)
  to authenticated;
grant execute on function app.org_terms_current(), public.org_terms_current(),
  app.org_terms_attach(bigint, uuid, text, uuid), public.org_terms_attach(bigint, uuid, text, uuid)
  to service_role;

-- ---------------------------------------------------------------------------
-- 3. Licence end
-- ---------------------------------------------------------------------------
alter table public.licences drop constraint if exists licences_status_check;
alter table public.licences add constraint licences_status_check
  check (status in ('test_only','pending_verification','active','rejected','superseded','ended'));
alter table public.licences add column if not exists end_party text check (end_party is null or end_party in ('author','akana','term'));
alter table public.licences add column if not exists end_reason text check (end_reason is null or char_length(end_reason) <= 500);
alter table public.licences add column if not exists end_recorded_by uuid references auth.users(id) on delete set null;
alter table public.licences add column if not exists end_recorded_at timestamptz;
alter table public.licences add column if not exists ended_at timestamptz;
create index if not exists licences_ending_idx on public.licences (ends_at) where status = 'active';

-- One row each time a workbook comes off sale because its book's licence
-- ended. Open (restored_at null) until the workbook goes back on sale under
-- a new licence.
create table if not exists public.licence_offsale (
  id                  bigint generated always as identity primary key,
  workbook_id         uuid not null references public.workbooks(id),
  licence_id          uuid not null references public.licences(id),
  prior_status        text not null check (prior_status in ('live','paused')),
  prior_in_membership boolean not null,
  taken_off_at        timestamptz not null default now(),
  restored_at         timestamptz
);
create unique index if not exists licence_offsale_open_idx on public.licence_offsale (workbook_id) where restored_at is null;
create index if not exists licence_offsale_licence_idx on public.licence_offsale (licence_id);

alter table public.licence_offsale enable row level security;
revoke all on public.licence_offsale from public, anon, authenticated;
grant select (id, workbook_id, licence_id, prior_status, prior_in_membership, taken_off_at, restored_at) on public.licence_offsale to authenticated;
drop policy if exists licence_offsale_read on public.licence_offsale;
create policy licence_offsale_read on public.licence_offsale for select to authenticated
  using ((select app.can_read_workbook(workbook_id)));

create or replace function app.workbook_licence_offsale(p_workbook uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.licence_offsale o where o.workbook_id = p_workbook and o.restored_at is null)
$$;

-- A buyer still reads the workbook row of a title whose licence ended. Which
-- sections open is still decided by has_entitlement; a membership no longer
-- covers it, because the title is out of the membership.
create or replace function app.licence_offsale_buyer_can_read(p_workbook uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.licence_offsale o
    join public.workbooks w on w.id = o.workbook_id
    where o.workbook_id = p_workbook and o.restored_at is null
      and app.has_entitlement(app.uid(), w.tenant_id, w.id))
$$;
drop policy if exists workbooks_read_licence_offsale_buyers on public.workbooks;
create policy workbooks_read_licence_offsale_buyers on public.workbooks for select to authenticated
  using ((select app.licence_offsale_buyer_can_read(id)));

-- No route back on sale (kill switch resume, release, membership) while the
-- book has no active licence. Once it has one, going live closes the row.
create or replace function app.guard_licence_offsale() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if not app.workbook_licence_offsale(new.id) then
    return new;
  end if;
  if (new.status in ('live','approved') and new.status is distinct from old.status)
     or (new.in_membership and not old.in_membership) then
    if not app.book_has_active_licence(new.book_id) then
      raise exception 'workbook % came off sale when its licence ended; it needs an active licence first', new.code
        using errcode = 'AKS08';
    end if;
    if new.status = 'live' then
      update public.licence_offsale o set restored_at = now() where o.workbook_id = new.id and o.restored_at is null;
      perform app.audit('workbook.licence_restored', 'workbook:' || new.id::text, null, new.tenant_id, new.org_id, null,
        jsonb_build_object('code', new.code));
    end if;
  end if;
  return new;
end $$;
drop trigger if exists workbooks_licence_offsale_guard on public.workbooks;
create trigger workbooks_licence_offsale_guard before update of status, in_membership on public.workbooks
  for each row execute function app.guard_licence_offsale();

-- End one licence whose end date has passed: mark it ended, then take the
-- book's live and paused workbooks off sale unless another licence still
-- covers the book. Exempt workbooks (demo, house, public domain) are left
-- alone. Returns how many workbooks came off sale, or null when the licence
-- was not due.
create or replace function app.licence_end_apply(p_licence uuid) returns int
language plpgsql volatile security definer set search_path = '' as $$
declare
  l public.licences%rowtype;
  w record;
  n int := 0;
begin
  select * into l from public.licences x where x.id = p_licence for update;
  if not found or l.status <> 'active' or l.ends_at is null or l.ends_at > now() then
    return null;
  end if;
  perform pg_advisory_xact_lock(hashtext('licence:' || l.book_id::text));
  update public.licences x set status = 'ended', ended_at = now(), end_party = coalesce(x.end_party, 'term')
   where x.id = l.id;
  perform app.audit('licence.ended', 'licence:' || l.id::text, l.end_reason, null, l.org_id,
    jsonb_build_object('status', 'active', 'ref', l.ref),
    jsonb_build_object('status', 'ended', 'ref', l.ref, 'ends_at', l.ends_at, 'end_party', coalesce(l.end_party, 'term')));

  if app.book_has_active_licence(l.book_id) then
    return 0;
  end if;
  for w in
    select x.id, x.code, x.status, x.in_membership, x.tenant_id, x.org_id
      from public.workbooks x
     where x.book_id = l.book_id and x.status in ('live','paused')
       and not app.workbook_licence_exempt(x.id)
       and not app.workbook_licence_offsale(x.id)
     for update
  loop
    insert into public.licence_offsale (workbook_id, licence_id, prior_status, prior_in_membership)
    values (w.id, l.id, w.status, w.in_membership);
    update public.workbooks set status = 'paused', in_membership = false where id = w.id;
    perform app.audit('workbook.licence_offsale', 'workbook:' || w.id::text, 'licence ended', w.tenant_id, w.org_id,
      jsonb_build_object('code', w.code, 'status', w.status, 'in_membership', w.in_membership),
      jsonb_build_object('code', w.code, 'status', 'paused', 'in_membership', false, 'licence', l.ref));
    n := n + 1;
  end loop;
  return n;
end $$;

-- The nightly sweep: every active licence whose end date has passed. One
-- row per licence ended, for the staff alert. Service role only, by grant,
-- as the other prunes the sweep calls.
create or replace function public.licence_end_sweep()
returns table (licence_id uuid, licence_ref text, org_id uuid, workbooks_off int)
language plpgsql volatile security definer set search_path = '' as $$
declare r record; v_n int;
begin
  for r in
    select x.id, x.ref, x.org_id from public.licences x
     where x.status = 'active' and x.ends_at is not null and x.ends_at <= now()
     order by x.ends_at, x.id
     limit 500
  loop
    v_n := app.licence_end_apply(r.id);
    if v_n is not null then
      licence_id := r.id; licence_ref := r.ref; org_id := r.org_id; workbooks_off := v_n;
      return next;
    end if;
  end loop;
end $$;

-- Staff record that a licence ends, because the author or Akana gave notice
-- or ended it at once (author licence section 10). The end date may be now
-- or later, never later than the term already set. Ending now takes the
-- workbooks off sale at once; a later date is picked up by the nightly sweep.
-- Platform owners and editors, as licence_verify.
create or replace function app.licence_end_record(p_licence uuid, p_end_at timestamptz, p_party text, p_reason text) returns text
language plpgsql volatile security definer set search_path = '' as $$
declare
  l        public.licences%rowtype;
  v_reason text := app.clean_text(p_reason, 500);
  v_end    timestamptz := coalesce(p_end_at, now());
begin
  if not app.studio_staff() then
    raise exception 'only platform owners and editors record a licence end' using errcode = 'AKS01';
  end if;
  if p_party is null or p_party not in ('author','akana') then
    raise exception 'studio_invalid: party' using errcode = 'AKS02';
  end if;
  if v_reason is null then
    raise exception 'a reason is needed' using errcode = 'AKS02';
  end if;
  select * into l from public.licences x where x.id = p_licence for update;
  if not found or l.status <> 'active' then
    raise exception 'only an active licence can be ended' using errcode = 'AKS08';
  end if;
  if v_end < now() - interval '5 minutes' then
    raise exception 'studio_invalid: end date is in the past' using errcode = 'AKS02';
  end if;
  if v_end < now() then v_end := now(); end if;
  if l.ends_at is not null and v_end > l.ends_at then
    raise exception 'studio_invalid: end date is after the licence term' using errcode = 'AKS02';
  end if;
  update public.licences x
     set ends_at = v_end, end_party = p_party, end_reason = v_reason, end_recorded_by = app.uid(), end_recorded_at = now()
   where x.id = l.id;
  perform app.audit('licence.end_recorded', 'licence:' || l.id::text, v_reason, null, l.org_id,
    jsonb_build_object('ends_at', l.ends_at), jsonb_build_object('ends_at', v_end, 'end_party', p_party, 'ref', l.ref));
  if v_end <= now() then
    perform app.licence_end_apply(l.id);
    return 'ended';
  end if;
  return 'scheduled';
end $$;

create or replace function public.licence_end_record(p_licence uuid, p_end_at timestamptz, p_party text, p_reason text) returns text
language sql volatile security invoker set search_path = '' as $$ select app.licence_end_record(p_licence, p_end_at, p_party, p_reason) $$;

revoke execute on function app.workbook_licence_offsale(uuid), app.licence_offsale_buyer_can_read(uuid), app.guard_licence_offsale(),
  app.licence_end_apply(uuid), app.licence_end_record(uuid, timestamptz, text, text) from public, anon, authenticated;
revoke execute on function public.licence_end_sweep(), public.licence_end_record(uuid, timestamptz, text, text) from public, anon, authenticated;
-- The read policies call these two as the reader.
grant execute on function app.workbook_licence_offsale(uuid), app.licence_offsale_buyer_can_read(uuid) to authenticated, service_role;
grant execute on function app.licence_end_record(uuid, timestamptz, text, text), public.licence_end_record(uuid, timestamptz, text, text) to authenticated;
grant execute on function public.licence_end_sweep() to service_role;

-- ---------------------------------------------------------------------------
-- 3b. The staff alert: a new ops kind, licence_ended, alerting at once.
-- record_ops_event is as 0016 with the kind added.
-- ---------------------------------------------------------------------------
alter table public.ops_events drop constraint if exists ops_events_kind_check;
alter table public.ops_events add constraint ops_events_kind_check
  check (kind in ('webhook_failure','cron_failure','payout_failure','email_failure','validator_error','error','licence_ended'));

create or replace function public.record_ops_event(p_kind text, p_source text, p_code text default null)
returns table (alert_id uuid, notify boolean)
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_code  text := nullif(btrim(coalesce(p_code, '')), '');
  v_alert uuid;
  v_n     int;
  t       record;
begin
  if p_kind is null or p_kind not in ('webhook_failure','cron_failure','payout_failure','email_failure','validator_error','error','licence_ended') then
    raise exception 'unknown ops event kind' using errcode = 'invalid_parameter_value';
  end if;
  if p_source is null or p_source !~ '^[a-z0-9_./-]{1,80}$' then
    raise exception 'ops event source must be a short lower-case path' using errcode = 'invalid_parameter_value';
  end if;
  if v_code is not null and v_code !~ '^[A-Za-z0-9_.:-]{1,80}$' then
    v_code := 'unrecognised';
  end if;

  perform pg_advisory_xact_lock(hashtext('ops:' || p_kind || ':' || p_source));
  insert into public.ops_events (kind, source, code) values (p_kind, p_source, v_code);

  update public.ops_alerts set event_count = event_count + 1, last_at = now(), last_code = v_code
   where kind = p_kind and source = p_source and acknowledged_at is null
  returning id into v_alert;
  if v_alert is not null then
    return query select v_alert, false;
    return;
  end if;

  select * into t from app.ops_threshold(p_kind);
  select count(*) into v_n from public.ops_events e
   where e.kind = p_kind and e.source = p_source and e.at > now() - t.win;
  if v_n < t.n then
    return query select null::uuid, false;
    return;
  end if;

  insert into public.ops_alerts (kind, source, event_count, last_code) values (p_kind, p_source, v_n, v_code)
  returning id into v_alert;
  return query select v_alert, true;
end $$;
