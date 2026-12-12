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

Akana is the controller of every reader's account and data on a branded site, as it is on the Akana site (privacy notice section 1, branded site agreement section 9, `docs/legal/white-label-agreement.md`). The publisher is not a controller of reader data while the site runs and Akana is not its processor. When the site closes, Akana shares the reader list with the publisher as a separate controller, under the agreement's Schedule 1. From the moment the publisher receives the list, it is the controller of its copy.

1. **Agree the end in writing**, or record the breach. Either side gives at least 30 days' notice in writing, or ends it at once for a serious breach not put right in 30 days, or insolvency (agreement section 12). Note the date and the reason.
2. **Readers are told first.** The publisher tells the site's readers at least 30 days before the site closes. The notice says their Akana account, what they bought and what they wrote stay with them on the Akana site, where they can sign in and download their work. The publisher shows Akana the notice before it goes out. If the agreement ended at once, Akana tells readers instead. Keep a copy of the notice.
3. **Suspend** when the notice period ends. Check the site shows as unavailable on each of its domains.
4. **Download the export** and send it to the publisher's named contact by the secure method agreed with them. It holds readers' email addresses: never send it as a plain email attachment or to a shared inbox. Delete your local copy once sent. Remind the publisher of its duties as controller of its copy (agreement section 9): tell readers within one month, honour objections, and do not assume the soft opt-in for marketing.
5. **Remove the domains at Vercel.** The database step deletes the domain rows; the Vercel project still has the hosts until they are removed there (`docs/TENANT_RESOLUTION.md`). Ask the publisher to remove its DNS records.
6. **Remove** the site in admin, typing the slug. Record the counts the audit entry shows.
7. **Stop billing.** End the site's fees as the order and the agreement say, and refund any fee paid in advance for a period after the end unless the agreement ended for the publisher's serious breach. This runbook does not touch money. Author licences for the publisher's books carry on under their own terms.
8. **Confirm to the publisher in writing** that the site is closed, that the reader list was sent and that Akana keeps no copy of the list outside its backups, which expire on their usual cycle.

## Undo

Until step 6, reinstate puts the site back as it was (domains, listings and members are untouched while suspended). After removal there is no restore: domains, listings and memberships would have to be set up again, and readers would rejoin as they open the site.

## Not covered here

The publisher's own data as an organisation (its members, licences, invoices) follows the organisation offboarding sweep (migration 0030, F-228). An individual reader who wants their account gone deletes it themselves from the Akana site.
