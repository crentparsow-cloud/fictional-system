import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { PAGE_VIEW_PAGES, PAGE_VIEW_SOURCES, PAGE_VIEW_UTM_SOURCES, parsePageViewBody, referrerBucket, utmBucket, utmTag } from "./page-views";

const web = join(__dirname, "..");
const read = (p: string) => readFileSync(join(web, p), "utf8");

/** Second Syracuse review, PR-14: no acquisition counts. Coarse source only, nothing personal. */
describe("page views with a coarse source (PR-14)", () => {
  it("buckets a referrer and drops its host", () => {
    expect(referrerBucket("", "akana.example")).toBe("direct");
    expect(referrerBucket(null, "akana.example")).toBe("direct");
    expect(referrerBucket("https://akana.example/explore", "akana.example")).toBe("internal");
    expect(referrerBucket("https://www.google.co.uk/", "akana.example")).toBe("search");
    expect(referrerBucket("https://duckduckgo.com/", "akana.example")).toBe("search");
    expect(referrerBucket("https://t.co/abc", "akana.example")).toBe("social");
    expect(referrerBucket("https://www.facebook.com/", "akana.example")).toBe("social");
    expect(referrerBucket("https://mail.google.com/mail/u/0", "akana.example")).toBe("email");
    expect(referrerBucket("https://someones-blog.example/post", "akana.example")).toBe("other");
    expect(referrerBucket("not a url", "akana.example")).toBe("other");
  });

  it("keeps utm_source only as a short lower-case tag", () => {
    expect(utmTag("Newsletter")).toBe("newsletter");
    expect(utmTag("spring_2027-a")).toBe("spring_2027-a");
    expect(utmTag("someone@example.com")).toBe("");
    expect(utmTag("x".repeat(41))).toBe("");
    expect(utmTag(null)).toBe("");
  });

  it("keeps only listed utm tags, others as other (RX2-3)", () => {
    expect(utmBucket("newsletter")).toBe("newsletter");
    expect(utmBucket("spam123")).toBe("other");
    expect(utmBucket("")).toBe("");
    const sql = readFileSync(join(web, "..", "..", "supabase", "migrations", "0084_retest_fixes.sql"), "utf8");
    const list = sql.slice(sql.indexOf("function app.page_view_utm_sources()"), sql.indexOf("::text[]", sql.indexOf("function app.page_view_utm_sources()")));
    for (const t of PAGE_VIEW_UTM_SOURCES) expect(list).toContain(`'${t}'`);
    expect((list.match(/'[a-z]+'/g) ?? []).length).toBe(PAGE_VIEW_UTM_SOURCES.length);
  });

  it("accepts only page, source and utm", () => {
    expect(parsePageViewBody({ page: "pricing", source: "search", utm: "" })).toEqual({ page: "pricing", source: "search", utm: "" });
    expect(parsePageViewBody({ page: "pricing", source: "search", utm: "news" })).toEqual({ page: "pricing", source: "search", utm: "news" });
    expect(parsePageViewBody({ page: "pricing", source: "search", referrer: "https://google.com" })).toBeNull();
    expect(parsePageViewBody({ page: "pricing", source: "www.google.com" })).toBeNull();
    expect(parsePageViewBody({ page: "/w/a-title", source: "direct" })).toBeNull();
    expect(parsePageViewBody({ page: "pricing", source: "direct", utm: "A@B" })).toBeNull();
    expect(parsePageViewBody([])).toBeNull();
  });

  it("the lists match the database (0082)", () => {
    const sql = readFileSync(join(web, "..", "..", "supabase", "migrations", "0082_journeys.sql"), "utf8");
    expect(sql).toContain(`array[${PAGE_VIEW_PAGES.map((p) => `'${p}'`).join(", ")}]::text[]`);
    expect(sql).toContain(`array[${PAGE_VIEW_SOURCES.map((p) => `'${p}'`).join(", ")}]::text[]`);
  });

  it("the counted pages carry the counter", () => {
    const pages: Record<string, string> = {
      "app/page.tsx": "home",
      "app/pricing/page.tsx": "pricing",
      "app/organisations/page.tsx": "organisations",
      "app/publish/page.tsx": "publish",
      "app/for-groups/page.tsx": "for_groups",
      "app/book-clubs/page.tsx": "book_clubs",
      "app/gift/page.tsx": "gift",
      "app/(auth)/sign-in/page.tsx": "sign_in",
      "app/(auth)/welcome/page.tsx": "welcome",
      "app/(auth)/terms/page.tsx": "terms",
    };
    for (const [file, key] of Object.entries(pages)) expect(read(file), file).toContain(`<PageViewCount page="${key}" />`);
  });

  it("the route honours the opt-out and stores nothing about the visitor", () => {
    const route = read("app/api/count/page/route.ts");
    expect(route).toContain("countingOptedOut(request.headers, request.cookies)");
    expect(route).toContain('rpc("record_page_view", { p_page: body.page, p_source: body.source, p_utm: utmBucket(body.utm) || null })');
    // RX2-3: the service role makes the call, and the body is read with a cap.
    expect(route).toContain("createAdminClient()");
    expect(route).not.toContain("createUserClient");
    expect(route).toContain("readBoundedJson(request, PAGE_VIEW_BODY_MAX_BYTES)");
    expect(route).not.toContain("request.json()");
    const client = read("components/PageViewCount.tsx");
    expect(client).toContain("referrerBucket(document.referrer");
    expect(client).not.toMatch(/body: JSON\.stringify\(\{[^}]*referrer/);
  });
});
