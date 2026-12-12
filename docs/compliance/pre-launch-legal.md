# Pre-launch legal checklist for the 2027 launch

Prepared 12 December 2026, after build round 3. Akana opens to the public in 2027, so this list works to the law as it will stand then, including the subscription rules in force from 1 January 2027. It brings together every legal item that only Crent can do and every legal item still open after round 3. It is working material, not legal advice.

**How to use it.** Tick each box when done and write the date beside it. Items marked **Live gate** must be done before Stripe goes live or the site opens to the public. Click-by-click steps come from the repository, the round 3 batch reports or the provider's own guidance, checked on 11 and 12 December 2026. Where the repository does not record a provider's screens, the step says so. Screens change, so if a step does not match, look for the nearest equivalent.

**Where round 3 stands.** Batches L1 (migration 0087), L2 (0088) and L3 (0089) are built, tested and committed on branches build-L1, build-L2 and build-L3. None is merged or applied to a database yet. L4 is this document and three others, with no code. The batch reports are `scratchpad/legal/BUILT-L1.md` to `BUILT-L4.md`. Round 3 part B (12 December 2026) added two more on branch build3: money and subscriptions (Agent M, migration 0090, `BUILT-M.md`) and governance and safety (Agent G, migration 0091, `BUILT-G.md`). Items part B closed are ticked below with the date.

**Order.** Section M first, because the other items assume round 3 is live. Then section A, because the company number and the ICO registration appear in every document.

## M. Merge round 3

- [ ] **M1. Merge the four branches and apply the migrations in number order:** 0087, then 0088, then 0089, then part B's 0090 and 0091, first on staging, then production. Use the Supabase SQL editor as for earlier migrations (handover notes): open the project, **SQL Editor**, paste the file, **Run**. The batches checked that none of the three redefines a function another one changes. 0088 redefines `app.prune_retention` and `app.winback_claim`; 0089 redefines `record_ops_event`; 0087 touches neither. 0091 redefines `app.prune_retention` again (0088's steps kept, three added), `app.submit_support_message` (one new topic) and `app.org_terms_acceptances_guard` (0089's rules kept). Apply 0091 after 0088 and 0089, never before.
- [ ] **M2. Expect every reader to accept the terms again.** 0087 moves the reader terms to reader-1.1, in force when the migration runs. Readers see the new terms on their next visit.
- [ ] **M3. Check the daily jobs run on production.** Vercel, project **akana**, **Settings**, **Cron Jobs**: `/api/membership/reminders` at `41 8 * * *` and `/api/ops/sweep` at `23 4 * * *`. `CRON_SECRET` must be set under **Settings**, **Environment Variables**. Without the first, no subscription reminders or cooling-off notices go out. Without the second, nothing is pruned and no book comes off sale when its licence ends.
- [ ] **M4. Set an alert address.** `OPS_ALERT_TO`, or `LEADS_NOTIFY_TO`, in Vercel, so licence-end alerts and failed cancellation emails reach someone by email. They also show on `/admin/ops`.

## A. Company and identity

- [ ] **A1. Register the company at Companies House.** Live gate.
  1. On GOV.UK, search "Set up a private limited company" and choose to register online.
  2. Sign in or create a GOV.UK One Login. Directors verify their identity as part of the service.
  3. Enter the company name. A private limited company's name must end in "Limited" or "Ltd". The documents say "Akana Holdings" today, on Crent's instruction. Once the registered name is known, the identity line in every document, `apps/web/lib/company.ts` and the email footer must change to the exact registered name.
  4. Registered office: the documents give 128 City Road, London EC1V 2NX. Use it only if Akana has an arrangement for that address. If the address changes, every document changes with it.
  5. Add the director, shareholders and people with significant control, choose the business activity codes, and pay the fee (£100 online from 1 February 2026, GOV.UK).
  6. Keep the certificate of incorporation.
- [ ] **A2. Show the company number.** After A1 and M1.
  1. Vercel dashboard, project **akana**, **Settings**, **Environment Variables**.
  2. Add `NEXT_PUBLIC_COMPANY_NUMBER` with the number, for **Production** and **Preview**. **Save**. After L2, the same variable also puts the number in every email footer. No second variable is needed.
  3. **Deployments**, then build production fresh from git. A plain redeploy can keep old values (handover note).
  4. Check that the site footer, `/accessibility`, `/legal/terms` and a test email show the number.
  5. The Supabase sign-in email templates are built separately and will not show it (BUILT-L2, open 5). Rebuild and paste them again if they should.
- [ ] **A3. Pay the data protection fee.** Live gate.
  1. Go to ico.org.uk/fee and choose to register and pay.
  2. Answer the self-assessment questions. Most small organisations pay £52 or £78 a year (GOV.UK). The form shows the exact figure and any direct debit discount.
  3. Pay and keep the registration number. The privacy notice already says Akana is registered.
- [ ] **A4. Set the contact details.** Live gate. In Vercel Production variables: `EMAIL_REPLY_TO` (the support address that fills [support email] in every document), `POSTAL_ADDRESS` (the email footer address; marketing and progress mail is refused until it is real) and `SECURITY_CONTACT`. Build fresh after.
- [ ] **A5. VAT.** Decide whether to register, and whether interactive workbooks are zero-rated e-publications or standard-rated electronic services (LAW.md section 11 marks this uncertain). If registered, the VAT number must appear on the site (E-Commerce Regulations reg 6). Crent, with an accountant if one is used.
- [ ] **A6. Trade mark clearance for AKANA** (launch checklist O4).

## B. Subscriptions (DMCC Act Part 4 Chapter 2, from 1 January 2027)

- [ ] **B1. Confirm the regulations are made.** On legislation.gov.uk, search "subscription contracts" and check the 2026 regulations show as made, with 1 January 2027 as the start date. On 11 December 2026 only the draft was found (LAW.md 3a). If the date or the content changed, tell the agent so the terms, help pages and emails follow.
- [ ] **B2. Read the notices against the made regulations.** Schedule 23 Part 3 and reg 34. Preview the trial, yearly (early and final), six-monthly and cooling-off emails in `packages/emails`, or send them with `EMAIL_MODE=test`.
- [ ] **B3. Test end to end in Stripe test mode** (Phase B item PB-A3). Use a Stripe test clock. One trial that converts, one yearly plan that renews, one monthly plan reaching six months, and one cancel within 14 days. Check each email arrives with the right date and price, that a send record exists in `email_claims`, and that the cancel refunds the unused days. Stripe's "Upcoming renewal events" setting no longer decides the timing, so any value is safe (BUILT-L1).
- [ ] **B4. Keep membership sales off on branded sites.** The branded-site join path has no key information block or payment box yet (BUILT-L1, open 1). Do not switch tenant checkout on for any site after 1 January 2027 until it is built.
- [ ] **B5. Decide on discounted first payments.** A friend's invitation can make the first monthly payment cheaper. That may count as a discounted period, which would need a cooling-off notice when the full price starts. None is sent (BUILT-L1, open 2).
- [ ] **B6. Consumer organisers of organisation plans.** Their renewal reminders (0031) were not re-checked against the new rules (BUILT-L3, open 6). Ask the agent to check them before the first consumer organiser pays in 2027.
- [ ] **B7. Price changes.** Before any price change for existing members or organisations, email them at least 30 days ahead. Nothing in the code sends it. If the monthly price changes, also update the £7.99 example in the reader terms, refund policy, help page and `lib/checkout-consent.test.ts`.

## C. Data protection

- [ ] **C1. Sign the DPIA** (`docs/compliance/dpia-draft.md`, step 7). Live gate for wellbeing and faith titles. Decide its open points first: sealing key storage (risk 2), sealed and unmonitored answers on mental health titles (risk 7), the age approach (step 6.3) and the device visit counter (risk 24).
- [ ] **C2. Confirm the retention periods** in `public.retention_periods` (defaults from 0076, 0080 and 0088). Read privacy notice section 8 and say yes or change them.
- [x] **C3. Add the missing retention periods.** Done 12 December 2026 (0091): payment acknowledgements go with their checkout consent, 6 years after the account is deleted; organisation terms acceptances 6 years after the organisation is deleted (or, for an order never completed, the account); moderation records 6 years. Privacy notice section 8 says so. Review 3 (0091): the send records of subscription notices are now kept 6 years; other email send records 13 months. Privacy notice section 8 says so.
- [ ] **C4. Adopt the breach plan** (`docs/compliance/breach-plan.md`). Name who decides and who reports. Choose where the breach log lives.
- [ ] **C5. Confirm where the database is.** Supabase dashboard, the production project, **Project Settings**, **General**, read the region. The privacy notice says London (AWS eu-west-2). If it is anywhere else, the notice must change.
- [ ] **C6. Sentry.** If error reporting will be on: note the Sentry data region (the notice says "EU or United States"). Keep `NEXT_PUBLIC_SENTRY_REPLAY_ON_ERROR` blank, because the notice says we do not record sessions. Add Sentry to Annex 2 of the organisation DPA, or keep Sentry off.
- [ ] **C7. Processor agreements.** For Supabase, Vercel, Resend and Sentry, find each provider's data processing agreement on its legal pages, accept or sign it as it requires, and save a dated copy. The repository does not record how each provider offers it.
- [ ] **C8. Transfer mechanism for each US provider.** Search each company on the Data Privacy Framework list (dataprivacyframework.gov) and note whether it is certified with the UK Extension. If not, note which transfer terms its DPA uses (IDTA or UK Addendum). File the result.
- [ ] **C9. Supabase security settings** (review items H4, M5, M6). Supabase dashboard, **Authentication**: tighten the redirect allow list (test on staging first; do not remove `https://akana-one.vercel.app/**` until the replacement works), set session limits, turn on CAPTCHA.
- [ ] **C10. Restore test** (review L8). Restore a backup to a scratch project and check readers' work opens. Keep a copy of the sealing keys apart from the backups.
- [ ] **C11. Google sign-in.** After M1 the script loads only when "Continue with Google" is pressed, so no consent step is needed. When the Google OAuth client exists, set `NEXT_PUBLIC_GOOGLE_CLIENT_ID` and build fresh. On staging, open `/sign-in` and check in the browser's network tab that nothing loads from accounts.google.com before the press.
- [ ] **C12. Fix the pricing FAQ line on Google.** `lib/pricing-page.ts` still says "Google's sign-in script loads on the sign-in page". After L2 it loads only when the button is pressed (BUILT-L2, open 2). Ask the agent to change it.
- [ ] **C13. Win-back.** After M1 and A4, `WINBACK_ENABLED` can be set: the refusal at sign-up, the switch in You and the send-time check exist. Readers who signed up before L2 have only the You switch and the unsubscribe link.
- [ ] **C14. Ireland.** Decide whether Ireland opens at launch. If it does, EU GDPR may apply, with an EU representative (LAW.md 5). If not, close the market in `lib/markets.ts`.
- [x] **C15. Branded site administrators** can read each site reader's internal account number, role and join date (`tenant_members` policy, 0001). Done 12 December 2026: privacy notice section 5 now says so. If you would rather narrow the policy to counts only, ask the agent before the first real publisher site.

## D. Online Safety Act

- [ ] **D1. Name the person accountable for online safety and adopt the two assessments** (`docs/compliance/online-safety-assessment.md`, section 7). Live gate.
- [x] **D2. Write a short moderation procedure.** Done 12 December 2026: `docs/compliance/moderation-procedure.md`. Adopt it with the assessments in D1. Actions are logged in `moderation_actions` and the audit log; reports stay in the support inbox under their topic.
- [x] **D3. Staff tools and report links.** Built 12 December 2026 (0091): `/admin/moderation` removes a gift message, check-in note, partner reply or certificate link, stops one feature for a sender, and suspends or restores an account, each with a reason, a log row, an audit row and an email to the person. "Report it" links are on the gift claim page, the certificate page and beside partner replies.
- [ ] **D5. Give the support team their roles.** Whoever reads reports needs the `support` platform role (or editor or owner) and a second factor. Suspending and restoring an account is for owners and editors.
- [x] **D6. Reader terms section 13.** Done 12 December 2026 in review 3, inside version 1.1 (not yet applied anywhere): the three "Report it" links, and that staff may remove a message, stop a feature for a sender, and suspend and restore an account, with the email, the appeal and the 14 days.
- [ ] **D4. Diary the reviews:** three months after opening, then yearly, and before any feature that lets people send or post to each other.

## E. Organisations (Akana for Business)

- [ ] **E1. The organisation terms and DPA come into force on 26 December 2026** (0089). Self-serve sign-up takes no order before then, and stays behind the `org_self_serve` and `group_self_serve` flags.
- [ ] **E2. Record written agreements.** For each pilot or invoiced organisation, get the agreement by email or a signed quote. Then **Admin**, **Business**, the organisation, **Organisation terms**: enter how it was agreed, tick the box, press **Record agreement**. Licences, pilots and billing are refused until this is done.
- [ ] **E3. Set organisation prices** before a real organisation signs up.
- [ ] **E4. Decide a liability floor for free pilots.** The terms cap liability at fees paid in the previous 12 months, which is nil during a free pilot (FIXED-B, left open 2).
- [x] **E5. When the organisation terms change.** Built 12 December 2026 (0091): an owner of the organisation sees a notice on the console and accepts the new pair under **Terms** (`/org/terms`). The acceptance is recorded like the first one, and staff see it on the organisation's admin page. Until an owner accepts, or staff record a written agreement, staff cannot record a new licence, pilot or billing for it. Email the owners yourself when a new version is published; nothing sends that automatically.
- [ ] **E6. Manual emails until built:** a pilot-expiry email (Phase B PB-O3).

## F. Authors and publishers

- [ ] **F1. Approve author licence 1.0.0.** Live gate for third-party titles. After M1: sign in to `/admin` as the platform owner with the second factor. **Admin**, **Authors**. Under **Licence text**, check that version 1.0.0 says "Hash matches the file". Type a reason, for example "Licence 1.0.0 approved for launch", tick the box and press **Approve version 1.0.0**. Until then nobody can sign for a real book.
- [x] **F2. When a licence ends,** the nightly sweep takes the book off sale and out of membership and alerts staff. Done 12 December 2026 (0091): the owners of the licensee organisation are emailed once each, logged in `email_claims`. Still open: members who lose the title from the membership are not emailed (BUILT-L3, open 3).
- [ ] **F3. HMRC platform reporting.** The licence records that Akana licenses rights and does not report as a platform operator. Read HMRC's manual IEIM901540 to IEIM901560 and confirm, or take advice (LAW.md 9).
- [ ] **F4. Royalties on theme bundles and gift memberships.** None are paid today and the licence says so. Decide whether that stays.
- [ ] **F5. Royalty rate changes** need 30 days' email notice to authors. Nothing sends it automatically.
- [ ] **F6. Publish page figures.** "Every Friday", "14 day refund window" and "£10" are written into the page, not read from settings. Change both together if a setting changes.

## G. Branded sites for publishers

- [ ] **G1. Sign the branded site agreement** (`docs/legal/white-label-agreement.md`) with each publisher before its site opens to readers. Agree the order in writing: site name, web addresses, books, fees and start date. The suspension and notice periods in it (fees 30 days overdue plus 14 days after a written request; 30 days' notice to end) are Akana's choices for Crent to confirm. The liability cap is the fees paid in the previous 12 months, so a free site has a nil cap (same point as E4).
- [x] **G2. Correct the offboarding runbook.** Done 12 December 2026: `docs/TENANT_OFFBOARDING.md` now says Akana is controller, follows section 12 of the agreement and reminds the publisher of its duties for its copy of the list.
- [ ] **G3. Admin button for tenant checkout.** `set_tenant_checkout` has no button yet (`docs/TENANT_CHECKOUT.md`, section 6). See also B4.
- [ ] **G4. Penetration test before the first paying publisher site** (launch checklist T13).

## H. Consumer items left open

- [ ] **H1. Gift checkout** records no immediate-access box. The terms avoid the problem by giving the buyer a full refund within 14 days, claimed or not. Keep that, or ask for a box.
- [ ] **H2. Staff refund duties.** Gift cancellations, faulty-content refunds, takedown refunds and "charged but no access" are staff actions in the refund console. Make sure someone can do them within 14 days of agreeing (Consumer Rights Act s.45).
- [ ] **H3. Known gaps to fix later:** partial refunds send no email; a won dispute on a gift or bundle is not restored automatically; the gift recipient email shows an "Email settings" button a non-user cannot use.
- [ ] **H4. Settings the help pages repeat.** If the membership grace period (7 days) or trial lengths change in config, update help/membership and the reader terms the same day.
- [ ] **H5. US copyright notices.** If US sales open, decide whether to register a designated agent with the US Copyright Office. The UK takedown route is in place.

## I. Before Stripe goes live

- [ ] **I1. Manual accessibility pass** (launch checklist M9), then check the `/trust` accessibility line matches.
- [ ] **I2. Every live gate above done.** Then follow the live switch steps in `docs/LAUNCH_CHECKLIST.md` section 3, including a first live purchase and refund.

## Sources

- Company registration fee: GOV.UK, "Companies House fees are changing from 1 February 2026".
- Data protection fee: GOV.UK, "Data protection fee: how much it costs".
- Law: `scratchpad/legal/LAW.md` (subscription regime, data protection, PECR, Online Safety Act).
- Open items: `scratchpad/legal/FIXED-B.md`, `FIXED-C.md`, `FIXED-P.md`, `FIXED-S.md`, `BUILT-L1.md`, `BUILT-L2.md`, `BUILT-L3.md`, and the handover of 11 December 2026.
