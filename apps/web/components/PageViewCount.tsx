"use client";

import { useEffect } from "react";
import { referrerBucket, utmTag, type PageViewPage } from "@/lib/page-views";

/**
 * PR-14: counts one view of this page, with a coarse source. The referrer is
 * turned into a bucket here and never sent. Nothing is counted when the
 * browser sends Global Privacy Control or Do Not Track; the server also
 * checks the /counting opt-out cookie. Renders nothing.
 */
export function PageViewCount({ page }: { page: PageViewPage }) {
  useEffect(() => {
    try {
      const nav = navigator as Navigator & { globalPrivacyControl?: boolean; doNotTrack?: string | null };
      if (nav.globalPrivacyControl === true || nav.doNotTrack === "1") return;
      const source = referrerBucket(document.referrer, window.location.hostname);
      const utm = utmTag(new URLSearchParams(window.location.search).get("utm_source"));
      void fetch("/api/count/page", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ page, source, utm }),
        keepalive: true,
        credentials: "same-origin",
      }).catch(() => undefined);
    } catch {
      // Counting is best effort and never breaks the page.
    }
  }, [page]);
  return null;
}
