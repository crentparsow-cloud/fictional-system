import { describe, expect, it } from "vitest";
import { MARKETS } from "@/lib/markets";
import { isRetailerHost, RETAILER_HOSTS } from "@/lib/retailer-hosts";

describe("retailer hosts (AS-04)", () => {
  it("lists every launch market's store", () => {
    for (const m of Object.values(MARKETS)) expect(RETAILER_HOSTS).toContain(m.store);
  });
  it("matches a host or its subdomains, nothing else", () => {
    expect(isRetailerHost("www.amazon.co.uk")).toBe(true);
    expect(isRetailerHost("uk.bookshop.org")).toBe(true);
    expect(isRetailerHost("amazon.co.uk.evil.example")).toBe(false);
    expect(isRetailerHost("notamazon.com")).toBe(false);
    expect(isRetailerHost("")).toBe(false);
  });
});
