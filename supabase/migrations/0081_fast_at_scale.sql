-- 0081 Fast at scale (fix plan 2, batch 4; stress findings ST-02 to ST-09).
--
-- Every change here keeps the same rows visible and the same results. Only
-- the way the database reaches them changes. supabase/tests/0081_fast_at_scale.sql
-- compares the old rules with the new ones for each kind of caller.
--
-- 1. ST-02 answers and progress_events policies (marketplace and tenant
--    readers): a semi-join on the reader's own enrolments, with the reader
--    and tenant worked out once per query, in place of a security definer
--    call per row (app.enrolment_owner, tenant_scope.owns_enrolment). The
--    enrolments read in the subquery is under the caller's own enrolments
--    policy, which shows every row the filter names, so nothing changes.
-- 2. ST-02 and ST-05 workbook_sections policies: the versions a caller may
--    read are worked out once per query by set-returning functions, in place
--    of four checks per row (marketplace: now one, has_entitlement, and only
--    on a row the public and readable sets did not open) or a section_open call per row that
--    ran tenant_scope.live() twice (tenant readers). Each function calls the
--    same checks as before (app.workbook_is_public, app.can_read_workbook,
--    app.has_entitlement, app.demo_open_to_reader) per version, after a cheap
--    filter that only drops versions those checks would refuse anyway.
-- 3. ST-03 app.valid_timezone reads app.timezone_names, an indexed copy of
--    pg_timezone_names, instead of scanning the view on every call (9.6 ms a
--    call). The copy is filled here; app.refresh_timezone_names() refills it
--    and a later migration calls it after a Postgres upgrade.
-- 4. ST-04 public.reminder_targets_due(p_users): the reminder job's targets,
--    picked in SQL. Only enrolments on a chosen day and near the chosen time
--    (the app still checks the exact window), for at most p_users readers a
--    run, readers with nothing sent today first. sent_today marks an
--    enrolment already reminded on its local date, so a run that stopped
--    halfway is safe to repeat. reminder_targets() stays for the pick-up job.
-- 5. ST-06 index on tenant_sign_in_codes.expires_at for the cleanup delete.
-- 6. ST-08 publisher roll-up: public.publisher_progress_months holds the
--    "finished week one" and "finished final week" counts per workbook for
--    every closed month. public.refresh_publisher_rollup() rebuilds it; the
--    nightly ops sweep calls it. app.dashboard_raw reads closed months from
--    it and works out the current month live, from a small partial index.
--    Before the first refresh, every month is worked out live, as before.
-- 7. ST-09 indexes on the foreign keys of the large tables.
--
-- Safe to run twice. Works after 0073 in either migration order.

-- ---------------------------------------------------------------------------
-- 1. answers and progress_events
-- ---------------------------------------------------------------------------
drop policy if exists answers_read on public.answers;
create policy answers_read on public.answers for select to authenticated
  using (enrolment_id in (select e.id from public.enrolments e where e.user_id = (select app.uid())));

drop policy if exists progress_events_read on public.progress_events;
create policy progress_events_read on public.progress_events for select to authenticated
  using (enrolment_id in (select e.id from public.enrolments e where e.user_id = (select app.uid())));

drop policy if exists progress_events_insert on public.progress_events;
create policy progress_events_insert on public.progress_events for insert to authenticated
  with check (enrolment_id in (select e.id from public.enrolments e where e.user_id = (select app.uid())));

drop policy if exists answers_tenant_reader_read on public.answers;
create policy answers_tenant_reader_read on public.answers for select to tenant_reader
  using (enrolment_id in (select e.id from public.enrolments e
                           where e.user_id = (select tenant_scope.uid())
                             and e.tenant_id = (select tenant_scope.tenant())));

drop policy if exists progress_events_tenant_reader_read on public.progress_events;
create policy progress_events_tenant_reader_read on public.progress_events for select to tenant_reader
  using (enrolment_id in (select e.id from public.enrolments e
                           where e.user_id = (select tenant_scope.uid())
                             and e.tenant_id = (select tenant_scope.tenant())));

drop policy if exists progress_events_tenant_reader_insert on public.progress_events;
create policy progress_events_tenant_reader_insert on public.progress_events for insert to tenant_reader
  with check (enrolment_id in (select e.id from public.enrolments e
                                where e.user_id = (select tenant_scope.uid())
                                  and e.tenant_id = (select tenant_scope.tenant()))
              and (select tenant_scope.can_write()));

-- ---------------------------------------------------------------------------
-- 2. workbook_sections: readable versions once per query
-- ---------------------------------------------------------------------------
-- Versions of public workbooks: app.workbook_is_public, which is "live, and
-- for a demo, its demo_visible flag". It is called for the demos only; the
-- 0081 test compares the result with the per-row check for every caller.
create or replace function app.public_versions() returns setof uuid
language sql stable security definer set search_path = '' rows 200 as $$
  select v.id
    from public.workbooks w
    join public.workbook_versions v on v.workbook_id = w.id
   where w.status = 'live' and (not w.is_demo or app.workbook_is_public(w.id))
$$;

-- Versions the caller reads in full: staff or a member of the owning
-- organisation (can_read_workbook), an entitlement to that workbook by name
-- (has_entitlement), or the demo opening (demo_open_to_reader). Each filter
-- before a call is a condition that call needs anyway. Entitlements with no
-- workbook (membership, gift, team seat) are left to the policy's own
-- per-row check, which only runs on rows nothing else has opened: worked
-- out here they cost a check per workbook in the catalogue.
create or replace function app.readable_versions() returns setof uuid
language plpgsql stable security definer set search_path = '' rows 50 as $$
declare
  v_u uuid := app.uid();
begin
  if app.is_staff() then
    return query select v.id from public.workbook_versions v;
    return;
  end if;
  if v_u is null then
    return;
  end if;
  return query
  with wb as (
    select w.id
      from public.workbooks w
     where (w.org_id in (select m.org_id from public.org_members m where m.user_id = v_u)
            and app.can_read_workbook(w.id))
        or (w.id in (select e.workbook_id from public.entitlements e
                      where e.user_id = v_u and e.tenant_id = w.tenant_id and e.status = 'active' and e.workbook_id is not null)
            and app.has_entitlement(v_u, w.tenant_id, w.id))
        or (w.is_demo and app.demo_open_to_reader(w.id))
  )
  select v.id from wb join public.workbook_versions v on v.workbook_id = wb.id;
end $$;

-- Versions of workbooks the tenant reader's tenant lists (the body of
-- tenant_scope.lists_workbook, with the session read once).
create or replace function tenant_scope.listed_versions() returns setof uuid
language sql stable security definer set search_path = '' rows 50 as $$
  with s as (select tenant_scope.uid() as u, tenant_scope.tenant() as t)
  select v.id
    from s
    join public.tenant_listings l on l.tenant_id = s.t and l.visible
    join public.tenants t on t.id = l.tenant_id and t.kind = 'white_label' and t.status = 'active'
    join public.workbook_versions v on v.workbook_id = l.workbook_id
   where s.u is not null
     and app.workbook_is_public(l.workbook_id)
$$;

-- Of those, the demo versions open to the reader (the demo clause of
-- tenant_scope.section_open). tenant_reader has no usage on schema app, so
-- both live in tenant_scope (0073 lists what tenant_reader may execute).
create or replace function tenant_scope.listed_demo_versions() returns setof uuid
language sql stable security definer set search_path = '' rows 10 as $$
  select v.id
    from public.workbook_versions v
    join public.workbooks w on w.id = v.workbook_id
   where w.is_demo
     and v.id in (select tenant_scope.listed_versions())
     and app.demo_open_to_reader(w.id)
$$;

revoke execute on function app.public_versions(), app.readable_versions(), tenant_scope.listed_versions(), tenant_scope.listed_demo_versions() from public;
grant execute on function app.public_versions(), app.readable_versions() to anon, authenticated, service_role;
grant execute on function tenant_scope.listed_versions(), tenant_scope.listed_demo_versions() to tenant_reader, service_role;

drop policy if exists workbook_sections_read on public.workbook_sections;
create policy workbook_sections_read on public.workbook_sections for select to anon, authenticated
  using (((kind = 'listing' or free) and version_id in (select app.public_versions()))
         or version_id in (select app.readable_versions())
         or (select app.has_entitlement(app.uid(), app.version_tenant(workbook_sections.version_id),
                                        app.version_workbook(workbook_sections.version_id), workbook_sections.unit_number)));

drop policy if exists workbook_sections_tenant_reader_read on public.workbook_sections;
create policy workbook_sections_tenant_reader_read on public.workbook_sections for select to tenant_reader
  using (version_id in (select tenant_scope.listed_versions())
         and (kind = 'listing' or coalesce(free, false) or version_id in (select tenant_scope.listed_demo_versions())));

-- ---------------------------------------------------------------------------
-- 3. Time zone names
-- ---------------------------------------------------------------------------
create table if not exists app.timezone_names (name text primary key check (length(name) between 1 and 64));
revoke all on app.timezone_names from public, anon, authenticated, service_role;

create or replace function app.refresh_timezone_names() returns integer
language plpgsql security definer set search_path = '' as $$
begin
  insert into app.timezone_names (name)
  select distinct t.name from pg_catalog.pg_timezone_names t where length(t.name) between 1 and 64
  on conflict do nothing;
  delete from app.timezone_names z where not exists (select 1 from pg_catalog.pg_timezone_names t where t.name = z.name);
  return (select count(*)::int from app.timezone_names);
end $$;
revoke execute on function app.refresh_timezone_names() from public, anon, authenticated, service_role;
select app.refresh_timezone_names();

create or replace function app.valid_timezone(p_tz text) returns boolean
language sql stable security definer set search_path = '' as $$
  select p_tz is not null and length(p_tz) between 1 and 64
     and exists (select 1 from app.timezone_names n where n.name = p_tz)
$$;

-- ---------------------------------------------------------------------------
-- 4. Reminder targets picked in SQL
-- ---------------------------------------------------------------------------
create or replace function public.reminder_targets_due(p_users integer default 400) returns table (
  enrolment_id uuid, user_id uuid, email text, workbook_id uuid, version_id uuid, safety_tier text,
  last_opened_at timestamptz, last_activity timestamptz, sent_since_activity integer,
  reminder_days smallint[], reminder_time time, timezone text, pickup_on boolean,
  pace text, last_step_day date, steps_in_last_week integer, last_reminder_day date, last_active_day date,
  sent_today boolean
)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not app.is_service_role() then
    raise exception 'only the service role reads reminder targets' using errcode = 'insufficient_privilege';
  end if;
  return query
  with day_cand as (
    -- On one of the chosen days, in the reader's zone.
    select s.enrolment_id, s.user_id, s.reminder_days, s.reminder_time, s.timezone, s.pickup_on,
           (now() at time zone s.timezone) as local_now,
           coalesce(h.usual_time_on, false) as usual_on
      from public.today_settings s
      left join public.habit_settings h on h.user_id = s.user_id
     where s.reminders_on
       and extract(isodow from (now() at time zone s.timezone))::smallint = any (s.reminder_days)
  ),
  timed as (
    select c.*,
           case when c.usual_on then coalesce(app.usual_step_time(c.user_id, c.timezone), c.reminder_time)
                else c.reminder_time end as eff_time
      from day_cand c
  ),
  near as (
    -- From the chosen time to three hours after it, with a minute either
    -- side; the app applies the exact window (lib/today/reminders.ts).
    select t.*
      from timed t
     where (extract(hour from t.local_now) * 60 + extract(minute from t.local_now))
           - (extract(hour from t.eff_time) * 60 + extract(minute from t.eff_time)) between -1 and 181
  ),
  flagged as (
    select n.*,
           exists (select 1 from public.reminder_log r
                    where r.enrolment_id = n.enrolment_id and r.kind in ('step', 'stopping')
                      and r.local_date = n.local_now::date) as sent
      from near n
      join public.enrolments e on e.id = n.enrolment_id and e.status = 'active'
      join auth.users u on u.id = n.user_id
     where u.email is not null
       and not exists (select 1 from public.account_deletion_requests d
                        where d.user_id = n.user_id and d.cancelled_at is null and d.completed_at is null)
  ),
  ranked as (
    -- Readers with nothing sent today first, then by id; all of a reader's
    -- programmes together, so the app can still pick one per reader.
    select f.*, dense_rank() over (order by f.any_sent, f.user_id) as rk
      from (select f0.*, bool_or(f0.sent) over (partition by f0.user_id) as any_sent from flagged f0) f
  )
  select r.enrolment_id, r.user_id, u.email::text, e.workbook_id, e.version_id, w.safety_tier::text,
         e.last_opened_at, a.last_activity,
         (select count(*)::int from public.reminder_log rl
           where rl.enrolment_id = e.id and rl.kind = 'step' and rl.sent_at > a.last_activity),
         r.reminder_days, r.eff_time, r.timezone, r.pickup_on,
         coalesce(e.pace, app.default_pace(e.version_id)),
         ls.day,
         case when ls.day is null then 0 else (
           select count(distinct p.ref)::int from public.progress_events p
            where p.enrolment_id = e.id and p.kind = 'step_done' and p.ref is not null
              and date_trunc('week', (p.at at time zone r.timezone)) = date_trunc('week', ls.day::timestamp)) end,
         (select max(rl.local_date) from public.reminder_log rl where rl.enrolment_id = e.id and rl.kind = 'step'),
         (a.last_activity at time zone r.timezone)::date,
         r.sent
    from ranked r
    join public.enrolments e on e.id = r.enrolment_id
    join public.workbooks w on w.id = e.workbook_id
    join auth.users u on u.id = r.user_id
    cross join lateral (
      select greatest(e.last_opened_at, coalesce((select max(p.at) from public.progress_events p where p.enrolment_id = e.id), e.last_opened_at)) as last_activity
    ) a
    cross join lateral (
      select (max(p.at) at time zone r.timezone)::date as day
        from public.progress_events p
       where p.enrolment_id = e.id and p.kind = 'step_done' and p.ref is not null
    ) ls
   where r.rk <= greatest(coalesce(p_users, 400), 1)
   order by r.rk, r.enrolment_id;
end $$;
revoke execute on function public.reminder_targets_due(integer) from public, anon, authenticated;
grant execute on function public.reminder_targets_due(integer) to service_role;

-- ---------------------------------------------------------------------------
-- 5. Tenant sign-in code cleanup
-- ---------------------------------------------------------------------------
create index if not exists tenant_sign_in_codes_expires_idx on public.tenant_sign_in_codes (expires_at);

-- ---------------------------------------------------------------------------
-- 6. Publisher roll-up by month
-- ---------------------------------------------------------------------------
create table if not exists public.publisher_progress_months (
  workbook_id uuid not null references public.workbooks(id) on delete cascade,
  month       date not null,
  metric      text not null check (metric in ('finished_week_one', 'finished_final_week')),
  n           bigint not null check (n >= 0),
  primary key (workbook_id, month, metric)
);
create table if not exists public.publisher_rollup_state (
  id           boolean primary key default true check (id),
  through      date not null,
  refreshed_at timestamptz not null default now()
);
alter table public.publisher_progress_months enable row level security;
alter table public.publisher_rollup_state enable row level security;
revoke all on public.publisher_progress_months, public.publisher_rollup_state from public, anon, authenticated;
grant select on public.publisher_progress_months, public.publisher_rollup_state to service_role;
-- No policy for clients: read only through the dashboard functions.

-- The milestone events the roll-up counts, small next to progress_events.
create index if not exists progress_events_milestone_at_idx on public.progress_events (at)
  where (kind = 'checkin_done' and ref = '1') or kind = 'finished';

-- Rebuilds every closed month (UTC, as app.dashboard_raw counts them).
create or replace function public.refresh_publisher_rollup() returns integer
language plpgsql security definer set search_path = '' as $$
declare
  v_through date := date_trunc('month', now() at time zone 'utc')::date;
  v_rows int;
begin
  -- Execute is granted to the service role only.
  perform pg_advisory_xact_lock(hashtext('public.refresh_publisher_rollup'));
  delete from public.publisher_progress_months;
  insert into public.publisher_progress_months (workbook_id, month, metric, n)
  select x.workbook_id, date_trunc('month', x.first_at at time zone 'utc')::date,
         case x.kind when 'checkin_done' then 'finished_week_one' else 'finished_final_week' end,
         count(*)::bigint
    from (
      select e.id, e.workbook_id, pe.kind, min(pe.at) as first_at
        from public.progress_events pe
        join public.enrolments e on e.id = pe.enrolment_id
       where (pe.kind = 'checkin_done' and pe.ref = '1') or pe.kind = 'finished'
       group by e.id, e.workbook_id, pe.kind
    ) x
   where (x.first_at at time zone 'utc')::date < v_through
   group by 1, 2, 3;
  get diagnostics v_rows = row_count;
  insert into public.publisher_rollup_state (id, through, refreshed_at) values (true, v_through, now())
  on conflict (id) do update set through = excluded.through, refreshed_at = excluded.refreshed_at;
  return v_rows;
end $$;
revoke execute on function public.refresh_publisher_rollup() from public, anon, authenticated;
grant execute on function public.refresh_publisher_rollup() to service_role;

-- app.dashboard_raw as in 0029, with the progress branch split: closed
-- months from the roll-up, later months live from the partial index.
create or replace function app.dashboard_raw(p_org uuid, p_from date, p_to date)
returns table (month date, workbook_id uuid, metric text, n bigint)
language sql stable security definer set search_path = '' as $$
  with bounds as (
    select date_trunc('month', p_from)::date as first_day,
           (date_trunc('month', p_to) + interval '1 month')::date as end_day,
           app.org_is_demo(p_org) as demo,
           coalesce((select s.through from public.publisher_rollup_state s where s.id), '-infinity'::date) as through
  ),
  cut as (select b.*, (b.through::timestamp at time zone 'utc') as through_at from bounds b),
  months as (
    select g::date as month
      from bounds, generate_series(bounds.first_day, (bounds.end_day - 1), interval '1 month') g
  ),
  wbs as (select w.id from public.workbooks w where w.org_id = p_org and w.status <> 'draft'),
  metrics as (
    select unnest(array['listing_views','free_weeks_started','purchases','finished_week_one','finished_final_week']) as metric
  ),
  raw as (
    select date_trunc('month', f.day)::date as m, f.workbook_id as wb,
           case f.event when 'page_view' then 'listing_views' else 'free_weeks_started' end as metric,
           sum(f.n)::bigint as n
      from public.funnel_counts f, bounds
     where not bounds.demo
       and f.workbook_id in (select id from wbs)
       and f.event in ('page_view','free_week_started')
       and f.day >= bounds.first_day and f.day < bounds.end_day
     group by 1, 2, 3
    union all
    select date_trunc('month', p.paid_at at time zone 'utc')::date, p.workbook_id, 'purchases', count(*)::bigint
      from public.purchases p, bounds
     where not bounds.demo
       and p.workbook_id in (select id from wbs)
       and p.kind = 'workbook' and p.status = 'paid' and p.paid_at is not null
       and (p.paid_at at time zone 'utc')::date >= bounds.first_day
       and (p.paid_at at time zone 'utc')::date < bounds.end_day
     group by 1, 2
    union all
    select r.month, r.workbook_id, r.metric, r.n
      from public.publisher_progress_months r, cut
     where not cut.demo
       and r.workbook_id in (select id from wbs)
       and r.month >= cut.first_day and r.month < cut.end_day
       and r.month < cut.through
    union all
    select date_trunc('month', x.first_at at time zone 'utc')::date, x.workbook_id,
           case x.kind when 'checkin_done' then 'finished_week_one' else 'finished_final_week' end,
           count(*)::bigint
      from (
        select e.id, e.workbook_id, pe.kind, min(pe.at) as first_at
          from public.progress_events pe
          join public.enrolments e on e.id = pe.enrolment_id
          cross join cut
         where e.workbook_id in (select id from wbs)
           and ((pe.kind = 'checkin_done' and pe.ref = '1') or pe.kind = 'finished')
           and pe.at >= cut.through_at
           and not exists (select 1 from public.progress_events p2
                            where p2.enrolment_id = pe.enrolment_id and p2.kind = pe.kind
                              and ((p2.kind = 'checkin_done' and p2.ref = '1') or p2.kind = 'finished')
                              and p2.at < cut.through_at)
         group by e.id, e.workbook_id, pe.kind
      ) x, bounds
     where not bounds.demo
       and (x.first_at at time zone 'utc')::date >= bounds.first_day
       and (x.first_at at time zone 'utc')::date < bounds.end_day
     group by 1, 2, 3
    union all
    select d.month, d.workbook_id, d.metric, d.n
      from public.demo_funnel_months d, bounds
     where bounds.demo
       and d.org_id = p_org
       and d.workbook_id in (select id from wbs)
       and d.month >= bounds.first_day and d.month < bounds.end_day
  )
  select months.month, wbs.id, metrics.metric, coalesce(sum(raw.n), 0)::bigint
    from months cross join wbs cross join metrics
    left join raw on raw.m = months.month and raw.wb = wbs.id and raw.metric = metrics.metric
   group by months.month, wbs.id, metrics.metric
$$;
revoke execute on function app.dashboard_raw(uuid, date, date) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 7. Foreign key indexes on the large tables (ST-09). Small lookup tables
--    (genres, price points, terms) are left alone.
-- ---------------------------------------------------------------------------
create index if not exists enrolments_tenant_idx on public.enrolments (tenant_id);
create index if not exists entitlements_tenant_idx on public.entitlements (tenant_id);
create index if not exists purchases_tenant_idx on public.purchases (tenant_id);
create index if not exists purchases_price_point_idx on public.purchases (price_point_id);
create index if not exists royalty_lines_tenant_idx on public.royalty_lines (tenant_id);
create index if not exists royalty_lines_created_by_idx on public.royalty_lines (created_by) where created_by is not null;
create index if not exists subscriptions_plan_idx on public.subscriptions (plan);
create index if not exists org_seats_join_link_idx on public.org_seats (join_link_id) where join_link_id is not null;
create index if not exists org_seats_entitlement_idx on public.org_seats (entitlement_id) where entitlement_id is not null;
create index if not exists org_seats_invitation_idx on public.org_seats (invitation_id) where invitation_id is not null;
create index if not exists gift_memberships_entitlement_idx on public.gift_memberships (entitlement_id) where entitlement_id is not null;
create index if not exists tenant_listings_price_point_idx on public.tenant_listings (price_point_id) where price_point_id is not null;
create index if not exists funnel_counts_workbook_idx on public.funnel_counts (workbook_id);
create index if not exists funnel_counts_tenant_idx on public.funnel_counts (tenant_id);
create index if not exists checkout_consents_workbook_idx on public.checkout_consents (workbook_id);
create index if not exists checkout_consents_tenant_idx on public.checkout_consents (tenant_id);
create index if not exists checkout_consents_wording_idx on public.checkout_consents (kind, version);
create index if not exists terms_acceptances_tenant_idx on public.terms_acceptances (tenant_id) where tenant_id is not null;
create index if not exists terms_acceptances_version_idx on public.terms_acceptances (doc, version);
create index if not exists royalty_receipts_workbook_idx on public.royalty_receipts (workbook_id);
create index if not exists royalty_receipts_invoice_idx on public.royalty_receipts (subscription_invoice_id);
create index if not exists royalty_receipts_user_idx on public.royalty_receipts (user_id);
create index if not exists royalty_receipts_tenant_idx on public.royalty_receipts (tenant_id);
create index if not exists support_messages_user_idx on public.support_messages (user_id);
