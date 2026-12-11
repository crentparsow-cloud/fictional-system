import type { Metadata } from "next";
import { EditorialSlot } from "@/components/explore/EditorialSlot";
import { HomeView } from "@/components/home/HomeView";
import { PageViewCount } from "@/components/PageViewCount";
import { buildHomeSections } from "@/components/home/sections";
import { listThemes } from "@/lib/author-theme-queries";
import { brand } from "@/lib/brand";
import { listLibrary, type LibraryCard } from "@/lib/catalogue";
import { loadEditorialSlot } from "@/lib/editorial-queries";
import { getT } from "@/lib/i18n";
import { publicRobots } from "@/lib/indexing";
import { HOME_DESCRIPTION, HOME_TITLE, homeJsonLd, jsonLdText, publicMeta } from "@/lib/seo";
import { hiddenThemeIds } from "@/lib/theme-visibility";

/**
 * The marketing home (F-002). The library row reads live marketplace
 * workbooks, refreshed every five minutes. If
 * the catalogue cannot be read, the page still renders with the empty
 * library state rather than failing the front door.
 */
// PR-02 (11 December 2026): built once and refreshed every five minutes (ISR),
// so Vercel serves it from its cache. "force-static" makes headers() and
// cookies() empty here: the page is drawn signed out, for the marketplace
// (white-label hosts are rewritten to /site by the proxy) and in en-GB.
// Each data read falls back if the database cannot be reached.
export const dynamic = "force-static";
export const revalidate = 300;

export function generateMetadata(): Metadata {
  return { ...publicMeta({ title: HOME_TITLE, description: HOME_DESCRIPTION, path: "/", absoluteTitle: true }), robots: publicRobots() };
}

async function homeCards(): Promise<LibraryCard[] | null> {
  try {
    return await listLibrary({});
  } catch (err) {
    console.error("home: library read failed", err instanceof Error ? err.message : err);
    return null;
  }
}

export default async function Home() {
  const [read, { t }] = await Promise.all([homeCards(), getT()]);
  const cards = read ?? [];
  const sections = buildHomeSections({
    brandName: brand.name,
    line: brand.line,
    wellnessNotice: brand.wellnessNotice,
    cards,
    libraryFailed: read === null,
  });
  // 7.10: the weekly editorial slot. A Theme slot needs the Theme list; a failed read just hides it.
  const themes = await listThemes().catch(() => []);
  const hidden = hiddenThemeIds(themes, cards);
  const slot = await loadEditorialSlot(
    cards,
    themes.filter((th) => !th.retired && !hidden.has(th.id)).map((th) => ({ id: th.id, name: th.name })),
  );
  const outlineOnly = t("library.outlineOnly");
  const open = t("library.open");
  return (
    <>
      <PageViewCount page="home" />
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLdText(homeJsonLd()) }} />
      <HomeView
        s={sections}
        outlineOnlyLabel={outlineOnly}
        openLabel={open}
        editorial={slot ? <EditorialSlot slot={slot} outlineOnlyLabel={outlineOnly} openLabel={open} /> : null}
      />
    </>
  );
}
