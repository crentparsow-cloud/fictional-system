# Cookie table: record of what the site sets (review findings M23, PO-08, M22)

Updated 11 December 2026. The proposal in earlier versions of this file has been applied. The cookie statement (`docs/legal/cookie-statement.md`, shown at `/legal/cookies`) now carries the full table. This file keeps the evidence behind each row, so the statement can be checked against the code.

## Cookies the code sets

Checked in the code on 11 December 2026.

| Name | Set in | Holds | Flags and lifetime |
|---|---|---|---|
| `__Host-akana-auth` (and `.0`, `.1` chunks; `-code-verifier` during email link sign-in) | `apps/web/lib/supabase/server.ts`, `apps/web/lib/supabase/proxy.ts` (name in `apps/web/lib/tenant-session-store.ts`) | The sign-in session. The code verifier is written by `signInWithOtp` (PKCE) and read by `exchangeCodeForSession` in `apps/web/app/auth/callback/route.ts`. Google sign-in uses an ID token (`apps/web/app/auth/google/route.ts`) and writes no verifier. | HttpOnly, Secure, SameSite=Lax, path `/`. No maxAge is passed, so `@supabase/ssr` applies its default of 400 days (`DEFAULT_COOKIE_OPTIONS`). Cleared on sign-out. |
| `__Host-akana-tenant-session` | `apps/web/lib/tenant-sign-in-server.ts` (options in `apps/web/lib/tenant-session-store.ts`; cleared in `apps/web/lib/supabase/proxy.ts`) | A random 43-character reference to a sealed server-side session for one tenant host. Only with `TENANT_SIGN_IN=1` and the tenant's flag on. | HttpOnly, Secure, SameSite=Lax, path `/`, 30 days; the server ends it after 7 days unused. |
| `akana_signin_email` | `apps/web/app/(auth)/sign-in/action.ts`; `apps/web/app/site/sign-in/action.ts` | The email address a code was sent to. | HttpOnly, SameSite=Lax, path `/sign-in`, 600 seconds. Secure on https (always Secure on tenant hosts). |
| `akana_signin_request` | `apps/web/app/(auth)/sign-in/action.ts` (AS-02, migration 0084) | A random token binding the code's tries to this browser. Akana site only. | Same options as `akana_signin_email`, 600 seconds. |
| `akana_no_count` | `apps/web/app/counting/action.ts` (name in `apps/web/lib/funnel.ts`) | The value `1`. | HttpOnly, SameSite=Lax, path `/`, Secure in production, 395 days. |

No other `cookies().set`, `response.cookies.set` or `document.cookie` write exists in `apps/web` or `packages` outside tests.

## Third-party scripts and their switches

- Google Identity Services: only while `NEXT_PUBLIC_GOOGLE_CLIENT_ID` is set, and only on the paths in `ONE_TAP_PATHS` (`apps/web/csp.mjs`: `/sign-in`, `/try/:slug`). Since build round 3 (L2) the page shows Akana's own "Continue with Google" button and fetches nothing from Google on load. The script is added only in the button's press handler (`apps/web/components/auth/GoogleOneTap.tsx`, `start()`), then Google's button and account chooser appear. `apps/web/components/auth/google-on-press.test.ts` fails the build if the script is loaded anywhere else. After the press Google may read or set its own cookies.
- Sentry: only while `SENTRY_DSN` or `NEXT_PUBLIC_SENTRY_DSN` is set. Bundled SDK, no script tag, no cookies. Replay stays off while `NEXT_PUBLIC_SENTRY_REPLAY_ON_ERROR` is blank; the privacy notice says "We do not record your screen or your session", so it must stay blank.
- Stripe: hosted checkout on Stripe's own page. The CSP allows `js.stripe.com`, but no page loads it today.
- Web push: no script and no cookie. Only while the three `VAPID_*` variables are set and the `web_push` flag is on.

## Open points

1. Google sign-in and consent: closed in build round 3 (L2). The Privacy and Electronic Communications Regulations allow storage or access without consent only where it is strictly necessary for the service the user asked for (ICO guidance on storage and access technologies, 29 April 2026). The script now loads only after the visitor presses "Continue with Google", which is the visitor asking for that service, so no separate consent step is used. The cookie statement and privacy notice say so. `NEXT_PUBLIC_GOOGLE_CLIENT_ID` can be set in production once the Google OAuth client exists.
2. The device visit counter (`akana.onboarding.v1` in localStorage) is used to hold back the install prompt and the membership offer until a second visit. It is disclosed in the statement. Whether it fits an exception (a functionality preference) or needs consent is a judgement to record in the DPIA.
3. Confirm the table in a browser on the live site before launch (PB-A2), including the chunked and code-verifier names.
