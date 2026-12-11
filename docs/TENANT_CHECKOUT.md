# Checkout on tenant hosts (fix plan 2, batch 6)

A reader signed in on a white-label site (F-133, docs/TENANT_SIGN_IN.md) can buy the paid parts of a workbook that site lists, or an Akana membership, without leaving the site. Akana is the seller of record. Off by default, behind two switches.

Status: built on branch `fix2-b6`, not applied to any database. Nothing changes on any host until the switches in section 6 are set.

Code: `supabase/migrations/0083_tenant_checkout.sql`, and in `apps/web`: `lib/tenant-checkout.ts` (words, addresses, Stripe parameters, form parsing), `lib/tenant-checkout-flow.ts` (the order, every effect passed in), `lib/tenant-checkout-server.ts` (the real effects), `app/site/buy/[slug]`, `app/site/join`, `app/site/paid`, the paywall in `app/site/read/[slug]` and `app/site/w/[slug]`, the list in `app/site/account`, and the sale-tenant check in `lib/stripe-webhook.ts`. Tests: `supabase/tests/0083_tenant_checkout.sql`, `lib/tenant-checkout.test.ts`, `lib/tenant-checkout-flow.test.ts`, `lib/tenant-checkout-redteam.test.ts`, `lib/tenant-checkout-routes.test.ts`.

## 1. What a sale on a tenant site is

| | Akana site | Tenant site |
|---|---|---|
| Seller, Stripe account | Akana | Akana. A tenant whose `seller_of_record` is `tenant` never gets this checkout. |
| Price | `price_points`, the reader's market | The listing's price point, else the workbook's, as the site shows it. Checked again by the database. |
| Consent | Immediate access, ticked, recorded before Stripe | The same wording and register (`checkout_consents`), recorded by the service role for the verified reader. `tenant_id` is the site. |
| Cooling-off | Workbook: lost on immediate access. Membership: pro rata in 14 days | The same. The same Stripe parameters and webhook. |
| Idempotency | Key from the reader, the kind and every parameter | The same function. |
| Return addresses | Akana's configured origin | `https://<host>`, the host the request resolved to through the proxy's resolver. Never a forwarded header, a form field or the browser. |
| What Stripe sees | "Akana workbook", the AK code | "Akana workbook", "AK-xxxx on <site>, powered by Akana". Never a title or topic. |
| Entitlement | The workbook's own tenant | The same row. One account (F-133). |
| Purchase row | `tenant_id` = storefront | `tenant_id` = the workbook's own tenant (the marketplace for a membership), `sale_tenant_id` = the site. |
| Receipt and royalty line | Channel from the purchase | `sale_tenant_id` copied from the purchase by trigger. Channel set by the database: own-link when the title's publisher owns the site, otherwise the normal sale rate. Flagged for Crent. |

A title bought on a tenant site opens on the Akana site, and a title the account holds (bought anywhere, or opened by a membership, gift or seat) opens in full on a tenant site that lists it, **while checkout is on for that site**. With checkout off the tenant site shows the free part only, exactly as before. That keeps the rule that nothing changes on a host until its switches are set. A tenant session still has no read on paid sections: the page asks `tenant_checkout_reader_state` (service role) what the reader holds, and reads the sections for that reader's pinned version with the service role.

A membership bought on a tenant site is an Akana membership on the marketplace tenant. The join page says so, and says it is managed and cancelled on the Akana site. Single-person plans only.

Today a real tenant may list only its own organisation's titles (0023), so every tenant sale is at the own-link rate. The other branch is tested with that guard set aside.

## 2. The checkout order

`lib/tenant-checkout-flow.ts`. Each step refuses with a named reason and nothing is written or sent.

1. The host is a white-label tenant, sign-in is on, checkout is on (`tenant_checkout_enabled` and `TENANT_CHECKOUT=1`), and the host makes a valid origin. Otherwise `closed`.
2. The central scope check (`getScopedUser`, `lib/session-scope-server.ts`): a verified `tenant_reader` token whose claim names this tenant. Otherwise `signed_out`.
3. No verified second factor on the account (`two_step`), as sign-in refuses.
4. The gates: not read only (`read_only`), 18 or over and the current terms (`gates`).
5. The terms version and the consent version the page showed (`terms`, `consent`).
6. Workbook: listed here (`not_listed`), not demo (`demo`), not on the faith shelf or genre (`faith`), live, priced (`no_price`), not already owned (`owned`; a team seat does not count, as on the Akana site). Membership: plan open, not already a member or a shared place holder (`member`).
7. Workbook: the reader's earlier pending sessions for the title are expired, as on the Akana site (MO-03); one already paid refuses this checkout as `owned` (RX2-5, 0084).
8. Record the consent (the database checks steps 1, 3, 4 and 6 again and allows 10 an hour, `busy`), create the session with its idempotency key, link the consent, write the pending purchase (the database checks it again and sets the channel). A failure after the session exists expires it. Every tenant session can be paid for 30 minutes only (`expires_at`, Stripe's shortest), not Stripe's default 24 hours.

## 3. The webhook

Fulfilment needs no tenant trust. The grant reads the purchase row only, as before. Before granting, `saleTenantMismatch` compares `sale_tenant_id` in the session metadata Akana wrote with the row's `sale_tenant_id`. Both absent is an Akana site sale. Any difference, including a repo that did not read the column, is not granted: the outcome is `sale_tenant_mismatch` and staff get an alert so the payment can be refunded.

Then (RX2-5, 0084) the webhook asks `tenant_sale_open` for the sale's site. If the site was suspended, or its checkout or sign-in switched off, after the session was made, nothing is granted: the payment is refunded in full (a membership is cancelled at once and its invoice refunded), the purchase is closed as refunded by `purchase_refuse_tenant_sale`, the outcome is `tenant_sale_refused` and staff are told. A repo that cannot ask grants nothing either.

## 4. Threat model

| Threat | What happens |
|---|---|
| A session for tenant A buys on tenant B's host. | The scope check refuses a token whose claim is not B; the flow checks the claim again. Tested with the real `scopeDecision`. |
| The browser names another tenant, a price, a user or a return address. | The forms are parsed for the workbook, the plan and two versions only. The tenant and host come from the resolver, the price from the database, the user from the verified token. Tested. |
| The app is wrong about the tenant on the purchase. | The database refuses a tenant sale unless checkout is open for that site, the site lists the title at that price point, the title is live, public, not demo and not faith, and the entitlement tenant is the workbook's own (AKT01, AKT02). The site and channel never change afterwards. |
| A forged or altered Stripe session names another site. | The webhook compares the metadata with the row and grants nothing on a difference. |
| `tenant_reader` gains a privilege. | None is granted. Every new function is revoked from public and granted by name; the 0073 catalogue test and block 2 of the 0083 test check it. Consent, purchase and holdings go through the service role behind the scope check. |
| A two-step account buys where its second step cannot be asked. | Refused in the app and in `record_tenant_checkout_consent` (AKT03). |
| An account with a deletion pending buys. | Refused in the app and the database (AKT03). |
| A demo or faith title is sold on a tenant site. | Refused in the app, the consent function and the purchase trigger. A demo site never has checkout. |
| The switch is flipped without an owner, a second factor or a reason, or by a direct write. | `set_tenant_checkout` asks for all three and audits; a trigger refuses every other write of the flag. Switching sign-in off closes checkout too. |
| A reader opens many sessions. | 10 consents an hour per reader from tenant sites, in the database, before Stripe is called. |
| A hijacked tenant host. | It reaches what a hijacked host already reached (F-133): that reader's rows in that tenant, plus the paid sections of titles the reader holds that the site lists. It can start a checkout, but Stripe's page is Akana's and the payment is Akana's. It cannot redirect Stripe elsewhere: the return addresses are its own host. |

### Open risks

1. Paid sections of held titles are read with the service role on a tenant host. The read is for one version of one listed title, after the database says the reader holds it.
2. A session paid after checkout is switched off is refunded, not fulfilled (0084). A membership on a trial has nothing to refund and is only cancelled.
3. The webhook route now selects `sale_tenant_id`. Apply 0083 before deploying this code, or every purchase lookup fails.

## 5. Not built

Student, referral and /code offers on tenant sites; shared membership plans; refunds on the tenant site (done on the Akana site); tenant-branded receipts.

## 6. Go-live steps for Crent

1. Apply `0083_tenant_checkout.sql` on staging, then deploy.
2. In Vercel set `TENANT_CHECKOUT=1` and build fresh.
3. Sign-in must already be on for the tenant (docs/TENANT_SIGN_IN.md).
4. Switch checkout on for the tenant with a reason, as a platform owner with a second factor. `public.set_tenant_checkout` does this, but there is no button on `/admin/white-label` yet, and the SQL Editor cannot call it because it is not a signed-in owner session. Ask Claude to add the button beside the sign-in switch before this step.
5. On staging in Stripe test mode: buy a listed title on the tenant host, return to `/paid`, open it, check it also opens on the Akana site, and check the account page lists it.
