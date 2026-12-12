# Moderation procedure

Version 1.0, 12 December 2026. Not yet adopted. It is adopted with the Online Safety Act assessments (`docs/compliance/online-safety-assessment.md`, section 7). This is working material, not legal advice.

This procedure covers reports about the few things one person can send to another on Akana: a gift message, a check-in note or reply, the name on a shared certificate, and concerns about a group. It matches the staff tools built in migration 0091 and the page `/admin/moderation`. If the tools change, change this file in the same pull request.

## 1. Who does what

| Role | What they do |
|---|---|
| The person accountable for online safety (named in the assessment, section 7) | Owns this procedure. Reviews the log every month. Decides anything unclear, and every appeal against a suspension. |
| Support (platform role `support`) | Reads reports in the support inbox. Looks the account up, removes a message or link, and stops one feature for a sender. Replies to the reporter. |
| Owners and editors (platform roles `owner`, `editor`) | Everything support does, plus suspending and restoring an account. |

The database enforces these roles, not only the page (`app.moderation_staff`, `app.moderation_suspender`). Every platform role counts only on a session with a second factor. Nobody can act on a staff account from this page. Staff access is changed through platform roles.

## 2. How reports arrive

- **"Report it" links** on the gift claim page, a shared certificate page, and beside each partner reply on the You page. Each opens `/report` with a reference such as `gift:<id>` already in the message, and the topic "Reporting a message or link someone sent" (`online_safety`).
- **The contact form**, with that topic or any other, and the support email.
- **"Report a concern"** on a group page. It arrives with the topic "A concern about a group" (`safeguarding`, 0028).
- **The report link in a partner invitation.** This blocks the address at once without staff action (0012). Staff see it in the audit log only.

All of these land in `/admin/support`, except the invitation link.

## 3. Timings

| What | When |
|---|---|
| Read a new report | Within 2 working days, the same target as every support message (`SUPPORT_REPLY_TIME`). |
| Something that may be illegal, or a risk to someone's safety | Act the same working day you read it. Do not wait for a second opinion to remove it. |
| Reply to the reporter | When you have decided, and within 2 working days of reading it in any case, even if only to say you are still looking. |
| An appeal | Look again and tell the person the outcome within 14 days of receiving it. The emails promise this (`MODERATION_REVIEW_DAYS`). |

Akana is not a crisis service. If a report says someone is in danger now, reply with the emergency line (999 in the UK) and the Help now page, as the saved reply does. If you believe a child is at risk or someone's life is in danger, call the police on 999 yourself.

## 4. Deciding

1. Open the report in `/admin/support`. Note its id.
2. Open `/admin/moderation`. Enter the reference from the report, or the reporter's or sender's email address, and a reason for looking (for example, the support message id). Every lookup is logged with your name.
3. Read the message or link. Decide against reader terms sections 12 and 13. The reason categories on the form are the same list:
   - unlawful, threatening, abusive or harassing;
   - sexual or hateful, or encourages self-harm or violence;
   - shares someone else's private information;
   - spam or selling;
   - other misuse under the acceptable use rules.
4. Choose the least that deals with it:
   - **Remove it.** For a single message or link. The gift message is cleared, the check-in note is cleared before it goes out, the reply is deleted, or the certificate link is turned off.
   - **Stop one feature for the sender.** For a pattern, or a second report. Gift messages, check-in notes, or replies from one check-in partner. The database refuses the feature from then on, whoever tries.
   - **Suspend the account** (owners and editors). For something serious, illegal, or repeated after a stop. The account's sessions end at once and sign-in is blocked in Supabase Auth. An access token already issued can last up to an hour on Supabase's default settings. Nothing in the account is deleted.
5. Fill in the staff note (kept, never sent), paste the support message id if there is one, tick the box and press the button. The page tells you whether the email went.
6. Reply to the reporter from the support inbox using the saved reply "A report about a message or link". Do not tell the reporter what action was taken against the other person, beyond that the report was dealt with. Never tell the sender who reported it.

**If it may be illegal.** Do not copy, download or forward child sexual abuse material, even to colleagues. Remove it, suspend the account, and report it to the Internet Watch Foundation (iwf.org.uk) or the National Crime Agency. For threats, report to the police. Note in the staff note that it was reported and to whom, but not the content.

**Emails already sent.** Gift messages and check-in notes also go out by email. Removing them takes them off Akana's pages and stops a note that has not gone yet. An email already delivered cannot be recalled. Say so if the reporter asks.

## 5. Telling the person

The page emails the person the action applies to: the buyer for a gift message, the reader for a check-in note, a certificate link or an account action, and the check-in partner for a reply or a stop on their replies. The emails use fixed words (`packages/emails/src/moderation.ts`): what was done, the reason category, the reader terms sections, and how to ask for a review. They never quote the message and never include the staff note. Each send is claimed in `email_claims` as `moderation:<action id>`, and the log row records when it went.

If the page says the email did not send, or there was no address, reply to the person from the support inbox instead and note it on the support message.

**Memberships.** Suspending an account does not cancel a membership. The suspension email tells the person we will cancel it and refund the time they could not use if they ask. When they ask, cancel it from `/admin/lookup` and refund from the suspension date.

## 6. Appeals and restoring

A person can reply to the email, or write through the contact form, and say why they think we got it wrong.

1. Where there is more than one person on the team, someone who did not make the first decision looks at it. Appeals against a suspension go to the person accountable for online safety.
2. Decide within 14 days of receiving the appeal and tell the person.
3. To restore, look the account up in `/admin/moderation`, find the item under "In place now", write why, and press "Switch it back on" or "Restore this account". The person is emailed. For an account, sign-in is unblocked in Supabase Auth. If the page says that failed, unban the user in the Supabase dashboard: Authentication, Users, the user, Unban.
4. A removed message cannot be put back. If the appeal succeeds, tell the person they may send it again.

## 7. Records

| Record | Where | Kept |
|---|---|---|
| Each removal, stop, suspension and restore: what, which item (by reference), reason category, staff note, who, when, when emailed | `public.moderation_actions` (append only) | 6 years from the action |
| What is stopped or suspended now, and when it was lifted | `public.account_restrictions` | While in place, then 6 years from when it was lifted |
| Every lookup, removal, stop, suspension and restore | `public.audit_log`, actions `moderation.*` | Never pruned by the retention sweep |
| The report itself and the replies | `public.support_messages`, the team inbox | 24 months, as other messages |

The privacy notice (section 2, "Reports and safety action", and section 8) tells people about these records. The removed words are not kept.

## 8. Monthly review

Once a month the accountable person reads `/admin/moderation`, "Recent actions", and the support inbox for the `online_safety` and `safeguarding` topics. Check that every report was read within 2 working days, every action was emailed, and every appeal was answered within 14 days. Note the counts and anything that should change the risk assessment (its section 5 lists the triggers).

## 9. What this procedure does not cover

- Copyright and other legal notices about workbook content: the takedown process in `/admin/takedowns`.
- Workbook content itself: it is Akana's own content, reviewed before release.
- Comments between business users in Studio: they are not shown to readers.
- Friend labels and nudges: the feature is off by default. If `programme_friends` is turned on, add a removal tool and update this procedure first.
