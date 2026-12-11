import Image from "next/image";

/**
 * A real screenshot of the running app for the marketing pages (plan 1.8).
 * The files in public/screens are made by scripts/screens.mjs from the
 * app itself at phone and desktop width, under 150 KB each. The alt text says
 * what the screen shows, because the picture carries no words of its own.
 *
 * PR-17: drawn with next/image, so a phone gets a file sized for the box it
 * sits in (a phone shot is at most 15rem wide, a desktop shot at most the
 * text column) instead of the full 780 or 1280 pixel original.
 */

/** The width each kind is drawn at (app/globals.css .mk-shot). */
export const SHOT_SIZES = {
  phone: "15rem",
  desktop: "(max-width: 48rem) 100vw, 40rem",
} as const;
export const SHOTS = {
  "today-phone": { w: 780, h: 1500, kind: "phone" },
  "explore-phone": { w: 780, h: 1500, kind: "phone" },
  "workbook-phone": { w: 780, h: 1500, kind: "phone" },
  "unit-phone": { w: 780, h: 1500, kind: "phone" },
  "start-phone": { w: 780, h: 1500, kind: "phone" },
  "trust-desktop": { w: 1280, h: 800, kind: "desktop" },
  "explore-desktop": { w: 1280, h: 800, kind: "desktop" },
} as const;

export type ShotName = keyof typeof SHOTS;

export function MarketingShot({ name, alt, priority = false }: { name: ShotName; alt: string; priority?: boolean }) {
  const s = SHOTS[name];
  return (
    <figure className="mk-shot" data-kind={s.kind}>
      <Image src={`/screens/${name}.webp`} width={s.w} height={s.h} alt={alt} sizes={SHOT_SIZES[s.kind]} priority={priority} />
    </figure>
  );
}
