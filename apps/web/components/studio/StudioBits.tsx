import Link from "next/link";
import { studioNotice, withOrg } from "@/lib/studio";
import type { StudioContext } from "@/lib/studio-server";

/** One line of feedback after an action. Fixed codes only, never free text. */
export function StudioNotice({ code }: { code: string | string[] | undefined }) {
  const m = studioNotice(code);
  if (!m) return null;
  return (
    <p className={`admin-notice admin-notice-${m.tone}`} role={m.tone === "error" ? "alert" : "status"}>
      {m.text}
    </p>
  );
}

/** The banner shown wherever the licence comes up while its version is not open for signing. */
export function LicenceDraftBanner() {
  return (
    <p className="studio-draft" role="note">
      <strong>Not open for signing yet.</strong> No real author or publisher can sign this licence until Akana has approved its version. You can
      read it now and get everything else ready.
    </p>
  );
}

/** Switch between organisations when the person belongs to more than one. */
export function OrgSwitcher({ ctx, path }: { ctx: StudioContext; path: string }) {
  if (!ctx.multi) return <p className="muted studio-org">{ctx.org.displayName}</p>;
  return (
    <nav className="studio-org" aria-label="Your organisations">
      <span className="muted">Working in:</span>
      <ul>
        {ctx.orgs.map((o) => (
          <li key={o.id}>
            <Link href={withOrg(path, o.id, true)} aria-current={o.id === ctx.org.id ? "page" : undefined} className={o.id === ctx.org.id ? "is-active" : undefined}>
              {o.displayName}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
