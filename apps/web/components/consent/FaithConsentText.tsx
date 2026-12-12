import { currentFaithConsentText } from "@/lib/consent-text";

/**
 * The faith consent words and checkbox label (build round 3, L2). One
 * component and one pinned text (lib/consent-text.ts), so the version a
 * reader agrees to always means the same words.
 */
export function FaithConsentText({ brandName }: { brandName: string }) {
  return (
    <>
      {currentFaithConsentText().paragraphs.map((p) => (
        <p key={p}>{p.split("{BRAND}").join(brandName)}</p>
      ))}
    </>
  );
}

export function faithConsentCheckboxLabel(): string {
  return currentFaithConsentText().checkbox;
}
