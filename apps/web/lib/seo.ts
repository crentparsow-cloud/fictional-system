import type { Metadata } from "next";
import { brand } from "@/lib/brand";
import { company } from "@/lib/company";
import { siteUrl } from "@/lib/site-url";

/**
 * PR-10, PR-11 and L11 (second Syracuse review): every public page has a
 * description, a canonical address and Open Graph tags (title, type, url and,
 * from app/opengraph-image.tsx, a default image). Robots are left to each
 * page and the root layout.
 */
export function publicMeta(o: { title: string; description: string; path: string; absoluteTitle?: boolean }): Metadata {
  return {
    title: o.absoluteTitle ? { absolute: o.title } : o.title,
    description: o.description,
    alternates: { canonical: o.path },
    openGraph: { title: o.absoluteTitle ? o.title : `${o.title} | ${brand.name}`, description: o.description, url: o.path, type: "website", siteName: brand.name, locale: "en_GB" },
  };
}

/** The home page's title: a real one, not just the brand name. */
export const HOME_TITLE = `${brand.name}: guided workbooks from good books`;
export const HOME_DESCRIPTION = "Read a week. Try it. Keep what works. Guided workbooks built from published books, with week 1 of every workbook free to read.";

/** PR-11: Organization and WebSite structured data for the home page. Facts from config only. */
export function homeJsonLd(): Record<string, unknown>[] {
  const url = siteUrl().toString().replace(/\/$/, "");
  const org: Record<string, unknown> = {
    "@context": "https://schema.org",
    "@type": "Organization",
    name: brand.name,
    url,
    logo: `${url}/icons/icon-192.png`,
  };
  if (company.legalName) org.legalName = company.legalName;
  return [
    org,
    {
      "@context": "https://schema.org",
      "@type": "WebSite",
      name: brand.name,
      url,
      inLanguage: "en-GB",
    },
  ];
}

/** JSON for a script tag: "<" escaped so the text can never close the tag. */
export function jsonLdText(data: unknown): string {
  return JSON.stringify(data).replace(/</g, "\\u003c");
}
