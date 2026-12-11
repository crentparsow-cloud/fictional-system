import { offboardTenant } from "../offboarding-actions";
import { offboardingChoices } from "@/lib/admin/tenant-offboarding";

/**
 * Suspend, export and remove a white-label site (AC-08, migration 0080).
 * Platform owners only. docs/TENANT_OFFBOARDING.md is the runbook.
 */
export function OffboardingSection({ tenantId, slug, status, canEdit }: { tenantId: string; slug: string; status: string; canEdit: boolean }) {
  const choices = offboardingChoices(status);
  return (
    <section id="offboarding" aria-labelledby="offboarding-h">
      <h2 id="offboarding-h">Suspend or remove this site</h2>
      <p>
        Suspending takes the site offline and signs out every reader there. Removing needs a suspended site and a fresh export for its owner. It deletes the
        domains, listings and reader memberships. Readers keep their Akana accounts and their work, and can download it from the Akana site.
      </p>
      <p>
        <span className="badge">{status}</span>{" "}
        {status === "suspended" ? <a href={`/admin/white-label/${tenantId}/export`}>Download the export for the owner (catalogue and reader list)</a> : null}
      </p>
      {choices.map((step) => (
        <form key={step} action={offboardTenant} className="admin-form">
          <input type="hidden" name="tenant_id" value={tenantId} />
          <input type="hidden" name="step" value={step} />
          {step === "remove" ? (
            <>
              <label htmlFor="off-slug">Type the slug, {slug}, to confirm</label>
              <input id="off-slug" name="slug" type="text" required disabled={!canEdit} autoComplete="off" />
            </>
          ) : null}
          <label htmlFor={`off-reason-${step}`}>Why (kept in the audit log, 10 to 500 characters)</label>
          <input id={`off-reason-${step}`} name="reason" type="text" minLength={10} maxLength={500} required disabled={!canEdit} />
          <button type="submit" className={step === "remove" ? "btn danger" : step === "suspend" ? "btn secondary" : "btn"} disabled={!canEdit}>
            {step === "suspend" ? "Suspend the site" : step === "reinstate" ? "Put the site back live" : "Remove the site"}
          </button>
        </form>
      ))}
      {!canEdit ? <p className="muted small">Only a platform owner can do this.</p> : null}
    </section>
  );
}
