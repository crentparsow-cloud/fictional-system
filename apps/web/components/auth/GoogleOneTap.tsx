"use client";

import { useEffect, useRef, useState } from "react";
import { GOOGLE_GSI_SCRIPT, GOOGLE_SIGNIN_PATH, hashNonce, newNonce } from "@/lib/google-signin";

/**
 * Sign in with Google (13.1), loaded only when the visitor asks for it.
 *
 * The page shows Akana's own "Continue with Google" button. Nothing from
 * Google is fetched until it is pressed (PECR reg 6: Google's script and any
 * cookies it sets are not strictly necessary for a visitor who signs in by
 * email). On the press, Google's library loads, Google's own button takes the
 * place of ours and Google's account chooser is opened. Rendered only when the
 * server passes a client id, which it does only while
 * NEXT_PUBLIC_GOOGLE_CLIENT_ID is set; the page that renders it must be in
 * ONE_TAP_PATHS (apps/web/csp.mjs) so its policy allows accounts.google.com.
 *
 * Google returns an ID token to the callback. It goes to POST /auth/google as
 * an ordinary form submission with the nonce it was minted for, and the
 * server exchanges it for a Supabase session (signInWithIdToken). The
 * session cookie is HttpOnly, so no token is ever handled by client code
 * beyond the hand-off.
 */

type GoogleId = {
  initialize: (config: Record<string, unknown>) => void;
  prompt: () => void;
  renderButton: (parent: HTMLElement, options: Record<string, unknown>) => void;
  cancel: () => void;
};

declare global {
  interface Window {
    google?: { accounts?: { id?: GoogleId } };
  }
}

type Stage = "idle" | "loading" | "ready" | "failed";

export function GoogleOneTap({ clientId, next, label }: { clientId: string; next: string; label: string }) {
  const formRef = useRef<HTMLFormElement>(null);
  const credentialRef = useRef<HTMLInputElement>(null);
  const nonceRef = useRef<HTMLInputElement>(null);
  const buttonRef = useRef<HTMLDivElement>(null);
  const [stage, setStage] = useState<Stage>("idle");

  // Nothing loads on mount. On unmount, close Google's chooser if it was opened.
  useEffect(
    () => () => {
      try {
        window.google?.accounts?.id?.cancel();
      } catch {
        // The library was never loaded.
      }
    },
    [],
  );

  async function start() {
    if (stage === "loading" || stage === "ready") return;
    setStage("loading");
    try {
      const nonce = newNonce();
      const hashed = await hashNonce(nonce);
      await loadGsi();
      const id = window.google?.accounts?.id;
      if (!id) throw new Error("gsi_missing");
      id.initialize({
        client_id: clientId,
        callback: (response: { credential?: string }) => {
          if (!response.credential || !formRef.current || !credentialRef.current || !nonceRef.current) return;
          credentialRef.current.value = response.credential;
          nonceRef.current.value = nonce;
          formRef.current.submit();
        },
        nonce: hashed,
        context: "signin",
        ux_mode: "popup",
        auto_select: false,
        cancel_on_tap_outside: true,
        itp_support: true,
        use_fedcm_for_prompt: true,
      });
      if (buttonRef.current) {
        id.renderButton(buttonRef.current, { type: "standard", theme: "outline", size: "large", text: "continue_with", shape: "pill", logo_alignment: "center" });
      }
      id.prompt();
      setStage("ready");
    } catch {
      setStage("failed");
    }
  }

  return (
    <div className="google-signin" aria-label={label}>
      {stage === "idle" || stage === "loading" ? (
        <button type="button" className="btn secondary google-continue" onClick={start} disabled={stage === "loading"} aria-busy={stage === "loading"}>
          {label}
        </button>
      ) : null}
      {/* Empty until Google draws its button here after the press. */}
      <div ref={buttonRef} className="google-signin-button" />
      {stage === "ready" ? <p className="muted small">Choose your Google account. If no window opened, press the Google button.</p> : null}
      {stage === "failed" ? (
        <p className="muted small" role="status">
          Google sign-in did not load. You can sign in with your email address instead.
        </p>
      ) : null}
      <form ref={formRef} method="post" action={GOOGLE_SIGNIN_PATH} hidden>
        <input ref={credentialRef} type="hidden" name="credential" value="" readOnly />
        <input ref={nonceRef} type="hidden" name="nonce" value="" readOnly />
        <input type="hidden" name="next" value={next} readOnly />
      </form>
    </div>
  );
}

/** Load Google's library once, only when called. Resolves when window.google is ready. */
function loadGsi(): Promise<void> {
  return new Promise((resolve, reject) => {
    if (window.google?.accounts?.id) {
      resolve();
      return;
    }
    const existing = document.querySelector<HTMLScriptElement>(`script[src="${GOOGLE_GSI_SCRIPT}"]`);
    const script = existing ?? document.createElement("script");
    script.addEventListener("load", () => resolve(), { once: true });
    script.addEventListener("error", () => reject(new Error("gsi_load_failed")), { once: true });
    if (!existing) {
      script.src = GOOGLE_GSI_SCRIPT;
      script.async = true;
      script.defer = true;
      document.head.appendChild(script);
    }
  });
}
