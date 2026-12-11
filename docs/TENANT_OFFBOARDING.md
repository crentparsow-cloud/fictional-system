# Tenant offboarding runbook (AC-08)

Added 7 December 2026, fix plan 2, batch 3. For ending a publisher's white-label site on Akana: the publisher leaves, stops paying, or breaks the terms. Platform owners only, signed in with a second factor.

Tested by `supabase/tests/0080_privacy_truth.sql` (section AC-08: roles, order, export contents, removal, audit) and `apps/web/lib/admin/tenant-offboarding.test.ts` (form checks, error codes, and that this runbook names the functions the migration defines). Run both before changing either.

## What each step does

| Step | Where | Database function (0080) | Effect |
|---|---|---|---|
| Suspend | /admin/white-label/&lt;id&gt;, "Suspend or remove this site" | `public.staff_tenant_suspend(tenant, reason)` | Status `suspended`. The site shows as unavailable. Every reader session on its hosts ends at once (0073 trigger `tenants_revoke_sessions`). Audited as `tenant_offboarding.suspended`. |
| Reinstate | Same | `public.staff_tenant_reinstate(tenant, reason)` | Status `active` again. Readers sign in again. Audited. |
| Export | "Download the export for the owner" link, while suspended | `public.staff_tenant_export(tenant)` | A JSON file: the tenant, its domains, its catalogue (codes, titles, order) and its reader list (email, role, date joined). Never answers, progress or anything sealed. Audited with counts only. |
| Remove | Same section, while suspended | `public.staff_tenant_remove(tenant, slug, reason)` | Refused unless the site is suspended, an export was downloaded after the suspension, and the slug is typed back. Ends any session left, deletes sign-in codes, session rows, domains, listings and reader memberships, and sets status `closed`. The tenant row stays, because purchases and enrolments point at it. Audited as `tenant_offboarding.removed`. |

Audit entries under `tenant_offboarding.` are never pruned by the retention sweep.

## The procedure

1. **Agree the end with the publisher in writing**, or record the breach. Note the date and the reason. Under the organisation terms the publisher is the controller for its readers on its site and Akana is its processor (`docs/legal/organisation-dpa.md`): the publisher decides what readers are told, and Akana must return or delete their data at the end.
2. **Readers are told first.** The publisher tells its readers, with at least 30 days' notice (TO CONFIRM with the solicitor), that the site will close, and that their Akana account and their work stay: they can sign in at the Akana site and download everything they wrote there (the export on the Akana site includes work written on a publisher's site). Keep a copy of the notice.
3. **Suspend** when the notice period ends. Check the site shows as unavailable on each of its domains.
4. **Download the export** and send it to the publisher's named contact through a secure channel. It holds readers' email addresses: do not email it as a plain attachment to a shared inbox. Delete your local copy once sent.
5. **Remove the domains at Vercel.** The database step deletes the domain rows; the Vercel project still has the hosts until they are removed there (`docs/TENANT_RESOLUTION.md`).
6. **Remove** the site in admin, typing the slug. Record the counts the audit entry shows.
7. **Stop billing.** End the organisation's licence and subscription through the organisation console or Stripe, as the organisation terms say. This runbook does not touch money.
8. **Confirm to the publisher in writing** that the site is closed, that the reader list was returned and that Akana keeps no copy outside its backups, which expire on the backup schedule.

## Undo

Until step 6, reinstate puts the site back as it was (domains, listings and members are untouched while suspended). After removal there is no restore: domains, listings and memberships would have to be set up again, and readers would rejoin as they open the site.

## Not covered here

The publisher's own data as an organisation (its members, licences, invoices) follows the organisation offboarding sweep (migration 0030, F-228). An individual reader who wants their account gone deletes it themselves from the Akana site.
