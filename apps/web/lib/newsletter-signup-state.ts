/**
 * What the newsletter sign-up form needs in the browser, and nothing else
 * (PR-09). lib/newsletter-signup.ts holds the rules and imports the house
 * style checks and @akana/emails, which must stay on the server.
 */
export const NEWSLETTER_HONEYPOT = "company_site";

export type SignupState =
  | { status: "idle"; attempt: number }
  | { status: "done"; attempt: number; message: string }
  | { status: "error"; attempt: number; message: string; email: string };

export const INITIAL_SIGNUP_STATE: SignupState = { status: "idle", attempt: 0 };
