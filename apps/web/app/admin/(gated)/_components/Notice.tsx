/**
 * One line of feedback after an admin action. The URL carries a fixed code,
 * never free text, so nothing a visitor types is echoed back.
 */
const MESSAGES: Record<string, { tone: "ok" | "error"; text: string }> = {
  status: { tone: "ok", text: "Status updated." },
  paused: { tone: "ok", text: "Workbook paused. It is off sale and out of the library." },
  resumed: { tone: "ok", text: "Workbook resumed. It is live again." },
  invalid: { tone: "error", text: "That request was not valid. Nothing changed." },
  reason: { tone: "error", text: "Give a reason, in 500 characters or fewer." },
  created: { tone: "ok", text: "Organisation created." },
  org_invalid: { tone: "error", text: "Check the form. Every field is needed, and the country is a two-letter code like GB." },
  org_slug: { tone: "error", text: "An organisation with that name already exists. Use a different display name." },
  collection_saved: { tone: "ok", text: "Collection saved." },
  collection_deleted: { tone: "ok", text: "Collection deleted." },
  collection_invalid: { tone: "error", text: "Check the collection. It needs a slug of lowercase letters, numbers and hyphens, a name, and title codes (AK-XXXXX) that exist, each once." },
  shelf_saved: { tone: "ok", text: "Shelf page saved." },
  shelf_invalid: { tone: "error", text: "Check the shelf page. The line is up to 280 characters and the featured title must be a real AK code." },
  denied: { tone: "error", text: "Your role cannot do that. Nothing changed." },
  // Reader sign-in on a tenant host (F-133, 0073)
  tenant_sign_in_on: { tone: "ok", text: "Reader sign-in is on for this site. It can take a minute to show." },
  tenant_sign_in_off: { tone: "ok", text: "Reader sign-in is off for this site, and readers signed in there have been signed out." },
  // Tenant offboarding (AC-08, 0080, docs/TENANT_OFFBOARDING.md)
  tenant_suspended: { tone: "ok", text: "The site is suspended. Readers signed in there have been signed out." },
  tenant_reinstated: { tone: "ok", text: "The site is live again. Readers sign in again." },
  tenant_removed: { tone: "ok", text: "The site is removed. Its domains, listings and reader memberships are gone. Readers keep their Akana accounts." },
  tenant_remove_order: { tone: "error", text: "Suspend the site and download its export first. Nothing changed." },
  tenant_remove_slug: { tone: "error", text: "Type the site's slug exactly to confirm. Nothing changed." },
  tenant_sign_in_checks: { tone: "error", text: "Tick the box first: the access token hook must be enabled in Supabase. Nothing changed." },
  stale: { tone: "error", text: "The status changed before your action landed. Check the row and try again." },
  failed: { tone: "error", text: "The change did not save. Try again." },
  // Review queue and release gate (0016)
  assigned: { tone: "ok", text: "Review assigned. The reviewer has been emailed." },
  assigned_no_mail: { tone: "ok", text: "Review assigned. The email to the reviewer did not send." },
  noted: { tone: "ok", text: "Note added." },
  sent_back: { tone: "ok", text: "Sent back with your reason." },
  signed: { tone: "ok", text: "Sign-off recorded against this version's content." },
  licence: { tone: "ok", text: "Licence record saved." },
  override_requested: { tone: "ok", text: "Override asked for. A second member of staff must approve it." },
  override_approved: { tone: "ok", text: "Override approved." },
  released: { tone: "ok", text: "Released. The workbook is live." },
  approved: { tone: "ok", text: "Approved. It is not live yet." },
  gate_refused: { tone: "error", text: "Release refused. A requirement is not met and no approved override covers it." },
  gate_changed: { tone: "error", text: "The content changed since that check or sign-off. Look again before going on." },
  override_same_person: { tone: "error", text: "A different member of staff must approve an override." },
  review_invalid: { tone: "error", text: "Check the form. A name, reason or tradition is missing or does not fit." },
  licence_inactive: { tone: "error", text: "The book has no active licence yet, so the workbook cannot go live." },
  tradition_match: { tone: "error", text: "A title labelled for one tradition needs a reviewer from that tradition." },
  // Author release (0020)
  version_saved: { tone: "ok", text: "Saved as a new version. Sign-offs on the old content do not carry over." },
  author_mailed: { tone: "ok", text: "Done. The author has been emailed." },
  author_not_mailed: { tone: "ok", text: "Done. The email to the author did not send, or there is nobody to send it to." },
  price_approved: { tone: "ok", text: "Price approved. The workbook now carries it." },
  price_declined: { tone: "ok", text: "Price choice declined with your reason." },
  // Ops and support (0016)
  acknowledged: { tone: "ok", text: "Alert acknowledged. The next failure opens a new one." },
  // White-label sites and the demo (0023)
  brand_saved: { tone: "ok", text: "Brand saved. The site shows it within a minute." },
  brand_invalid: { tone: "error", text: "The brand was not saved. Check the contrast table and the fields: every colour pair needs 4.5 to 1." },
  listing_saved: { tone: "ok", text: "Listing saved." },
  listing_added: { tone: "ok", text: "Workbook added to the site. It shows once it is live." },
  listing_removed: { tone: "ok", text: "Workbook removed from the site." },
  listing_refused: { tone: "error", text: "That workbook cannot go on this site. A tenant lists its own workbooks, and a demo site lists demo workbooks only." },
  listing_price: { tone: "error", text: "Pick a workbook point from the ladder." },
  listing_exists: { tone: "error", text: "That workbook is already on the site." },
  listing_unknown: { tone: "error", text: "No workbook has that AK code." },
  demo_reset: { tone: "ok", text: "Demo reset. The publisher, its site and its logins are back to the start." },
  demo_login_added: { tone: "ok", text: "Demo login registered. Reset the demo to give it its place." },
  demo_login_removed: { tone: "ok", text: "Demo login removed." },
  demo_login_refused: { tone: "error", text: "That account cannot be a demo login. It must already exist, must not be staff and must not belong to a real organisation." },
  // Custom domains (0033)
  domain_added: { tone: "ok", text: "Host added. Give the tenant the two DNS records below, then add the host in Vercel." },
  domain_verified: { tone: "ok", text: "TXT record found. The host is verified and is served within a minute." },
  domain_not_yet: { tone: "error", text: "The TXT record is not there yet, or its value does not match. DNS changes can take a while. Try again later." },
  domain_check_failed: { tone: "error", text: "The TXT record check failed. The host is still served, but stops after 3 failed checks in a row." },
  domain_dns_error: { tone: "error", text: "The DNS lookup did not get an answer. Nothing was counted. Try again in a few minutes." },
  domain_removed: { tone: "ok", text: "Host removed. Remove it from the Vercel project as well." },
  domain_invalid: { tone: "error", text: "That is not a host name. Enter it like books.example.com, with no https:// and no path." },
  domain_reserved: { tone: "error", text: "That host cannot be a tenant domain. Akana's own hosts, Vercel hosts and IP addresses are not allowed." },
  domain_tenant: { tone: "error", text: "Custom domains are for white-label tenants only, not the marketplace or the demo." },
  domain_limit: { tone: "error", text: "A tenant can have up to 5 hosts. Remove one first." },
  domain_taken: { tone: "error", text: "That host is already registered to a tenant." },
  domain_unknown: { tone: "error", text: "That host is not registered to this tenant." },
};

export function Notice({ code }: { code: string | string[] | undefined }) {
  const key = Array.isArray(code) ? code[0] : code;
  const m = key ? MESSAGES[key] : undefined;
  if (!m) return null;
  return (
    <p className={`admin-notice admin-notice-${m.tone}`} role={m.tone === "error" ? "alert" : "status"}>
      {m.text}
    </p>
  );
}
