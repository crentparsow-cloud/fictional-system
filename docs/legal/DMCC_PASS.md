# DMCC compliance pass

Build list item 13.7. First pass 14 October 2026 against branch `platform`. Open points R6 and R9 fixed on branch `nav-dmcc`. Updated 11 December 2026 on branch `legal-wording` for the legal board decisions and the subscription rules that start on 1 January 2027. Updated again on 11 December 2026 on branch `build-L1` (build round 3) for the regime as in force from 1 January 2027. Updated on 12 December 2026 on branch `build3` (round 3 part B and review 3) for the tenant site join, the Group plan, discounted periods and the send records.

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
| Membership offer | `components/membership/MembershipOffer.tsx` | R1, R4, R7 | **Fixed** | See key terms below. Joining opens the last step (`components/membership/JoinLastStep.tsx`). |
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
| Key terms together before purchase | `components/membership/JoinLastStep.tsx` on every join path (MembershipOffer, PricingJoin, PaywallCard, PublicBuy, StudentJoin); rows from `lib/membership-schedule.ts` `keyInformationRows`; content from `GET /api/checkout/membership` | R7 | **Fixed** | One "Key information" block, apart from other text, with no extra click, for the price this reader will pay: plan, price and period, first payment, renews with no minimum term, price changes, how to cancel, when reminders are sent (stated as day ranges) and the cooling-off rights. MembershipOffer's own panel carries the same reminder and cooling-off rows. |
| Immediate-access consent | `lib/checkout-consent.ts`, migration 0019 | R5 | Pass | Unticked box, versioned wording, recorded with the session. |
| Express acknowledgement of the duty to pay | `lib/checkout-consent.ts` `PAYMENT_ACK`, `JoinLastStep.tsx`, `app/api/checkout/membership/route.ts`, migration 0087 `public.subscription_payment_acks` | Express acknowledgement (LAW.md 3a) | **Fixed** | Separate unticked box at the last step: "I understand I will pay [price] every [period] until I cancel." The route refuses without it (409 payment_ack_required) or with words for another price (409 payment_ack_changed), and records the words, amount, currency, period and time against the membership consent before Stripe is called. The tenant site join form (`app/site/join`) does not have it yet: see gaps. |
| Trial reminder | `lib/membership-schedule.ts` and `app/api/membership/reminders` (daily, `trial_ending` 2 to 3 days before the trial ends), migration 0087; Stripe `trial_will_end` as a second path under the same key | R8 | **Fixed** | Sent from Akana's own schedule. One email, whichever path is first (key `trial_reminder:<sub>:<date>`). States the date, the amount, later payments, how to cancel and the 14 days after the first payment. |
| Annual renewal reminder | `lib/membership-schedule.ts`, `app/api/membership/reminders`, migration 0087 (`renewal_early` 21 to 30 days, `renewal_final` 3 to 7 days before) | R8 | **Fixed** | Two reminders before each yearly renewal from Akana's own schedule. Stripe's `invoice.upcoming` is dropped unless it lands inside 3 to 7 days (`lib/membership-email.ts`), and shares the final reminder's key, so Stripe's dashboard setting no longer decides the timing. |
| Six-monthly reminder, monthly plan | `lib/membership-reminders.ts`, `app/api/membership/reminders` (daily at 08:41), migration 0011, template `membership_terms_reminder` | R8 | Pass | Sent once in each six-month period, 3 to 14 days before a renewal payment. It states the price, how often, the next payment date and how to cancel. |
| Reminder content | `packages/emails/src/reader.ts` (`trial_ending`, `renewal_notice`, `membership_terms_reminder`) | R8 | **Fixed**, check | Each says the payment is owed unless the member cancels, the date and amount, later payments, how and by when to cancel, and the 14-day right (or that monthly renewals start none). The facts sit in the first panel. Check against the made SI and reg 34 before launch. |
| Renewal cooling-off notice | `app/api/membership/reminders` (`cooling_off`), template `cooling_off_notice`, migration 0087 | R12 | **Fixed** | Sent on the day a trial converts to paid or a yearly plan renews, or on the next daily run (up to 3 days' catch-up). States the new 14 days, the last day on the UK calendar, how to cancel and the refund. |
| Proof of sending | `public.email_claims` (0010), retention rows `email_claims` and `subscription_notice_claims`, `app.is_subscription_notice_claim` (0091) | Burden of proof | **Fixed** (review 3) | Every notice claims a dedupe key before it is sent; a failed send releases it. Keys of subscription notices (renewal_early, renewal_notice, trial_reminder, cooling_off_notice, discount_ending, membership_terms_reminder, org_terms_reminder, cancellation) are kept 72 months; other keys 13 months. Privacy notice section 8 says so. The key shows that a notice went and when, not its words: the words are the template at that commit. |
| Cooling-off windows | `lib/membership-refund.ts` (`coolingOffWindow`), `lib/cancel-flow.ts` | R12 | Pass | The window opens when the membership starts; at the first payment after a trial; and at the start of each renewed year on a yearly plan. A monthly renewal opens no new window. Each window ends at midnight, London time, at the end of the 14th day after the day it opened (MO-05, MO-06). A cancel inside a window ends the membership at once and refunds the unused days pro rata. Cancelling during a trial costs nothing and access ends when the trial ends. |
| Trial lengths | `lib/membership-trial.ts` (14 days monthly, 21 yearly, card required) | R4 | Pass | Settings in `app_config` (migration 0042), capped at 60 days. |
| Tenant site join | `app/site/join` (`page.tsx`, `action.ts`), `lib/tenant-checkout-flow.ts` `tenantMembershipQuote` and `startTenantMembershipCheckout`, `components/membership/KeyInformation.tsx`, migrations 0087 and 0090 | R7, R8, R12, express acknowledgement | **Fixed** (round 3 part B) | The branded site join has two steps like the Akana site. The last step shows the same key information block (`keyInformationRows`) for this reader's price and trial, the membership consent box and the separate unticked payment box. The server works the price out again, refuses without the tick or with other words, and records the acknowledgement through `record_subscription_payment_ack` against the tenant consent before Stripe is called. A tenant-sold membership is an Akana marketplace subscription, so `due_subscription_notices` sends it the same reminders and cooling-off notices (0090 SQL test). |
| Group plan bought by a person for their own group | `app/org/start` (`page.tsx`, `actions.ts`), `components/org/StartForms.tsx`, `lib/org-payment-ack.ts`, `lib/org-payment-ack-server.ts`, migration 0090 `public.org_payment_acks`; organisation terms section 1 ("Who is buying") and section 7 | R7, R8, R9, R12, express acknowledgement | **Fixed** (round 3 part B), Decided | The Group plan buyer is treated as a consumer (buyer_type consumer since 0031). The order form shows the key information for the monthly total and a separate unticked box naming it. The action checks the tick and the words against the Stripe price and records them against the organisation terms acceptance before Stripe. Reminders every six months (`org_terms_reminder`, 3 to 14 days before), cancelling on Billing, 14 days from the first payment, confirmation within 24 hours. Monthly with no trial or discount, so no renewal cooling-off. Team, small organisation and invoiced plans are bought for an organisation and are not consumer contracts; the terms say the buyer acts for it. |
| Discounted periods (student price, codes, a friend's invitation) | `lib/stripe-webhook.ts` and migration 0090 (`subscription_invoices.discount_minor`, `subscriptions.full_price_from`, `record_invoice_discount`), `app/api/membership/reminders` (`discount_ending`, `cooling_off_full_price`), `lib/membership-refund.ts`, `lib/cancel-flow.ts`, template `discount_ending` | R8, R12 | **Fixed** (round 3 part B), check | Reminder 1 to 7 days before the first full-price payment, sent once Stripe's next invoice shows no discount, with its amount. The first full-price payment opens a new 14 days, with a notice on the day or within 3 days. The cancel page, the webhook and the refund agree. At the student price the key information and the payment box name the standard price that follows (review 3). Needs STRIPE_SECRET_KEY on the cron: without it no `discount_ending` email goes. If the student price is removed less than a day before a payment, the reminder cannot go 1 to 7 days before (BUILT-M open 3). |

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
4. Cooling-off must be summarised with the other key terms (R7). Built in round 3.
5. Organisation licences bought as a business are outside the consumer rules; consumer organisers get reminders, cooling-off and cancelling on Billing as the code already does.
6. Local currency: GBP only for now.

## Gaps for the pre-launch list

1. Closed in round 3 part B: the tenant site join has the key information and the payment box (see the row above).
2. Check all reminder emails and the cooling-off notice against Sch 23 Part 3 and reg 34 of the made SI.
3. Closed in round 3 part B: discounted periods get the reminder and the renewal cooling-off notice (see the row above). Run the Stripe test clock steps in BUILT-M before launch.
4. Adaptive Pricing: if it is switched on, show the converted total before payment (R1).
5. Stripe dashboard: set the customer portal to card and invoices only, or create a configuration with cancellation off and put its id in `STRIPE_PORTAL_CONFIGURATION_ID`.
6. Gift memberships do not renew. Whether they fall outside s.254 is still to be checked (LAW.md 3a).

## Open, for Crent

- The pause offer on the cancel screen for members who read mental health titles (PB-C4, R10).
- Confirm the subscription SI was made before launch.
