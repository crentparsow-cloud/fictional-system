# Phase B review list

Items Crent must confirm before launch. Each line is a decision already built, so a "no" means a change. Values and reasons are in AK_Phase_B_Decisions_2026-10-21.md. Tick each line when confirmed.

## Habit and persistence

- [ ] A pause keeps a streak for up to 3 days.
- [ ] "First shelf" means 3 finished programmes on one shelf.
- [ ] Words this month uses the word count method in the habit code, counted from the reader's own answers on the server. Only a count leaves it.
- [ ] A milestone image can be shared by tier 1 and 2 readers, with generic text that names no title.
- [ ] Item 14.4, the written review gate, is not done. It was left out on purpose.
- [ ] Usual-time reminders send at the time the reader chose and only for those who opted in.

## Reading tools

- [ ] The arrow keys move the paragraph marker. There is an off switch in the reading settings.
- [ ] Notes also highlight the passage they sit on.
- [ ] Print defaults to "without answers".
- [ ] The account JSON export does not yet include marks or then-and-now entries.

## Growth

- [ ] Referral links use no cookies. Attribution happens when the signed-in reader presses the button.
- [ ] STRIPE_COUPON_REFERRAL_FRIEND must be created in Stripe. While it is blank there is no 5 pound reduction on the two-person plans. Trial plans still get the extra days.
- [ ] A promotion code beats the referral coupon. Checkout takes one discount only.
- [ ] The 25 percent author share uses the net amount as its base, and is reversed on charge.refunded.
- [ ] Gift and bundle income is not in the royalty ledger.
- [ ] Workbook gifts (one a quarter from a paying member) sit at /send/<token>. Gift memberships sit at /gift/<token>. These are two different features and the routes were separated at integration.
- [ ] Book affiliate links: BOOK_AFFILIATE_TAGS is blank at launch unless you hold retailer tags.

## Conversion and billing

- [ ] Resuming a running pause bills a full month.
- [ ] Create the Stripe student coupon (50 percent, duration forever) and set STRIPE_COUPON_STUDENT. Until then the student price stays hidden.
- [ ] A student coupon wins over the referral coupon if a reader qualifies for both. A student cannot also use a code.
- [ ] WINBACK_ENABLED is off by default. It also needs a real POSTAL_ADDRESS.
- [ ] Bundle prices stay blank until staff set them. No bundle shows before then.
- [ ] The cancel flow now offers only a pause.

## Library and Studio

- [ ] The end-of-programme question is refused on safety-tier titles.
- [ ] Rail retention counts a step finished 7 or more days after it started.
- [ ] STUDIO_QA_DATES, STUDIO_QA_URL and STUDIO_VIDEOS are set for the author onboarding pack at /studio/start-here. Blank shows "Dates will be announced here", a note that the link will be sent, and no videos.
- [ ] The builder never publishes. Staff publish.
- [ ] Title requests store no email.

## Organisations

- [ ] The org_self_serve flag is off.
- [ ] VAT: organisation plans are exclusive of VAT, packs are inclusive.
- [ ] Church unlimited means 10000 seats.
- [ ] A pilot has a minimum of 51 seats.
- [ ] A pack licence lasts 50 years.
- [ ] There is no pilot-expiry email.
- [ ] STRIPE_PRICE_ORG_SMALL_YEARLY: set it if you want a pinned price, otherwise the app uses the table amount in test mode only.

## Public pages

- [ ] SEARCH_INDEXING=on at launch. While blank every public page stays noindex.
- [ ] Set NEWSLETTER_SENDING_DOMAIN and NEWSLETTER_BATCH_SIZE.
- [ ] The newsletter holds until EMAIL_MODE=live and a real POSTAL_ADDRESS are set.
- [ ] The Book Club Hub excludes wellbeing titles, demo titles and titles with no first unit.
- [ ] Bio style errors flag the author but do not block saving.

## Platform

- [ ] Set VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY and VAPID_SUBJECT for web push. Blank turns push off quietly.
- [ ] Set QUOTE_IMAGE_SECRET for quote images. Blank hides "Make a quote image" and the endpoint answers 404.
- [ ] Feature flags default off. Turn on in /admin/flags: reader_passkeys, web_push, programme_friends.
- [ ] Passkeys are a second check, not passwordless sign-in.
- [ ] Exercise sending covers only the free-unit exercises of tier none titles.
- [ ] 35 analytics events for Phase B features were added in the hardening round (PR 8). Check the event list in docs before launch.

## New environment variables

All are optional and the feature degrades quietly while blank.

- [ ] TENANT_SIGN_IN (F-133). Set to 1 to let tenant hosts offer reader sign-in. Blank means off everywhere.
- [ ] STRIPE_PRICE_ORG_SMALL_YEARLY
- [ ] STRIPE_COUPON_REFERRAL_FRIEND
- [ ] BOOK_AFFILIATE_TAGS
- [ ] STRIPE_COUPON_STUDENT
- [ ] STUDENT_EMAIL_SUFFIXES (blank uses .ac.uk and .edu)
- [ ] WINBACK_ENABLED
- [ ] STUDIO_QA_DATES
- [ ] STUDIO_QA_URL
- [ ] STUDIO_VIDEOS
- [ ] SEARCH_INDEXING
- [ ] NEWSLETTER_SENDING_DOMAIN
- [ ] NEWSLETTER_BATCH_SIZE
- [ ] VAPID_PUBLIC_KEY
- [ ] VAPID_PRIVATE_KEY
- [ ] VAPID_SUBJECT
- [ ] QUOTE_IMAGE_SECRET

## Other things found at integration

- [ ] Four new daily or monthly crons are in vercel.json: membership upkeep, win-back, org monthly report and newsletter send. Check CRON_SECRET is set wherever they run.
- [x] Migrations 0049 to 0066 were applied to staging and production on 22 October 2026, 0069 and 0070 on 30 October, and 0067, 0068, 0071 and 0072 on 7 November. Both databases are at 0072.
- [ ] The workbook-gift preview function was renamed workbook_gift_preview in migration 0053 so it does not clash with the gift membership preview in 0054.
- [ ] The Stripe webhook now runs gift and bundle handling first, then the existing handler, then the growth handler. Test one gift purchase, one bundle purchase and one referral in the Stripe sandbox before launch.

## Demo period switches to reverse before launch

These were turned on for the demo period only (Crent, 30 October 2026). Each must be reversed before launch.

- [ ] Demo titles fully open to signed-in readers. Make app.demo_fully_open() return false in a new migration (it is defined in 0070_demo_fully_open.sql) and make demoFullyOpen() in apps/web/lib/demo-period.ts return false. Update the tests in supabase/tests/0070_demo_fully_open.sql and apps/web/lib/demo-period.test.ts to match. Demos then show only their free first part again, with "Demo titles cannot be bought".
- [ ] The prepared switch for the item above is supabase/launch/demo_period_off.sql. Copy it into the next numbered migration at launch; it is not applied by the migration runner.
- [ ] themes.min_books is set to 1 on staging and production. Set it back to the launch value.
- [ ] 135 demo and Maya Vaughn titles are set live (115 demos, of which 18 are faith titles with no theological review, and 20 Maya Vaughn titles). Decide which stay live at launch and take the rest down.
- [ ] The programme_friends flag is on in staging. Decide whether it stays on before production.

## Findings from the external static audit (received 31 October 2026)

An outside reviewer read the core code (sealing, answers, checkout, webhook, tenancy, validator) without running anything. Four findings stand and are not yet closed. The rest of the report either confirmed the design or described work done since (Phase B, hardening, Stripe test purchases, publishing).

- [ ] Accessibility: nobody has done the manual keyboard and screen reader pass on the signed-in player (docs/ACCESSIBILITY.md). Until it is done and the defects closed, /trust must not claim WCAG AA.
- [x] Shared identity on tenant hosts (F-133): decided on 20 November 2026. The reader signs in on the tenant host. Built behind a flag on branch f133-tenant-signin (migration 0073), off by default, not applied anywhere. The decisions to confirm are under "Tenant sign-in (F-133)" below.
- [x] Progress durability: done on 7 November 2026 (migration 0071 and apps/web/lib/progress-client.ts, PR 11). One-off kinds are stored once and client writes queue and retry on the device.
- [ ] Runtime headers: the Content-Security-Policy header was confirmed at runtime on the hardening-2 preview on 7 November. Still to confirm on the live site in a browser: the auth cookies are __Host- scoped.
- [ ] Refund path: charge.refunded revokes entitlement in code, but a refund has not been exercised end to end with a test card. Run one refund and one cooling-off cancel in the Stripe sandbox alongside the approved live test purchase.

## Tenant sign-in (F-133)

Built on 20 November 2026 on branch f133-tenant-signin. Migration 0073. Off by default and not applied to any database. The design, the threat model and the go-live clicks are in docs/TENANT_SIGN_IN.md. Confirm each of these before it is switched on for any tenant.

- [x] Staging test on the real Supabase, 5 and 6 December 2026: sign-in by code, an answer saved, the scoped session, sign-out and the two-step refusal all behaved as designed (docs/TENANT_SIGN_IN.md section 9E). The work now sits on branch f133-tenant-signin-v2, cut from main after the review fixes. Not run: the six codes in an hour check and the two-step sign-out within an hour.
- [ ] Production order: 0074 to 0077 are already on production, so 0073 will be applied after them there. The database suite passes in that order as well.
- [ ] The decision itself: a reader signs in on the tenant's own domain, with one shared Akana account. The same email is the same account on the Akana site and on every tenant site.
- [ ] Privacy notice: the wording for shared identity needs the lawyer. It must say that an account made on a tenant site is an Akana account, that Akana is the controller, that the tenant cannot read answers, and that the same email signs in on other sites powered by Akana. The sign-in page already says this in plain words; the notice must match it.
- [ ] Consent wording: the health data consent page on a tenant site changes one sentence (consent is withdrawn "on the Akana site, under You", because a tenant site has no You page) and adds that the tenant cannot read what is written. The lawyer should see it. The consent version recorded is the same as on the Akana site (health-2026-10).
- [ ] Emails come from Akana, not the tenant. The sign-in email is Akana's template. It names the tenant's site, carries a code and no link, and names no workbook. Tenant-branded email is not built.
- [ ] No checkout on tenant hosts yet. Only what is free opens: the free part of a listed title, and demo titles in the demo period. Paid parts say "Not on sale on this site yet". No membership either.
- [ ] The access token hook must be enabled in Supabase before the flag is switched on for any tenant, on staging first. It must never be disabled while any tenant has sign-in on. Switch sign-in off first, which signs those readers out.
- [x] Changed by the rework after the first red team pass: no tenant URL goes in the Supabase redirect allow list. There is no link and no callback on a tenant host. The reader types Akana's own code, which is good for that tenant and address only.
- [ ] Only platform owners can switch sign-in on or off for a tenant (/admin/white-label, the tenant, "Reader sign-in on this site"). Confirm that is the right role. After the second red team pass the database also asks for a second factor in the owner's session and a reason every time.
- [ ] An account with two-step sign-in cannot sign in on a tenant site and is told to use the Akana site. Changed after the second red team pass: a reader who turns on two-step sign-in while signed in on a tenant site is signed out there within the hour. Confirm that is acceptable for now.
- [ ] A workbook on the Faith and Spirituality shelf cannot be read on a tenant site yet, because faith consent is not built there.
- [ ] On a tenant site there is no export, deletion, consent withdrawal, Today, habit, friends, push, gifts, referrals, marks or saved reading place. The account page links to the Akana site for export, deletion and consent. Confirm readers of a tenant site should be sent to the Akana site for those.
- [ ] Reader activity on tenant sites is not counted in the funnel figures.
- [ ] Open risk to accept, narrowed by the rework: someone who takes over a tenant's domain can put up their own sign-in page and ask readers for the emailed code. The code is now Akana's own, for that tenant and address. It opens that reader's work in that one tenant and nothing else: not the Akana account, not another tenant. The email names the site that asked. See docs/TENANT_SIGN_IN.md section 7.
- [ ] New after the second red team pass: a reader who has ever withdrawn health data consent cannot give it again on a tenant site. They are sent to the Akana site, under You. Confirm the wording ("This consent cannot be given on this site. Manage this on the Akana site, under You.") and that the lawyer is content with it.
- [ ] New, and needs a decision: withdrawals are recorded from migration 0073 onwards (a new table, health_consent_withdrawals). A withdrawal made before 0073 is applied left no record, so a tenant session could record consent once for such an account. Either accept that, or before go-live ask every account with no health consent on record to consent on the Akana site first. Nothing in the data can tell the two apart.
- [ ] New: while an account's deletion is pending it is read only on tenant sites too. The tenant site says only that the account cannot be added to there, and links to the Akana site. It does not say a deletion is pending.
- [ ] New: asking for a code on a tenant site is limited to five an hour per site and address by the database itself, and is refused outright if the rate limit counter is down or LEAD_HASH_SALT is missing. So a limiter outage stops tenant sign-in until it is fixed. The Akana site's sign-in is unchanged and still lets readers in during such an outage. Confirm that trade.
- [ ] Ten things could only be proved on the real Supabase (docs/TENANT_SIGN_IN.md section 10). Run the staging test in section 9E before production.

## Syracuse Program review of 21 November 2026

The report is the project doc claude/akana-syracuse-review-2026-11-21.md. The code fixes are on branch review-fixes (migrations 0074 to 0077). These are the items that code cannot close.

### Settings only Crent can change

- [ ] Supabase production, Authentication, URL Configuration: remove `https://akana-one.vercel.app/**`, the preview wildcard and the localhost entry. Keep the one exact callback (H4).
- [ ] Supabase production, Authentication, Sessions: set an inactivity timeout and a time box (M6).
- [ ] Supabase production, Authentication, Attack Protection: turn on a CAPTCHA with a non-puzzle route, and set its keys in the app (M5).
- [ ] Vercel: move the team to Pro before launch, set a spend limit with pause, and give production its own CRON_SECRET (M33). Hobby allows no spend cap and no test traffic.
- [ ] Stripe: add the dispute, refund.failed and payout.failed events to the two webhook endpoints. Until then the new handling does nothing (M10, L7).
- [ ] Resend: create the webhook to /api/email/resend for bounces and complaints and set RESEND_WEBHOOK_SECRET (M17).
- [ ] Set SECURITY_CONTACT (M28), EMAIL_REPLY_TO as the support address (M12), and NEXT_PUBLIC_COMPANY_NUMBER once the company exists.
- [ ] Backups: do the restore test and the off-site copy of uploaded files (L8).
- [ ] GitHub: turn on required status checks for main, and Dependabot alerts (M27).

### Decisions and paperwork, with the solicitor and accountant

Drafts are in docs/compliance. All are unsigned.

- [ ] Sign the data protection impact assessment before wellbeing titles take answers from anyone outside the team (H5).
- [ ] Adopt the breach plan: name the roles and choose where the log is kept (H6).
- [ ] Legal pages: company name, number, address and ICO registration are stated as fact today. Correct them or make them true (M12, M25). Gift and bundle terms (M13).
- [ ] Decide: the age gate (M32), win-back email opt-out (M24), whether Google sign-in, Sentry and web push are on at launch and named in the notice (M22), whether Ireland opens at launch (M25), gift emails to people who are not users (M31), the cookie table (M23).
- [ ] The solicitor's written view on the Online Safety Act (M15). The accountant's view on HMRC platform reporting for author payouts (M16).

### Decisions built into the fixes, to confirm

- [ ] Staff actions in the database now need a second-factor session and a row in platform_roles. A staff member with only the claim is refused everywhere, at once.
- [ ] A reader who has turned on two-step sign-in must pass it before answers, marks and export will load.
- [ ] Sign-in and export are refused when the rate limit counter cannot be kept. An outage of the counter stops sign-in until it is fixed.
- [ ] A dispute suspends what the payment gave until it is won. A cooling-off cancel takes back the referrer's reward.
- [ ] One live membership per reader. A second checkout that completes is cancelled and refunded by the webhook.
- [ ] Erasing an account removes its uploaded files only where the person is or was a member of that organisation.
- [ ] Retention periods are off until set. Money, consent, deletion and staff-privilege audit rows are never pruned. A legal hold stops every prune.

### Fix plan 2 decisions to confirm

- [ ] Batch 6, tenant checkout royalty: a sale on a tenant site earns the own-link rate when the title's publisher owns that tenant, otherwise the normal sale rate (set in the database, 0083). Today a real tenant lists only its own organisation's titles, so every tenant sale is at the own-link rate.
- [ ] Batch 6: a title the reader's Akana account holds opens in full on a tenant site only while checkout is on for that site. With checkout off, the site shows the free part only, as before, and the title opens on the Akana site.
- [ ] Batch 6: a reader buys on a tenant site only after accepting the current reader terms at /welcome; checkout does not record a second acceptance there (the Akana site records one at checkout).
- [ ] Batch 6: tenant sites sell the single-person membership plans only; the shared plans are bought on the Akana site. The Akana site's trial rule applies. Promotion codes may be typed on Stripe's page; the /code page, student and referral offers are not carried to tenant sites.
- [ ] Batch 6: at most 10 checkouts an hour per reader from tenant sites, counted in the database.
- [ ] Batch 6: a demo site, and a tenant that is its own seller of record, never get Akana checkout.

### Still open in code

- [ ] Nonce-based content security policy (M26). Zod 4 upgrade, assessed in docs (M30). Share previews on pages other than workbooks (L11).

### Before launch at tier 4

- [ ] An outside, human-led penetration test. The manual accessibility pass. A signed-out probe of the live app once the plan permits testing.


## Fix plan 2 decisions to confirm

- [ ] Batch 1 (RT-01): a seat invitation can now be taken only by an account with the invited email address. Before, a reader could take a work invitation with a personal account. Confirm, or ask for a "use another address" step.
- [ ] Batch 1 (RT-02): someone the organisation removed cannot rejoin through the same join link; an invitation still brings them back. People who left by themselves can still use the link.
- [ ] Batch 1 (AS-02): five code tries per sign-in email (as on tenant sites) and 20 tries an hour per IP, the same figure as the existing sign-in limit per IP. Both in the database (rate_limit_rules signin_code_ip).
- [ ] Batch 1 (AC-01): publishers may still choose "I wrote it" or "we hold the rights"; only Akana editors and owners can set or undo public domain. The Studio form hides that choice from everyone else.
- [ ] Batch 1 (AC-06): Explore shows start and finish counts only once a title has social_proof_min starts (100 today), so the Explore rails fall back to title order until then. Finishes set by hand before 0078 were reset.
- [ ] Batch 1 (AS-04): "Get the book" follows only the bookshops in apps/web/lib/retailer-hosts.ts. Add a shop there before an author's link to it will work.
- [ ] Batch 1 (AS-05): HSTS preload and includeSubDomains go to AKANA_HOST, its www name and the NEXT_PUBLIC_SITE_URL host only, read at build time. Check AKANA_HOST is set for the production build.
- [ ] Batch 1 (AC-10): the three tenant secrets tables stay in public. The session store reads one through the Data API, and other batches name them there.


- [ ] Batch 2 (MO-02): annual payments already in a closed pool month stay counted in that month; the 12-month spread applies to annual payments in open months and all new ones. Organisation licence receipts are not spread.
- [ ] Batch 2 (MO-06): a yearly renewal's cooling-off window opens at the start of the renewed year (period start), not when the invoice was paid, on the page, the webhook and the refund alike. The cancel page works the period start out as one year before current_period_end.
- [ ] Batch 2 (MO-05): cooling-off ends at midnight London time at the end of the 14th day after the contract day. Solicitor to confirm (legal-corrections K2).
- [ ] Batch 2 (MO-03): of two paid purchases of one title, the one whose webhook asks second is refunded in full and access stays on the other. Checkout expires an open session for the same title in another tab.
- [ ] Batch 2 (MO-07): a refused organisation sign-up is cancelled and refunded in full at once, with a staff alert; a refused group licence payment is refunded in full.
- [ ] Batch 2 (MO-10): a gift or bundle dispute that is won does not restore the gift or bundle; staff decide.


- [ ] Batch 3, PO-04: a deletion request sets live memberships to end at period end at once (undone if the deletion is cancelled), and the job refunds in full any membership invoice paid on or after the request.
- [ ] Batch 3, PO-06: new retention defaults (0080): ended check-in partner addresses 6 months, unconfirmed newsletter sign-ups 1 month, expired invitations and ended gift addresses 3 months, tenant sign-in codes 1 day, email send claims 13 months, terms and checkout consent records 72 months after deletion; audit log 90 days (ordinary entries only).
- [ ] Batch 3, PO-02: on erasure, an author's record stays as "Former author" (published workbooks point at it) and comments keep their text with the name "Former member"; the contact form message text is replaced, not deleted.
- [ ] Batch 3, PO-07: the data protection acknowledgement email goes at most once a calendar month per address, to stop the open form being used to send mail.
- [ ] Batch 3, PR-05: kept version `health-2026-10` with the Akana text on both sites, rather than a new version that would ask every reader again.
- [ ] Batch 3, AC-08: removing a tenant needs it suspended and exported first; readers keep their Akana accounts and work; 30 days' notice to readers proposed.


- [ ] Batch 4 (PR-02): signed-out marketing pages are kept at the edge for five minutes (stale for a day while refreshed). Only en-GB renders are stored; a US visitor may be shown the stored en-GB spelling, because Next replaces any Vary the proxy sets.
- [ ] Batch 4 (ST-04): a reminder run mails at most 400 readers, 10 at a time, and starts no new batch after 45 seconds; the rest go 15 minutes later.
- [ ] Batch 4 (ST-08): the publisher roll-up keeps closed months in a table rebuilt by the nightly ops sweep; a milestone backdated into a closed month shows after the next sweep.

## Fix plan 2 decisions to confirm

- [ ] Batch 5: Akana for groups lives at /for-groups, because /groups is the reader's own groups tab. It sells the six-place licence only when group_self_serve is on (seeded off); a cancelled checkout returns there, a paid one lands on /org/start?done=group.
- [ ] Batch 5: with group_self_serve off, /for-groups says "Coming soon" and offers no sign-up, as no lead form for groups exists.
- [ ] Batch 5: the group licence (org start and /for-groups) asks for the single workbook's immediate-access consent, recorded as a workbook checkout consent row. The Group and Teams subscriptions keep their existing renewal tick and pro rata words; no new consent was added there.
- [ ] Batch 5: churches can buy the small organisation plan as "a charity, a church or a community group" (org kind charity). The church bands stay in the table, off sale, for existing records.
- [ ] Batch 5: page views (PR-14) are kept 13 months, as the funnel totals, with a source group and utm_source only. Staff read them through page_view_summary; no admin screen yet.
- [ ] Batch 5: earnings and payments are one Studio page, /studio/money; the old addresses redirect.
- [ ] Retest fixes (0084, RX2-1): an erased reader's receipts, royalty lines, terms versions and approved guides stay, with the link to the person set to null; no keyed hash is kept for them (purchases already lose the link the same way).
- [ ] Retest fixes (0084, RX2-2): a function created in public loses PUBLIC's execute through an event trigger (ALTER DEFAULT PRIVILEGES cannot do it for one schema). If Supabase refuses the event trigger, the migration says so and the 0084 test's allow list still catches a miss.
- [ ] Retest fixes (0084, RX2-3): page view utm tags kept as they are: newsletter, email, google, bing, duckduckgo, facebook, instagram, linkedin, twitter, x, threads, bluesky, mastodon, reddit, tiktok, youtube, pinterest, whatsapp, substack, podcast, partner, author, publisher. Any other tag is counted as "other".
- [ ] Retest fixes (0084, AC-03): the licence report and the monthly email say "Nearly everyone" instead of the started figure when fewer than the threshold did not start.
- [ ] Retest fixes (0084, RX2-5): tenant checkout sessions can be paid for 30 minutes. A tenant sale paid after the site was suspended or its checkout switched off is refunded in full and not fulfilled.
