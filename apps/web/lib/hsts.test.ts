import { describe, expect, it } from "vitest";
import { akanaHosts, HSTS_PLAIN, HSTS_PRELOAD, hstsHeaderRules } from "../hsts.mjs";

describe("HSTS by host (AS-05)", () => {
  it("sends plain HSTS everywhere and preload only on Akana's own hosts", () => {
    const rules = hstsHeaderRules({ AKANA_HOST: "akana.example" });
    expect(rules[0]).toEqual({ source: "/(.*)", headers: [{ key: "Strict-Transport-Security", value: HSTS_PLAIN }] });
    expect(HSTS_PLAIN).not.toMatch(/includeSubDomains|preload/);
    const own = rules[1]!;
    expect(own.headers[0]!.value).toBe(HSTS_PRELOAD);
    const re = new RegExp(own.has![0]!.value);
    expect(re.test("akana.example")).toBe(true);
    expect(re.test("www.akana.example")).toBe(true);
    expect(re.test("books.tenant.example")).toBe(false);
    expect(re.test("akana.example.tenant.example")).toBe(false);
    expect(re.test("xakana.example")).toBe(false);
  });
  it("takes the site URL host too, and never a preview or local host", () => {
    expect(akanaHosts({ NEXT_PUBLIC_SITE_URL: "https://www.akana.example" })).toEqual(["akana.example", "www.akana.example"]);
    expect(akanaHosts({ AKANA_HOST: "localhost:3000", NEXT_PUBLIC_SITE_URL: "https://x.vercel.app" })).toEqual([]);
    expect(hstsHeaderRules({})).toHaveLength(1);
  });
});
