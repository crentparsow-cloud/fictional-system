"use client";

import { SectionError } from "@/components/load/SectionError";

/** PR-07: a failed load inside this section keeps its shell and says so. */
export default function SectionErrorPage({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return <SectionError reset={reset} home="/studio" homeLabel="Go to the Studio" />;
}
