import { currentHealthConsentText } from "@/lib/consent-text";

/**
 * The health data consent words and checkbox label (PR-05). One component,
 * one text, on the Akana site and on every tenant site, so the version the
 * reader agrees to always means the same words (lib/consent-text.ts).
 * youHref is where "You" links: the You page on the Akana site.
 */
export function HealthConsentText({ youHref }: { youHref: string }) {
  const t = currentHealthConsentText();
  return (
    <>
      {t.paragraphs.map((p) => {
        const [before, after] = p.split("{YOU}");
        return (
          <p key={p}>
            {before}
            {after !== undefined ? (
              <>
                <a href={youHref}>You</a>
                {after}
              </>
            ) : null}
          </p>
        );
      })}
    </>
  );
}

export function healthConsentCheckboxLabel(): string {
  return currentHealthConsentText().checkbox;
}
