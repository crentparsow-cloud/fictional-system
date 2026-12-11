# DMCC compliance pass

Build list item 13.7. First pass 14 October 2026 against branch `platform`. Open points R6 and R9 fixed on branch `nav-dmcc`. Updated 11 December 2026 on branch `legal-wording` for the legal board decisions and the subscription rules that start on 1 January 2027.

This is an engineering audit of what the code does. It is not legal advice and does not guarantee compliance.

## Who decides

There is no solicitor. Crent decided on 11 December 2026 that no solicitor will review Akana's legal wording. Wording follows what UK law requires and what comparable UK businesses publish, as recorded by the legal board (LAW.md, MARKET.md and DECISIONS.md in the board's working folder). Every point that used to say "for the lawyer" is now either decided below or listed under "Open, for Crent" with the reason.

## Rules used

The banned practices and unfair commercial practices rules in the Digital Markets, Competition and Consumers Act 2024 (DMCC Act) Part 4 Chapter 1 have applied since 6 April 2025. The CMA can enforce them directly. Reference guidance: CMA207 (unfair commercial practices) and CMA209 (price transparency, November 2025).

The subscription contract rules (DMCC Act Part 4 Chapter 2, ss.254 to 291 and Schedules 22 to 24, with the Consumer Subscription Contracts (Cancellation and Information) Regulations 2026) start on **1 January 2027**. They apply to subscription contracts entered into on or after that date. Sources: the draft SI, regulation 1 ("These Regulations come into force on 1st January 2027"), and the Department for Business and Trade guidance published in December 2026. On 11 December 2026 the Parliament page did not yet show the SI as made, so check it before launch. Memberships sold before 1 January 2027 stay under the Consumer Contracts Regulations 2013. The code applies the same rules to every membership, whatever its start date.

- R1. Total price on every invitation to buy, with every mandatory charge (CMA207 4.16; CMA209).
- R2. No countdown timers. Seasonal launches show a date (banned practice 7).
- R3. No struck-through "was" price.
- R4. "Free" only where nothing is paid. A trial is labelled with its length and the price after it (banned practice 23).
- R5. Legal rights are not presented as a special feature of Akana (banned practice 11).
- R6. Annual shown with the yearly total as prominent as the monthly figure (CMA207 4.16).
- R7. Key pre-contract information together, separate from other text, before purchase (DMCC Act Sch 23 Part 1): whether the contract renews, when charges start, the amount and how often, any right to change the price, how to end it, when reminders are sent, and a summary of cooling-off rights.
- R8. Reminder notices before renewal payments (DMCC Act Sch 23 Part 3): about every six months on a monthly plan, before each renewal of a plan of 12 months or more, and before a trial or discounted period ends. Each is on a durable medium, clearly a reminder, and says what will be paid, when, and how and by when to cancel.
- R9. Ending the contract is straightforward and online, because sign-up is online. An email address alone does not meet the standard (DBT guidance). Confirmation follows promptly.
- R10. Cancel flow: one screen, one optional reason, at most one offer, and nothing that makes leaving longer or harder. Retention offers are allowed if they do not prolong exit.
- R11. Counts shown to the public are true and current. Reviews are from verified buyers.
- R12. Cooling-off (DMCC Act subscription rules, from 1 January 2027): 14 days from the day the contract is made, a new 14 days when a trial or discounted period turns into paid, and a new 14 days at each renewal of a plan of 12 months or more. Before 1 January 2027 the Consumer Contracts Regulations 2013 give 14 days from the contract day.

## Findings

Result key: **Pass** (meets the rule as built), **Fixed** (changed in a pass), **Gap** (the law asks for something the code does not yet do; on the pre-launch list), **Decided** (a point the old pass left for the lawyer, now settled by the legal board on 11 December 2026).

### Invitations to buy

| Item | Where | Rule | Result | Note |
|---|---|---|---|---|
| Workbook Buy button, "Buy, <price note>" | `components/catalogue/PublicBuy.tsx`, route `/w/[slug]`; price from `lib/public-offer.ts` | R1 | Pass | Button text carries the price. Prices are VAT inclusive (`lib/pricing.ts`), so the figure is the total. A code shows "The total there is the total you pay." |
| Paywall in the reader | `components/reader/PaywallCard.tsx`, route `/read/[slug]` | R1, R2 | Pass | Header comment and `components/reader/paywall.test.ts` forbid "only today", "hurry", "last chance", "ends", "limited" and "countdown". |
| Membership offer | `components/membership/MembershipOffer.tsx` | R1, R4, R7 | Pass, with a gap under R7 | See key terms below. |
| Pricing page | `app/pricing/page.tsx`, `lib/pricing-page.ts`, route `/pricing` | R1, R4 | Pass | Prices from `lib/price-display.ts`. Trial line comes from `trialLabel`. |
| Promotion code | `lib/promo-code.ts`, route `/code` and `/w/[slug]?code=` | R3 | Pass | Shows the price with the code, never a "was" figure. |
| Checkout hand-off | `app/api/checkout/route.ts`, `app/api/checkout/membership/route.ts` | R1 | Pass | Stripe Checkout shows the final total. Adaptive Pricing (other currencies, with a conversion charge) is a Stripe dashboard switch and is off. Akana sells in GBP only (`lib/pricing.ts`). |
| Organisation licences | `app/org/billing/page.tsx`, `components/org/StartForms.tsx`, `components/org/OrgBuyerTypeAdmin.tsx` | R7 to R12 | Decided | An organisation that buys as a business is not a consumer, so the consumer subscription rules do not apply to it. The code also lets staff mark an organiser as a consumer (personal plan). For those, reminder notices (`app/api/org/billing-mail`), the 14-day cooling-off and cancelling on Billing apply. |

### Labels and "free"

| Item | Where | Rule | Result | Note |
|---|---|---|---|---|
| "Week 1 is free, no card" | `lib/free-label.ts`, shown on `/w/[slug]`, library cards and the quiz | R4 | Pass | True: the first unit is read with no payment and no card. |
| "Start week 1 free" button | `app/w/[slug]/page.tsx` | R4 | Pass | Same free unit. No card asked. |
| "Your free week and your answers stay here" | `components/reader/PaywallCard.tsx` | R4 | Pass | Same. |
| Trial label | `lib/membership-trial.ts` `trialLabel`; `app/pricing/page.tsx`; `components/membership/PlanToggle.tsx` | R4 | Pass | Format "14 days, then £7.99 a month" with today's settings. The length comes from `app_config` and the price from `lib/pricing.ts`. The word "free" is never used for the trial. `lib/trial-label-guard.test.ts` fails if "free trial" appears. |
| Pilot "(free)" | `app/org/billing/page.tsx` | R4 | Pass | Staff and organisation admins only. A pilot is never billed. |
| Demo titles | Demo badge; checkout refuses them | R4 | Pass | Not sold, so no price or "free" claim. |
| Legal rights as features | `/legal/refunds`, `lib/pricing-page.ts`, `lib/trust-strip.ts` | R5 | Decided | The legal board decided that cooling-off is described as the legal right it is, in plain words, and never as an Akana extra. The pricing line now reads "Cancel in the first 14 days and you are refunded for the days you have not used." The refund policy and reader terms (owned by the consumer drafter) carry the same rule. |

### Timers and scarcity

| Item | Where | Rule | Result | Note |
|---|---|---|---|---|
| Countdown timers | Whole app | R2 | Pass | No timer in any reader, catalogue or pricing component. The `setInterval` uses found are `components/you/AppearanceApply.tsx` and `components/reader/PauseBar.tsx`. Neither counts down to an offer. |
| Seasonal offers | none built | R2 | Pass | When built, show dates. |
| Scarcity wording | `lib/price-display.test.ts` | R2 | Pass | Test fails on "only today", "ends", "hurry", "countdown", "was", "save", "off". |

### Price display

| Item | Where | Rule | Result | Note |
|---|---|---|---|---|
| Struck-through prices | CSS and components | R3 | Pass | No `line-through`, `<s>` or `<del>` in `app/` or `components/`. |
| Monthly plan line | `lib/price-display.ts` `monthlyPlanLine` | R1 | Pass | "£X a month", with "£X each month until you cancel". |
| Yearly plan line | `lib/price-display.ts` `yearlyPlanLine`, `lib/pricing-page.ts`, `components/reader/paywall.ts`, `lib/membership.ts` `autoRenewNotice`, `app/api/checkout/membership/route.ts` | R6 | **Fixed** | The yearly total leads and the monthly equivalent sits beside it at the same size and weight. The Stripe pay screen for the annual plan opens with the yearly total, taken once. Tests: `lib/price-display.test.ts`, `lib/pricing-page.test.ts`, `components/reader/paywall.test.ts`, `lib/membership.test.ts`. |
| Local currency display | `lib/markets.ts`, `lib/pricing.ts` | R1 | Decided | GBP only. Check again before any other currency is sold. |

### Key terms, reminders and cooling-off

| Item | Where | Rule | Result | Note |
|---|---|---|---|---|
| Key terms together before purchase | `components/membership/MembershipOffer.tsx` (Plan, Billing, Trial, Reminder email, First payment, Renews at, To cancel) | R7 | Pass, with a gap | One panel carries the plan, the price and how often, the trial and its reminder date, the first payment, renewal and how to cancel. Two things the subscription rules list are not in the panel: a summary of cooling-off rights (it sits in the consent text just below the panel, `lib/checkout-consent.ts`), and when renewal reminders are sent. **Gap**: add both lines to the panel. |
| Immediate-access consent | `lib/checkout-consent.ts`, migration 0019 | R5 | Pass | Unticked box, versioned wording, recorded with the session. |
| Trial reminder | `lib/stripe-webhook.ts` (`customer.subscription.trial_will_end`), email `trial_ending` in `packages/emails/src/reader.ts` | R8 | Pass | Stripe raises the event three days before a trial ends (`TRIAL_REMINDER_LEAD_DAYS` in `lib/membership-trial.ts`). The email gives the date of the first payment, the amount and how often, and says that cancelling before that date means no charge. Sent once per subscription and trial end. The offer shows the same date. |
| Annual renewal reminder | `lib/stripe-webhook.ts` (`invoice.upcoming`, template `renewal_notice`) | R8 | Pass, with gaps | Sent for yearly plans (one or two people) that are set to renew. It gives the renewal date, the amount and how to cancel before that date. **Gap**: the number of days before renewal is set by Stripe's "upcoming renewal events" setting in the dashboard, not in code, so the key terms cannot state it. Set it and state it. **Gap**: LAW.md records an extra, earlier reminder for plans of 12 months or more. Only one renewal reminder is sent. Check against the made SI and add the second notice if it is required. |
| Six-monthly reminder, monthly plan | `lib/membership-reminders.ts`, `app/api/membership/reminders` (daily at 08:41), migration 0011, template `membership_terms_reminder` | R8 | Pass | Sent once in each six-month period, 3 to 14 days before a renewal payment. It states the price, how often, the next payment date and how to cancel. |
| Reminder content check | `packages/emails/src/reader.ts` | R8 | Gap | The three reminders carry the date, the amount and how to cancel. Before launch, check each against the full list in Sch 23 Part 3 of the made SI (for example any statement of future payments or a minimum total) and against the prominence rule (reg 34). |
| Cooling-off windows | `lib/membership-refund.ts` (`coolingOffWindow`), `lib/cancel-flow.ts` | R12 | Pass | The window opens when the membership starts; at the first payment after a trial; and at the start of each renewed year on a yearly plan. A monthly renewal opens no new window. Each window ends at midnight, London time, at the end of the 14th day after the day it opened (MO-05, MO-06). A cancel inside a window ends the membership at once and refunds the unused days pro rata. Cancelling during a trial costs nothing and access ends when the trial ends. |
| Trial lengths | `lib/membership-trial.ts` (14 days monthly, 21 yearly, card required) | R4 | Pass | Settings in `app_config` (migration 0042), capped at 60 days. |

### Cancellation

| Item | Where | Rule | Result | Note |
|---|---|---|---|---|
| Cancel route | `app/(reader)/you/page.tsx` (Cancel membership), `app/(reader)/you/membership/cancel/` (`page.tsx`, `CancelForm.tsx`, `actions.ts`), `lib/membership-cancel.ts` | R9 | **Fixed**, Decided | Two taps: You, then the Cancel button on the cancel screen. The action ends the plan at the period end through the Stripe API, inside Akana. The legal board accepts this as straightforward online exit. A written request to support also works, but is never the only route. The Stripe portal (`app/api/billing/portal/route.ts`) is for card updates and invoices; its button on You is "Update your card". |
| Cancel button label | `components/membership/MembershipOffer.tsx` | R9 | Pass | Label is plain "Cancel". |
| Confirmation | `packages/emails` (`cancellation` template), `app/api/stripe/webhook/route.ts`, `lib/cancellation-confirm.ts`, `app/api/membership/cancel-emails/route.ts`, `vercel.json` | R9 | **Fixed** | Sent from the webhook when Stripe reports the change. If the send fails, an ops alert opens (`cancel_email_failed`). A daily run at 09:11 sends again for every membership set to end in the last three days; the claim in `email_claims` stops a second copy. |
| Cancel flow: reason and offers | `lib/cancel-flow.ts`, `app/(reader)/you/membership/cancel/page.tsx` | R10 | Pass, with an open point | One screen, one optional reason (Stripe's own codes, no free text), one offer, which is a pause, and a Cancel button that works without the reason or the offer. The earlier rule of no offer on a mental health shelf cannot be met as built, because a membership covers every shelf (PB-C4). Open, for Crent. |
| Confirmshaming | `packages/emails`, `docs/VOICE.md` | R9 | Pass | The cancellation email states the fact and what the reader keeps. |

### Counts and reviews

| Item | Where | Rule | Result | Note |
|---|---|---|---|---|
| Public counts | `/publish`, `/organisations` text | R11 | Pass | Text describes counts shown to organisation leads. No reader count, rating or review is shown on a public page. Counts under five are hidden. |
| Reviews | none built | R11 | Pass | The verified-buyer rule applies when built. |

## Decided on 11 December 2026 (formerly "For the lawyer")

1. Start date of the subscription regime: 1 January 2027, for contracts made on or after that date (draft SI reg 1; DBT guidance, December 2026). Confirm the SI was made.
2. Two-tap in-app cancel meets R9.
3. The 14-day line is stated as the legal right, not as a favour (R5).
4. Cooling-off must be summarised with the other key terms (R7). This is now a gap, below.
5. Organisation licences bought as a business are outside the consumer rules; consumer organisers get reminders, cooling-off and cancelling on Billing as the code already does.
6. Local currency: GBP only for now.

## Gaps for the pre-launch list

1. Key terms panel: add a cooling-off summary and the timing of renewal reminders (`components/membership/MembershipOffer.tsx`).
2. Annual renewal reminder: set the Stripe "upcoming renewal events" lead time, state it in the key terms and reader terms, and add an earlier second notice if the made SI requires it.
3. Check all three reminder emails against Sch 23 Part 3 and reg 34 of the made SI.
4. Adaptive Pricing: if it is switched on, show the converted total before payment (R1).
5. Stripe dashboard: set the customer portal to card and invoices only, or create a configuration with cancellation off and put its id in `STRIPE_PORTAL_CONFIGURATION_ID`.

## Open, for Crent

- The pause offer on the cancel screen for members who read mental health titles (PB-C4, R10).
- Confirm the subscription SI was made before launch.
