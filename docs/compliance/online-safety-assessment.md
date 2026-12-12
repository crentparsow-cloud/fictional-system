# Online Safety Act assessments

Version 1.1, prepared 11 December 2026, updated 12 December 2026 for the measures built in round 3 part B (migration 0091). Not yet adopted. Crent adopts it by filling in section 7.

This file holds two records that the Online Safety Act 2023 asks of a user-to-user service: the illegal content risk assessment (s.9) and the children's access assessment (s.35). It describes the code on `main` at df4947b plus the round 3 builds (branch build3), including the moderation tools of migration 0091. It is working material, not legal advice, and does not guarantee compliance. Every risk level and both conclusions are proposals until the named person adopts them.

**How it was built.** The structure follows Ofcom's guidance as published on 11 December 2026:

- "Protecting people from illegal harms online: risk assessment guidance and risk profiles", version 2.0, 25 June 2026. Four steps: understand the kinds of illegal content, assess the risk of harm, decide and record measures, report, review and update. Eighteen kinds of priority illegal content, with child sexual exploitation and abuse split into three. Risk levels: negligible, low, medium, high.
- Ofcom, "Quick guide to children's access assessments", last updated 29 June 2026. Two stages: can children access the service, and is the child user condition met.
- Ofcom, "Statement: new priority offences: serious self-harm and cyberflashing", June 2026. Both kinds are in the list below.

Every fact about Akana comes from the repository. File paths are given so each can be checked.

## 1. Is Akana a regulated user-to-user service?

**The test.** A user-to-user service is one where content generated, uploaded or shared by one user can be encountered by another (s.3). Emails, SMS and MMS messages are not regulated user-generated content (s.55(2)). A service is exempt if users can only comment on or review the provider's own content, share those comments, react to them, and show identifying content alongside them (Sch 1 para 4).

**What Akana carries from one person to another.** Most words that pass between people go by email, which on its own would not count. But some of those words are also shown on Akana's pages, and a few features show one person's words to another on the site:

| Feature | Who writes | Who sees it, and where | Limits in code |
|---|---|---|---|
| Gift membership message | A buyer with an Akana account, at paid checkout | The recipient, in the email and on the claim page `/gift/<token>` | Up to 300 characters (`gift_message_max`, 0054; app default `lib/gift.ts`), one line, control characters removed. Links are not removed. |
| Check-in partner note | A reader, for their partner | The partner, by email | Up to 200 characters. Links, email addresses and phone numbers removed (`cleanNote`, `lib/partner.ts`). Goes out once, with the next update. |
| Check-in partner reply | The partner, who has no account, from an emailed link | The reader, by email and on the You page (`components/you/CheckInPartner.tsx`) | Up to 280 characters, links, addresses and phone numbers removed in the app (`cleanReply`); the database refuses angle brackets and control characters and allows 3 replies in 7 days, one per single-use link (0012). |
| Partner first names | Reader and partner | Each other, by email and on `/respond/<token>` | Letters, spaces, apostrophes and hyphens, 30 characters (`cleanName`). |
| Friend label and nudges | A reader pairing with a friend | The friend, in the app | Label: a plain name up to 30 characters (`lib/friends/pair.ts`). Nudges: five ready-written messages, one a day, no free text (0066). Behind the `programme_friends` flag, off by default (0064). |
| Finish certificate link | A reader | Anyone with the link, at `/c/<token>` | A name the reader typed, up to 60 characters, letters, numbers and ordinary punctuation (`lib/certificate/certificate.ts`). Private unless the reader turns the link on. Never for a title above safety tier none (0065). |
| Group names | An organisation's owner | The organisation, its group leaders and members | A warning, not a block, on names that reveal why people are there (`groupNameWarning`, `lib/org-groups.ts`). Members cannot message each other. Group check-ins are three fixed choices with no free text (0028). |
| Author profiles | Authors in Studio | Anyone, on `/authors/<slug>` | A bio goes public only after staff approve it (`lib/studio.ts`). Claim words are flagged (`bioClaimFlags`). Publisher pages at `/publishers/<slug>` show only demo imprints today. |
| Workbook comments in Studio | Members of an author's or publisher's organisation, and Akana staff | Others in that organisation, and staff | Up to 2,000 characters, kept and never deleted (0027). Not shown to readers. |
| Branded site name and footer links | Set by Akana staff for a publisher | Readers of that site | A closed set of fields with no scripts, styles or pixels (0023, `docs/WHITE_LABEL_DEMO.md`). |

Not user-to-user, because only Akana staff see it: the contact form, "Report a concern", copyright notices, title requests and enquiries.

There are no public posts, comments on workbooks, reviews, ratings, chat, direct messages in the app, image or video uploads by readers, livestreaming or user search. Workbook content is written and published by Akana after editorial and safety review. It is Akana's own content, not user-generated content.

**Conclusion (proposed).** The partner reply on the You page, the gift message on the claim page, the certificate link, friend labels and group names are user-generated content that another user can encounter on the service. They are not comments or reviews on Akana's content, so the Sch 1 para 4 exemption does not clearly apply. Akana therefore treats itself as a regulated user-to-user service, as a precaution. The service has links with the United Kingdom: it is run from the UK and sells to UK readers. It is far below the 7 million UK monthly users that Ofcom uses for a large service, and it is not a categorised service.

The branded sites Akana runs for publishers are part of the same service. Akana is the provider for them. The reader terms, reporting routes and records in this file cover them.

## 2. Illegal content risk assessment

### Step 1. The kinds of illegal content, and Akana's risk factors

**Risk factors from Ofcom's user-to-user risk profile.**

| Risk factor | Present on Akana? | Evidence |
|---|---|---|
| Service type: social media, messaging, gaming, adult, discussion forum or chat room, marketplace or listing, file storage or sharing | No | Akana sells and runs its own digital workbooks. There is no listing of goods by users. |
| User base includes children | Possible. See section 3 | Adults only, self-declared (`app/(auth)/welcome/action.ts`). |
| User profiles | Only authors' public profiles, with staff-approved bios. Readers have no profile others can see | `lib/studio.ts` |
| Anonymous users or users without accounts | Yes, in one place: a check-in partner replies without an account | 0012 |
| User connections | Yes: check-in partner, friend pairs | 0012, 0066 |
| User groups | Yes: organisation groups, with no messaging | 0028 |
| Group messaging | No | help/groups |
| Direct messaging | No in-app messaging. Short one-way notes and replies limited as above | 0012, 0054 |
| Encrypted messaging | No. Readers' own answers are sealed, but they are never shown to another user | `packages/seal` |
| Commenting on content | Only in Studio, between business users and staff | 0027 |
| Posting images or video | No for readers. Authors and staff add workbook material through editorial review | |
| Posting location | No | |
| Re-posting or forwarding | No | |
| Livestreaming | No | |
| Posting goods or services for sale | No | |
| Hyperlinking | Partner text: links removed. Gift message: a link stays as plain text | `lib/partner.ts`, `lib/gift.ts` |
| Searching user content | No. Search runs on the device over Akana's own content | |
| Recommender systems | Only over Akana's own content | |
| Business model | Paid workbooks and membership. No advertising | |

**Kinds of illegal content assessed.** All eighteen priority kinds in Ofcom's Table 1, with child sexual exploitation and abuse in its three parts, and other illegal content.

### Step 2. Likelihood, impact and risk level

Evidence used: the risk profile above (Ofcom's core inputs), the limits in code, and Ofcom's Register of Risks. There is no user data, no complaint and no incident yet, because the service has not opened to the public. Ratings are proposals.

| Kind of illegal content | Likelihood | Impact | Risk level (proposed) | Reasoning |
|---|---|---|---|---|
| Terrorism | Very unlikely | High | Negligible | Only very short text, mostly by email, to one chosen person. No reach. |
| CSEA: grooming | Unlikely | High | Low | Adults-only service. No search for users, no profiles, no in-app messaging. A partner channel exists only if a reader invites a chosen address, and carries 280 characters, three times a week, with no links or contact details. Self-declared age means a child could be on either side. |
| CSEA: abuse imagery | Very unlikely | High | Negligible | No image or file upload by readers. |
| CSEA: links to abuse material | Unlikely | High | Low | Partner text strips links. A gift message can hold a link as plain text, but needs a paid gift from an account holder to one address. |
| Hate | Unlikely | Medium | Low | Gift message, partner text, labels, certificate names and group names could carry hateful words to one person or a small group. |
| Harassment, stalking, threats and abuse | Possible | Medium | Low | The same channels could carry abuse to a person the sender knows. Partner replies are capped, and the reader can stop sharing at once, which ends every link. An unexpected invitation can be reported from the email, which blocks the address for good. |
| Controlling or coercive behaviour | Possible | Medium | Low | A check-in partner sees when a reader reaches a stage, which an abusive partner could use to monitor. The reader chooses the partner and the share level, sharing progress on a wellbeing title is off unless ticked, the partner never sees answers, titles or stage names, and the reader can stop sharing at any time. |
| Intimate image abuse | Very unlikely | High | Negligible | No images. |
| Extreme pornography | Very unlikely | High | Negligible | No images or video. |
| Sexual exploitation of adults | Very unlikely | High | Negligible | No listings, profiles or contact details shared. |
| Human trafficking | Very unlikely | High | Negligible | As above. |
| Unlawful immigration | Very unlikely | High | Negligible | As above. |
| Fraud and financial offences | Unlikely | Medium | Low | A gift message could carry a scam link to its recipient. The sender must pay for a real gift from an account. Partner text cannot carry links or phone numbers. |
| Proceeds of crime | Very unlikely | Medium | Negligible | Payments go through Stripe. Users cannot pay each other. |
| Drugs and psychoactive substances | Very unlikely | Medium | Negligible | No listings or contact details. |
| Firearms, knives and other weapons | Very unlikely | High | Negligible | As above. |
| Encouraging or assisting suicide and serious self-harm | Unlikely | High | Low | Some readers of wellbeing titles may be vulnerable. A partner or gift sender could send harmful words. The partner never knows the title. Every wellbeing workbook carries Help now. Pairs, nudges and certificates are not offered on mental health titles. |
| Foreign interference | Very unlikely | Medium | Negligible | No public reach. |
| Animal cruelty | Very unlikely | Medium | Negligible | No images or video. |
| Cyberflashing | Very unlikely | High | Negligible | No images can be sent. |
| Other illegal content | Unlikely | Medium | Low | Defamation, copyright and similar could appear in short text or author bios. Bios are approved before they show. Copyright notices have their own route at `/takedown`. |

**Overall (proposed).** Low risk: no kind is rated medium or high. In Ofcom's terms Akana is a low-risk user-to-user service. This rests on the features as they are. Section 5 lists the changes that would need a new assessment.

### Step 3. Measures in place, and gaps

Ofcom's illegal content codes for user-to-user services set measures in five areas: governance and accountability, content moderation, reporting and complaints, terms of service, and user access. The table gives what Akana has in each and what is missing. Check the measure list against the current code of practice before adoption, because Ofcom updates it.

| Area | What exists in code or documents | Gap |
|---|---|---|
| Governance: a named person accountable for online safety | Nobody named | Name the person (section 7). |
| Content moderation: a function to review suspected illegal content and take it down swiftly | Reports reach the staff support inbox (`/admin/support`; group concerns use the safeguarding topic, 0028; reports about a message or link use the `online_safety` topic, 0091). Staff can approve or reject author bios, and retire workbooks. `/admin/moderation` (0091) lets support, editors and owners find the account by email or report reference, remove a gift message, check-in note, partner reply or certificate link, and stop gift messages, check-in notes or one partner's replies for a sender; owners and editors can suspend and restore an account. Each step needs a reason, is logged in `moderation_actions` and the audit log, and the person is emailed with fixed words. The database enforces the stops. The written procedure is `docs/compliance/moderation-procedure.md`. | Closed (0091). Friend labels have no removal tool, because `programme_friends` is off (see section 5). |
| Reporting: easy to find and use | Invitation emails carry a report link that blocks the address (0012). "Report a concern" on every group page, to Akana staff only, 3 a day (0028). A "Report it" link on the gift claim page, the shared certificate page and beside each partner reply on the You page opens `/report` with the topic chosen and a reference filled in (0091). The contact page and support email for everything else. | Closed (0091). Reader terms section 13 lists the invitation link, the group button and the contact page, but not the new "Report it" links: add them at the next reader terms change. |
| Complaints: about reports, takedown and action on accounts | Reader terms section 13 sets out complaints and appeals: contact us, we look again and tell you the outcome. Every moderation email says how to ask for a review and that we answer within 14 days. The procedure sets 2 working days to read a report, the same day for anything illegal or risky, 14 days for an appeal, and a monthly review of the log. | Closed (0091, moderation-procedure.md). |
| Terms of service: how users are protected, use of proactive technology, complaints policy, clear and accessible | Reader terms section 13 (reader-1.0 on `main`; reader-1.1 after round 3 batch L1, with the same section): what may not be sent, link and contact stripping on partner text, no other automated scanning (s.10(7)), how to report, what Akana may do, complaints and appeals. Published at `/legal/terms` and accepted by every reader. | None found. Keep it in step with any change to features. |
| User access: removing accounts of proscribed organisations, and blocking | Terms reserve the right to suspend or close an account (section 12). A reader can stop a partner at once. Owners and editors can suspend an account from `/admin/moderation`: its sessions end and sign-in is blocked in Supabase Auth, and it can be restored (0091). There is no separate tool to close an account for good: a suspension stays until staff lift it. | Closed for suspension (0091). An access token already issued can last up to an hour after a suspension. |

**Other measures that reduce risk.** Adults-only gate; text limits and character checks; rate limits on replies, nudges and concern reports; single-use, expiring, hashed links; emails never name a title; no messaging between group members; certificates private by default; no social features on mental health titles; Help now on every wellbeing page.

### Step 4. Report, review and update

- **Records** (s.23). This file is the written record of both assessments and of the measures. Keep each adopted version in the repository with its date.
- **Review.** At least once a year, and within three months of launch with the first real reports and complaints.
- **Before a significant change** the assessment must be redone. Triggers are listed in section 5.

## 3. Children's access assessment

**Stage 1. Is it possible for children to access the service?** Yes. Ofcom says a provider can conclude children cannot access a service only if it uses highly effective age assurance with access controls. Akana asks people to confirm they are 18 or over with a tick (`confirmAdult`, `app/(auth)/welcome/action.ts`; the same on branded sites, `app/site/welcome`). There is no date of birth, age estimation or document check. Public pages and the free first unit of most workbooks open without an account (`/try/<slug>`). Self-declaration is not highly effective age assurance.

**Stage 2. Is the child user condition met?** Ofcom asks whether a significant number of children use the service, or whether it is of a kind likely to attract a significant number of children. It says to err on the side of caution and, if the answer is no, to record the evidence in detail.

Evidence that the condition is not met:

- The workbooks are adapted from books published for adults: self-help, wellbeing, faith and practical titles. None is written or marketed for children.
- The reader terms and every sign-up path say the service is for adults, and ask for confirmation.
- Buying needs a card. Membership is a paid subscription. Organisations that buy places confirm everyone taking part is 18 or over (`components/org/StartForms.tsx`).
- There is no advertising, no game-like design, no streaks or badges on wellbeing titles, and no feature that lets readers find or talk to each other.
- The student price needs a university or college email address. It is aimed at students in higher education.

Evidence the other way:

- Wellbeing titles on stress, sleep, anxiety or confidence could interest older teenagers, and the free first unit needs no account.
- Faith titles could be used by church youth work, although organisations must confirm everyone is 18 or over.
- There is no data yet on who signs up, because the service is not open.

**Conclusion (proposed).** The child user condition is not met on the evidence available now, so the service is not likely to be accessed by children and the children's risk assessment and safety duties do not apply. This conclusion is weak until there is evidence from real use. It must be checked within three months of launch and at the latest within 12 months, and sooner if any trigger in section 5 happens.

**If the condition were met.** Akana would need a children's risk assessment and the children's safety duties would apply to its user-generated content. Those duties cover regulated user-generated content, not Akana's own workbooks. The ICO's Children's code is a separate question, recorded in the DPIA (`docs/compliance/dpia-draft.md`, step 6.3).

## 4. Gaps to close

1. Name the person accountable for online safety (section 7). **Open.**
2. Write a short moderation procedure: who reads reports in the support inbox, how fast, what can be done, and how the reporter is told. **Closed** by `docs/compliance/moderation-procedure.md` (adopt it with this assessment).
3. Build staff tools to remove a gift message, a partner reply or a certificate link, to stop one sender using a feature, and to suspend or close a reader account. **Closed** by migration 0091 and `/admin/moderation`. Check-in notes can be removed too. There is no separate tool to close an account for good: a suspension stays until staff lift it.
4. Add a report link on the gift claim page, the certificate page and next to partner replies on the You page. **Closed** by `/report` and the three links (0091).
5. Keep a log of online safety reports and complaints, with dates and outcomes. **Closed in part.** Actions are logged in `moderation_actions` and the audit log, and reports sit in the support inbox under their topic. Outcomes of reports where no action was taken are only in the inbox replies. The monthly review in the procedure counts them.
6. Decide whether to strip links from gift messages as partner text does. **Open.**
7. Collect the evidence needed to review the children's access assessment after launch: complaints about under-18 users, accounts closed for age, and how readers find Akana. **Open.**
8. Add the "Report it" links and the moderation powers (remove a message, stop a feature) to reader terms section 13 at the next change of the reader terms. **Open** (new, 12 December 2026).

## 5. When to redo these assessments

- Any new feature that lets people send words, images or links to each other, or post anything others can see: comments, reviews, public profiles for readers, group chat, messaging between group members.
- Turning on `programme_friends` for everyone, or any change to the limits on partner text or gift messages.
- A first report of illegal content of any kind, or a pattern of reports.
- Opening sign-in or checkout on a branded site, or any branded site getting its own reporting route.
- Any change to the age gate.
- At least once a year in any case.

## 6. Sources

- Online Safety Act 2023: https://www.legislation.gov.uk/ukpga/2023/50 (ss.3, 9, 10, 20, 21, 23, 35, 55; Sch 1 para 4).
- Ofcom, risk assessment guidance and risk profiles, version 2.0, 25 June 2026: https://www.ofcom.org.uk/siteassets/resources/documents/online-safety/information-for-industry/illegal-harms/updates/risk-assessment-guidance-and-risk-profiles.pdf
- Ofcom, quick guide to online safety risk assessments: https://www.ofcom.org.uk/online-safety/illegal-and-harmful-content/quick-guide-to-online-safety-risk-assessments/
- Ofcom, quick guide to children's access assessments (updated 29 June 2026): https://www.ofcom.org.uk/online-safety/illegal-and-harmful-content/quick-guide-to-childrens-access-assessments
- Ofcom, codes of practice page (updated 25 June 2026): https://www.ofcom.org.uk/online-safety/illegal-and-harmful-content/codes-of-practice
- Ofcom, statement on new priority offences, serious self-harm and cyberflashing (June 2026): https://www.ofcom.org.uk/online-safety/illegal-and-harmful-content/statement-new-priority-offences-serious-self-harm-and-cyberflashing

## 7. Adoption

| Item | Entry |
|---|---|
| Person accountable for online safety (name, role) | |
| Illegal content risk levels in section 2 adopted or changed by, and date | |
| Children's access conclusion in section 3 adopted or changed by, and date | |
| Date the service first opens to the public | |
| Review due (three months after opening) | |
| Next annual review | |
