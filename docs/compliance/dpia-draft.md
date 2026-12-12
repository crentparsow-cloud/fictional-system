# Data protection impact assessment: Akana reader workbooks

Version 2, prepared 11 December 2026. Unsigned. Crent signs it in step 7. It is working material, not legal advice, and does not guarantee compliance.

**What changed from the 25 November draft.** This version follows the privacy notice version 1.0 (11 December 2026), the code on `main` at df4947b, and build round 3 (batches L1 to L4, built on 12 December 2026). Akana launches in 2027, so the DPIA describes the service as it will run then, including the subscription rules in force from 1 January 2027. The legal board decided there will be no solicitor (`scratchpad/legal/DECISIONS.md`), so every "question for the solicitor" is now a decision for Crent. Step 5 shows, for each risk, whether it is closed in code on `main`, closed by a round 3 batch, or still open.

**How to read the round 3 marks.** "Round 3, L2" means batch L2 built the measure (migration 0088, branch build-L2, reported in `scratchpad/legal/BUILT-L2.md`). L1 is migration 0087, L3 is 0089. On 12 December 2026 each batch is committed on its own branch and tested, but not merged or applied to any database. The mark becomes true on production only when the batch is merged and its migration applied. Check that before signing.

**Method.** The step headings follow the ICO page "How do we do a DPIA?". Ratings use the three-point scales from the ICO's sample template (likelihood remote, possible or probable; severity minimal, significant or severe; overall low, medium or high). Every rating is a proposal until Crent signs.

## Step 1. Why a DPIA is needed

Akana turns published books into guided workbooks. A reader reads a section, does the exercises and types answers, which are stored so they can carry on from any device.

A DPIA is required because the processing is likely to result in a high risk to individuals:

1. What a reader writes in a wellbeing workbook may reveal their mental or physical health. That is special category data (consent screens, `supabase/migrations/0006_consent.sql`).
2. Using or writing in a faith workbook may reveal religious belief, also special category data (`0015_taxonomy_faith_consent.sql`).
3. Some readers of mental health titles may be vulnerable when they write.
4. Organisations, including employers and churches, give people places. A person may feel less free to say no.
5. The service is open to anyone online, with a self-declared age gate.

Whether the processing is "large scale" at launch depends on reader numbers, which are not known. The DPIA is done in full either way.

## Step 2. The processing

### 2.1 Who is responsible

Akana Holdings is the controller for readers on the Akana marketplace and on every publisher's branded site (privacy notice section 1). The publisher is not a controller of reader data. When a branded site closes, Akana gives the publisher the email addresses and join dates of that site's readers, and the publisher becomes controller of its copy (privacy notice section 5; `docs/legal/white-label-agreement.md`, section 9 and schedule 1).

For organisations, the organisation is controller of its invitation list and Akana is its processor under the organisation DPA (`docs/legal/organisation-dpa.md`). Akana is controller for each member's own account and work (privacy notice section 6).

Company registration and the ICO fee are not yet done (pre-launch list).

### 2.2 What is collected, and where

| Data | Where in code | Notes |
|---|---|---|
| Account: email, name, region, language | Supabase Auth, `public.profiles` | Email link or code sign-in. Google sign-in only when `NEXT_PUBLIC_GOOGLE_CLIENT_ID` is set. |
| Age confirmation and terms acceptance | `profiles.adult_confirmed_at`; `terms_acceptances` (0018, 0085) | Self-declared tick. Version reader-1.0. |
| Answers, check-ins, daily checks, plans, highlights, notes, then and now | `public.answers`, `reader_marks` (0058), `lib/then-now-server.ts` | Sealed with AES-256-GCM before storage, bound to user, tenant and field (`packages/seal`). |
| Progress | `step_completions`, enrolments | Own progress, the membership pool, counts. |
| Health and faith consent | Profile columns (0006, 0015) and `consent_history` (0076) | Every give and withdraw is kept. After deletion the user id is replaced by a keyed hash; removed 72 months later. |
| Checkout consents | `checkout_consents` (0019) | Immediate-access and membership statements, with version. |
| Payment acknowledgements (round 3, L1) | `subscription_payment_acks` (0087) | From 1 January 2027 the reader ticks "I understand I will pay [price] every [period] until I cancel." The words, amount, period and time are kept, append only. The account link is set to null when the account is deleted. No retention period yet. |
| Organisation terms acceptances (round 3, L3) | `org_terms_acceptances` (0089) | Who accepted, the organisation name, plan, versions and time, before payment, or a written agreement recorded by staff. No retention period yet. |
| Purchases, memberships, gifts, bundles | `purchases`, `subscriptions`, `gift_memberships`, `bundle_purchases`, `entitlements` | Card details stay with Stripe. Rows outlive the account with the person link removed. |
| Student price | Domain of the academic email and a protected form of the address | Not the address itself. |
| Check-in partner | `partners`, `partner_replies` (0012) | Partner's first name and email, the reader's note (200 characters), partner replies (280 characters). |
| Gift recipients | `gift_memberships` (0054) | Recipient email and name, sender name, message up to 300 characters. |
| Friend pairs | `programme_pairs` (0066) | Labels and whether a step was finished today. Behind a flag. |
| Organisation lists and groups | 0024, 0028, 0030 | Invited email, dates, group membership, group check-in choices (three fixed answers). |
| Daily counts | `funnel_counts`, `funnel_visitors` (0016, 0036) | Rotating daily hash, deleted next day. Totals 13 months. Opt-out at `/counting`; GPC and DNT honoured. |
| Support, contact, concern reports, takedown notices, title requests, enquiries | 0005, 0016, 0022, 0027, 0056, 0080 | Free text from the sender. Data protection requests are logged with a reference and dates (0080). |
| Newsletter | 0063 | Double opt-in. |
| Web push | 0065 | A push address per device. Pushes carry no text. |
| Email send records | `email_claims` | Stop an email being sent twice and are the proof that a subscription notice was sent (round 3, L1). 13 months. |
| Marketing refusals | `marketing_optouts` (0055; source column from round 3, L2) | Who said no to offers by email, and where: an email link, sign-up or You. |
| Audit and service logs | `audit_log`, `ops_events` | Ordinary entries 90 days. Money, consent, deletion and staff-privilege entries kept, with an account number only. |
| Branded site readers | `tenant_members` | Which reader joined which site, role and date. |

### 2.3 Who receives data

As in privacy notice section 5. Processors: Supabase (database, sign-in, files; London), Vercel (hosting and server functions; functions in London, `vercel.json` lhr1), Resend (email; United States), Sentry (error reports, only when its DSN is set; EU or United States). Separate controllers: Stripe (payments, tax, author payouts), Google (only if Google sign-in is offered), the browser's push service (only if a reader turns push on).

Others who see something: authors and publishers see totals with small numbers held back; a branded site's administrators can also read each member's internal account number, role and join date for their site through their own sign-in (`tenant_members_read` policy, 0001), but not names or emails; organisations see what privacy notice section 6 lists; a publisher receives its readers' email addresses when its site closes.

### 2.4 Retention

As in privacy notice section 8, applied by `app.prune_retention()` from the rows in `public.retention_periods` (0076, 0080) and the deletion jobs (0007, 0067). The periods in that table are defaults marked "to be confirmed" in the migration notes. Crent confirms them on the pre-launch list.

Round 3, L2 adds three periods. Purchases, bundle purchases and gift memberships lose the account link, Stripe references and any gift names or message 6 years after the end of the UK tax year of the purchase; amounts, tax, dates and what was bought stay. Copyright notices are redacted 72 months after the decision. The data protection request log is deleted 72 months after a request is closed.

Still without a period: payment acknowledgements (L1) and organisation terms acceptances (L3). Both are contract records. Email send records are kept 13 months, which may be shorter than the time Akana needs to prove a notice was sent.

### 2.5 Scope and context

**Volume.** Unknown before launch.

**Geography.** Launch markets in code: United Kingdom, United States, Canada, Australia, Ireland and New Zealand, plus everywhere else (`lib/markets.ts`). Ireland is priced in euro. Whether Ireland opens, and what that means for EU GDPR, is Crent's decision (pre-launch list).

**Relationship and control.** Readers are customers. Some join through an employer, church or community group. Organisations and group leaders see counts only, with small numbers held back. Taking part is each person's choice.

**Children.** Adults only, self-declared. See step 6.3 and `docs/compliance/online-safety-assessment.md` section 3.

**Vulnerable people.** Mental health titles carry a safety tier of standard or higher. Every wellbeing workbook has Help now, and `/help-now` lists crisis lines by market. Answers are sealed, so nobody at Akana can read a disclosure of risk.

### 2.6 Purposes

To let a reader do a workbook and keep their work; take payment and keep tax records; pay authors from step counts, never answer content; send service email, the subscription notices the law requires, and the optional emails a reader chooses; keep the service secure; count use in total.

## Step 3. Consultation

| Who | Done? | Notes |
|---|---|---|
| Readers | No | Record a decision: consult early readers after launch, or say why not. |
| Processors | Partly | Collect each provider's DPA, security summary and transfer terms (pre-launch list). |
| Security | Partly | Internal reviews of 21 November and 6 December 2026, and a retest. The outside penetration test is not done. |
| Data protection adviser | None | No DPO. No solicitor, by decision. Crent signs as the person responsible. |
| Organisations, authors, publishers | No | Their documents say what they can see. |

## Step 4. Necessity and proportionality

**Lawful bases** are as stated in privacy notice sections 2 to 6: contract for accounts, work, progress and purchases; legal obligation for tax records; legitimate interests for counting, security, support, author pay and the closing-site reader list; consent for reminders, the newsletter and push; soft opt-in for the past-customer note. Round 3, L2 offers the refusal at collection: an unticked "Do not send me offers by email" box at sign-up, a switch in You, and the unsubscribe link in every message, all writing `marketing_optouts`. The sender checks the list again at the moment of sending.

**Special category condition.** Explicit consent (Article 9(2)(a)) for health and for religious belief, given on a separate unticked screen, versioned, and withdrawable in You. The health text is pinned by a hash (`lib/consent-text.ts`); round 3, L2 pins the faith text the same way, with the words unchanged, so no reader is asked again.

**Minimisation.** A two-letter region only. Counts hold no free text. Emails never name a title. Pushes have no text. Partners see a stage number only. The past-customer note never goes to anyone with a wellbeing title or to yearly members. Search runs on the device.

**Function creep.** No staff tool unseals answers. Progress counts are used for author pay and totals only. No advertising profile.

**Information to individuals.** Privacy notice 1.0 and cookie statement 1.0 match the code, except the points marked for round 3 in step 5 and the tenant administrator view in 2.3, which the notice does not mention.

**Rights.** Export and deletion in You, with a 7-day undo. A "My personal data" route on the contact form with an emailed acknowledgement, reference and reply-by date (0080). Complaints acknowledged within 30 days (privacy notice section 12).

**Transfers.** Database and functions in London. US providers rely on the UK Extension to the EU-US Data Privacy Framework where certified, otherwise the IDTA or the UK Addendum. Which applies to each provider is on the pre-launch list.

## Step 5. Risks

"Status" says where each risk stands on `main` at df4947b and what round 3 built.

| # | Risk to individuals | Likelihood | Severity | Overall now | Status |
|---|---|---|---|---|---|
| 1 | Answers revealing health are disclosed through a database breach. | Remote (ciphertext; keys held elsewhere) | Severe | Medium | Mitigated in code. Residual. |
| 2 | Sealing keys and database both compromised through the hosting account. | Remote | Severe | Medium | Open. Key storage decision (6.2). |
| 3 | An author switches off the safety tier and with it the consent gate (H1). | Remote | Significant | Low | Closed in code (PR 13). |
| 4 | A staff token without a second factor calls staff functions (M1). | Remote | Significant | Low | Closed in code (PR 13). |
| 5 | Account takeover through email or a session that never expires (M3, M6). | Possible | Severe for that reader | Medium | M3 closed in code. M6 session limits, H4 redirect list and M5 CAPTCHA are Supabase settings, open (pre-launch list). |
| 6 | Use of a mental health or faith title leaks through an email, gift, partner, group, report or error report. | Remote | Significant | Low to medium | Mitigated in code (no titles in email, scrubbed error reports, suppressed counts). |
| 7 | A reader in crisis writes about self-harm and nobody sees it. | Possible | Severe | High | Open. A decision for Crent (6.2). |
| 8 | Consent cannot be shown later (M20). | Remote | Significant | Low | Closed in code (`consent_history`, 0076). Faith text pinned by hash: round 3, L2. |
| 9 | A child uses the service and writes about their mental health. | Possible | Significant | Medium to high | Open. Decision in 6.3. |
| 10 | A reader cannot fully use erasure or access (M18, M19). | Remote | Significant | Low | Closed in code (PR 13, 0084). |
| 11 | Data kept longer than needed (M21). | Possible | Minimal | Low to medium | Mostly closed (0076, 0080). Purchase records, copyright notices and the request log: round 3, L2. Still open: payment acknowledgements (L1) and organisation terms acceptances (L3) have no period. Crent confirms the default periods. |
| 12 | A recipient not named in the notice gets data (Google, Sentry, push; M22). | Remote | Minimal | Low | Closed in the notice 1.0. |
| 13 | Google's sign-in script loads before the visitor chooses Google, so Google gets their internet address without a choice (PECR reg 6). | Probable when Google sign-in is on | Minimal | Medium | Round 3, L2: Akana's own button shows first, and Google's script loads only when it is pressed. Keep the Google client id blank until L2 is live. |
| 14 | Past customers get marketing email with no chance to refuse when their details were taken (PECR reg 22). | Probable if `WINBACK_ENABLED` is set | Minimal | Medium | Round 3, L2: refusal at sign-up, a switch in You, and a check at send time. Readers who signed up earlier have only the You switch and the unsubscribe link. Keep win-back off until L2 is live. |
| 15 | A transfer outside the UK has no valid mechanism. | Possible | Significant | Medium | Open. Check each provider (pre-launch list). |
| 16 | A member of an organisation or church group is identified to the organisation or leader. | Remote | Significant | Low | Mitigated in code (counts, thresholds, no free text). |
| 17 | A breach is not recognised or reported in time (H6). | Possible | Significant | Medium | Open until Crent adopts `docs/compliance/breach-plan.md`. |
| 18 | Readers' work is lost: no tested restore (L8) or a lost sealing key. | Remote | Significant | Medium | Open. Restore test on the pre-launch list. |
| 19 | People who are not readers (partner, gift recipient) are not told about their data. | Remote | Minimal | Low | Closed in the notice 1.0, section 4. |
| 20 | Organisations use self-serve sign-up without having accepted the DPA, so the Article 28 terms are not binding. | Probable | Significant | Medium | Round 3, L3 publishes the terms and DPA, and refuses checkout without a recorded acceptance. Written licences need staff to record the agreement first. In force from 26 December 2026. |
| 21 | When a branded site closes, readers' addresses go to the publisher without clear terms on use. | Possible | Significant | Medium | Closed in writing by the branded site agreement (round 3, L4), once signed with each publisher. Also correct `docs/TENANT_OFFBOARDING.md`, which still calls the publisher the controller. |
| 22 | A branded site's administrators can read account numbers and join dates of the site's readers, which the notice does not mention. | Possible | Minimal | Low | Open. Add a line to the notice, or narrow the policy (pre-launch list). |
| 23 | Subscription reminders and cooling-off notices are not sent or cannot be proved (DMCC Act from 1 January 2027). | Possible | Minimal | Low | Round 3, L1 sends them from Akana's own daily job and claims each send in `email_claims` first. Gaps: memberships sold on branded sites have no key information block or payment box yet; consumer organisers' reminders were not re-checked; proof is kept 13 months. |
| 24 | The device visit counter in local storage times offers without consent (PECR reg 6). | Probable | Minimal | Low | Open. A decision for Crent: rely on the functionality exception or ask consent. |
| 25 | Error reports with organisation data go to Sentry, which the organisation DPA does not list. | Possible if Sentry is on | Minimal | Low | Open. Add Sentry to DPA Annex 2 or keep it off. |

## Step 6. Measures

### 6.1 Measures in place

| Measure | Evidence | Risks |
|---|---|---|
| Sealing of everything a reader writes; keys outside the database; key ring for rotation | `packages/seal`, `app/api/answers/route.ts` | 1, 2 |
| No staff route unseals | review of 21 November 2026, section 4 | 1, 4 |
| Row level security on every table, probed role by role | reviews of 21 November and 6 December 2026 | 1, 4 |
| Staff need a second-factor session and a platform role in the database | 0074 to 0077 | 4 |
| Readers with two-step sign-in pass it before answers and export load | PR 13 | 5 |
| Explicit consent screens with versions; saves refused without consent; consent history kept | 0006, 0015, 0076 | 3, 8 |
| Export and deletion in You; erasure works for every role | 0007, 0067, 0084 | 10 |
| Retention table and nightly prune; legal hold | 0076, 0080 | 11 |
| No titles in email; pushes have no text; partners see a stage number | `packages/emails`, 0012, `lib/push` | 6 |
| No streaks, pairs, pushes or win-back on wellbeing titles | 0049, 0055, 0066 | 6, 7 |
| Help now on every wellbeing page and at `/help-now` | `lib/markets.ts` | 7 |
| First-party counting with opt-out and browser signals | 0036, `lib/funnel.ts` | 6 |
| Error reports scrubbed; session replay off unless set | `lib/sentry-scrub.ts` | 6, 12 |
| Counts with small-number suppression for organisations, leaders, authors and publishers | 0024, 0028, 0061 | 16 |
| Data protection request route and complaint acknowledgement | 0080, privacy notice sections 9 and 12 | rights |

### 6.2 Measures still open

| Risk | Measure | Owner | Residual (proposed) | Approved |
|---|---|---|---|---|
| 2 | Decide whether hosting environment variables are enough for the sealing keys, or use a secret manager. Keep a copy of the keys apart from the backups. | Crent | Low to medium | |
| 5 | Set session limits, tighten the redirect list, turn on CAPTCHA in Supabase. | Crent | Low | |
| 7 | Decide and record: sealed, unmonitored answers with Help now is the chosen balance for mental health titles, because reading answers would break the promise that nobody can read them. | Crent | Medium, accepted | |
| 9 | Decide the age assurance approach (6.3). | Crent | Depends on choice | |
| 11 | Confirm the retention periods in `retention_periods`. | Crent | Low | |
| 13, 14, 8, 11 | Merge round 3 batch L2 and apply 0088. | Crent | Low | |
| 15 | Check each provider's transfer mechanism and file the evidence. | Crent | Low | |
| 17 | Adopt the breach plan and name who decides and reports. | Crent | Low | |
| 18 | Do a restore test. | Crent with an agent | Low | |
| 20 | Merge round 3 batch L3 and apply 0089. | Crent | Low | |
| 11 | Set retention periods for payment acknowledgements and organisation terms acceptances, and decide whether 13 months of send records is long enough. | Agent, Crent approves | Low | |
| 21 | Sign the branded site agreement with each publisher before its site opens; correct the offboarding runbook. | Crent | Low | |
| 22 | Add a line to the privacy notice, or narrow the policy so administrators see counts only. | Agent, Crent approves | Low | |
| 23 | Merge round 3 batch L1 and apply 0087. Keep membership sales off on branded sites until they have the same key information and payment box. | Crent | Low | |
| 24, 25 | Decide the visit counter position; add Sentry to the DPA annex or keep it off. | Crent | Low | |
| All | Outside, human-led penetration test. | Crent books | Reduced | |

### 6.3 Children

**What the code does.** One tick at sign-up confirming the reader is 18 or over, stored with the time. No date of birth, age estimate, document check or parental route. The first unit of most workbooks opens without an account.

**Options.**

1. Keep the tick. Record the reasons children are not likely to access the service, using the same evidence as the Online Safety Act children's access assessment, and review three months after launch.
2. Keep the tick for the service, and add a stronger check before a mental health title opens.
3. Use an age assurance provider at sign-up. This adds a processor and needs its own assessment.
4. Treat the service as likely to be accessed by children and apply the Children's code.

The online safety assessment proposes option 1, with review. Decision: ______. Reason: ______. Decided by: ______.

## Step 7. Sign-off

| Item | Name, role and date | Notes |
|---|---|---|
| Measures approved by | | Put each open measure in the pre-launch list with a date. |
| Residual risks approved by | | If a residual risk stays high, consult the Information Commission before starting. Risk 7 is the one to decide. |
| Data protection advice | | No DPO and no solicitor. Record that Crent decided without outside advice. |
| Consultation decision | | |
| Review owner | | Review when Google sign-in, Sentry or push is switched on, when sign-in or checkout opens on a branded site, when a new market opens, and three months after launch. |

**Consulting the regulator.** Prior consultation is needed if a high risk remains that cannot be reduced. The regulator generally responds within eight weeks, which can be extended by six (ICO DPIA guidance). If risk 7 is accepted as high, this applies.

## Sources

1. ICO, "How do we do a DPIA?": https://ico.org.uk/for-organisations/uk-gdpr-guidance-and-resources/accountability-and-governance/data-protection-impact-assessments-dpias/how-do-we-do-a-dpia/
2. ICO, "Data protection impact assessments": https://ico.org.uk/for-organisations/uk-gdpr-guidance-and-resources/accountability-and-governance/guide-to-accountability-and-governance/data-protection-impact-assessments/
3. ICO, Children's code, "Services covered by this code": https://ico.org.uk/for-organisations/uk-gdpr-guidance-and-resources/childrens-information/childrens-code-guidance-and-resources/age-appropriate-design-a-code-of-practice-for-online-services/services-covered-by-this-code/
4. Akana privacy notice, version 1.0 (`docs/legal/privacy-notice.md`).
5. Round 3 build brief, 11 December 2026 (`scratchpad/legal/BUILD3_BRIEF.md`), and the batch reports `BUILT-L1.md`, `BUILT-L2.md` and `BUILT-L3.md` (12 December 2026).
