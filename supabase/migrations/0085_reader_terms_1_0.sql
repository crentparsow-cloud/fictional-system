-- 0085 Reader terms version 1.0 (legal board, 11 December 2026).
--
-- Data only. No table, function, grant or policy changes, so acceptance is
-- enforced exactly as before (0018, 0073).
--
-- The reader terms and the refund policy (docs/legal/reader-terms.md and
-- docs/legal/refund-policy.md) were rewritten as version 1.0, dated 11
-- December 2026, and are no longer marked as drafts. This adds that version
-- to the register. It takes effect at once, so every reader who accepted
-- reader-2026-10 is asked to accept reader-1.0 before they next open the
-- reader tabs or pay, as F-122 does for any new version.
--
-- Keep in step with READER_TERMS_VERSION in apps/web/lib/terms.ts.
-- The checkout consent wordings (0019) are unchanged and keep their versions.

insert into public.terms_versions (doc, version, summary, is_draft, published_at, effective_at) values
  ('reader_terms', 'reader-1.0',
   'Reader terms and refund policy version 1.0: membership, trials, reminders, the 14-day periods, gifts, bundles, referrals, publisher sites, messages and reporting, complaints.',
   false, '2026-12-11 00:00:00+00', '2026-12-11 00:00:00+00')
on conflict (doc, version) do nothing;
