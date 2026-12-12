# Data processing agreement: Akana for organisations

Version 1.0. Dated 11 December 2026.

This agreement is between the Organisation that holds an account on Akana for organisations (the **Organisation**, the controller) and Akana Holdings, a company registered in England and Wales, registered office 128 City Road, London EC1V 2NX (**Akana**, the processor). Company number [company number].

It forms part of the contract made under the Akana for organisations terms when the Organisation completes an order. No separate signature is needed: the Organisation agrees to it, with the organisation terms, by ticking a box before it pays, or when a licence is agreed in writing. Akana keeps a record of that agreement and the version agreed. It sets out the terms Article 28 of the UK GDPR requires. Words defined in the organisation terms have the same meaning here.

## 1. What is in scope

Akana processes the following for the Organisation, and nothing else:

- **The Roster**: the email addresses the Organisation invites, whether each invitation is open, accepted, declined, cancelled or expired, which places are taken, by which address and when, which places were released and why, and the join links the Organisation makes.
- **Owner and contact details**: the names and email addresses of the Owners and any billing contacts the Organisation names.
- **Groups set up by the Organisation**: each group's name, workbook and schedule, and which people the Organisation asks to lead it.
- **Counts**: places bought and taken, invitations waiting, how many people have started, and the counts a Group leader sees. A count is shown only when it is five or more.

## 2. What is out of scope

The following are not processed for the Organisation and are never disclosed to it, whatever instruction it gives:

- anything a Member writes in Akana, including answers, check-ins, daily checks and plans;
- a Member's progress, by person or by title;
- which group a Member joined, and their check-in choices;
- a Member's consents, including health and faith consent;
- a Member's own account details, including the email address they sign in with if it differs from the one the Organisation invited.

For these, Akana is an independent controller under its privacy notice and the reader terms. A Member's relationship with Akana for their own work does not depend on the Organisation.

## 3. Details of the processing

| Item | Detail |
|---|---|
| Subject matter | Running the Organisation's access to Akana: invitations, join links, places, groups and counts. |
| Duration | The term of the contract, then until deletion under section 9. |
| Nature | Storing, sending invitation emails, recording acceptance and release, counting, and sending the optional monthly summary email. |
| Purpose | To let the Organisation give its people access to Akana, run groups and see uptake as counts. |
| Data subjects | The staff, volunteers, members or attenders the Organisation invites, its Owners and billing contacts, and the people it asks to lead groups. |
| Personal data | Email addresses, place status and dates, Owner and contact names and email addresses, group leader names. |
| Special category data | None is collected for the Organisation. A church's Roster can reveal religious belief by its nature. The church is responsible for its own lawful condition, for example Article 9(2)(d) of the UK GDPR, and for telling its people. |

## 4. Akana's obligations

Akana will:

1. process the data in section 1 only on the Organisation's documented instructions, which are the organisation terms, this agreement and the Organisation's use of the console. If the law requires other processing, Akana will tell the Organisation first unless the law forbids it. Akana will tell the Organisation if it thinks an instruction breaks data protection law;
2. make sure everyone who can reach the data is bound to confidentiality;
3. keep the security measures in Annex 1;
4. use only the sub-processors in Annex 2, on written terms that give the same protection as this agreement, and stay responsible for them. Akana will give the Organisation at least 30 days' notice by email of any new sub-processor. The Organisation may object in that time and, if the objection cannot be resolved, end the contract;
5. help the Organisation, as far as it reasonably can, to answer requests from people exercising their rights over the data;
6. help the Organisation with security, breach notification, data protection impact assessments and consultation with the Information Commission (formerly the Information Commissioner's Office, ICO), as far as they concern the data;
7. tell the Organisation without undue delay, and within 48 hours of becoming aware, of any personal data breach affecting the data;
8. delete the data at the end of the contract, as set out in section 9;
9. make available the information needed to show it meets this agreement, and allow audits on reasonable notice, no more than once a year unless there is a breach.

## 5. The Organisation's obligations

The Organisation will:

- have a lawful basis to give Akana each address it invites, and tell those people, in its own privacy notice, that Akana processes the Roster for it;
- invite only adults;
- not instruct Akana to disclose or process anything listed in section 2;
- not use the counts to try to identify any one person.

## 6. International transfers

The database that holds the data is in the United Kingdom. Where a sub-processor processes the data outside the UK, Akana relies on UK adequacy regulations, the UK International Data Transfer Agreement or the UK Addendum to the EU Standard Contractual Clauses for that sub-processor.

## 7. People's rights

If a person asks Akana directly about Roster data, Akana will pass the request to the Organisation and will not answer it except on the Organisation's instruction. If a person asks about their own account or Member Work, Akana answers as controller.

## 8. Breach

A breach notice will say what happened, the data and people affected as far as known, the likely consequences, and what Akana has done and will do. Akana will keep the Organisation informed until it is closed.

## 9. Deletion at the end

When a Licence ends, Akana releases every place and removes the invited email addresses from the Roster at once. Owner and contact details are deleted 30 days after the contract ends, unless the Organisation asks within that time for a copy of its Roster first. Akana staff carry out that step by hand. Audit records that show an invitation was sent or a place taken keep ids, dates and a one-way hash of the address, never the address itself, and are kept for 7 years.

Members keep their own Akana accounts and their Member Work. Deleting the Roster does not delete them.

## 10. Liability

The liability terms in the organisation terms apply to this agreement.

## Annex 1: security measures

- The data is held in a database in the London region with row level security on every table. Only the Organisation's own Owners and Akana staff can read it, and staff use it only for support.
- Invitation links carry a random token. Only a one-way hash of the token is stored. A link works once, expires after 14 days and can be cancelled. Join links also store only a hash, and can be closed at any time.
- The invited email address is removed from the invitation record when the invitation is accepted, declined or cancelled. A declined address is kept only as a one-way hash, so it is not invited again.
- Akana staff need two-factor authentication. Every staff change to an Organisation, a Licence or a place is written to an append-only audit log.
- Member Work is encrypted with AES-256-GCM before storage, bound to the Member, the site and the field, and unsealed only for the Member. No Akana tool can unseal it.
- Counts below five are not shown, and the started count changes only once a week.
- Invitation emails never name a workbook.

## Annex 2: sub-processors

| Sub-processor | What it does | Where |
|---|---|---|
| Supabase | Database and sign-in | London region (AWS eu-west-2) |
| Vercel | Hosting the web application | UK and EU where available, otherwise with the safeguards in section 6 |
| Resend | Sending invitation and summary emails | UK and EU where available, otherwise with the safeguards in section 6 |

Stripe receives no Roster data. It is used only to take payment, as an independent controller for payment data.
