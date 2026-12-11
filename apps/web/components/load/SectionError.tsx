"use client";

import Link from "next/link";
import { useEffect, useRef } from "react";

/**
 * PR-07: the error state inside a shell (reader, Studio, organisation,
 * admin). The shell and its navigation stay; the page says plainly that it
 * could not load, that nothing is lost, and offers to try again. Words match
 * app/error.tsx and docs/VOICE.md.
 */
export function SectionError({ reset, home, homeLabel }: { reset: () => void; home: string; homeLabel: string }) {
  const ref = useRef<HTMLHeadingElement>(null);
  useEffect(() => ref.current?.focus(), []);
  return (
    <section className="card section-error" role="alert">
      <h1 ref={ref} tabIndex={-1}>
        We&apos;re sorry. This page could not be loaded just now.
      </h1>
      <p>Nothing you saved is lost. Please try again in a moment.</p>
      <p className="d-actions">
        <button type="button" className="btn" onClick={() => reset()}>
          Try again
        </button>
        <Link className="btn secondary" href={home}>
          {homeLabel}
        </Link>
      </p>
    </section>
  );
}
