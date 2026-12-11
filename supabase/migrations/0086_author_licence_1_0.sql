-- 0086 Author licence version 1.0.0 (legal board, 11 December 2026).
--
-- Data only. No table, function, grant or policy changes.
--
-- docs/legal/author-licence.md was rewritten as version 1.0.0 and is no
-- longer placeholder text. This registers it as a draft with the file's
-- sha256, so demo organisations can test-sign it. Real books can be signed
-- only after a platform owner approves it through
-- public.licence_text_approve('1.0.0', '<reason>'), which is logged.
--
-- Keep in step with LICENCE_VERSION in apps/web/lib/studio.ts.

insert into public.licence_texts (version, title, status, is_placeholder, content_sha256, source_file)
values ('1.0.0', 'Interactive workbook licence', 'draft', false,
        'dde180a2e38aff6de0ddd22207d24256d611aa20a9176a165b46f4882d0c9c99', 'docs/legal/author-licence.md')
on conflict (version) do nothing;
