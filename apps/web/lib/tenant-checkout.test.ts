import { describe, expect, it } from "vitest";
import {
  cleanSiteName,
  parseTenantBuyForm,
  parseTenantJoinForm,
  tenantCheckoutOrigin,
  tenantMembershipUrls,
  tenantRefusalPath,
  tenantWorkbookDescription,
  tenantWorkbookUrls,
  TENANT_CHECKOUT_MESSAGES,
  TENANT_CHECKOUT_REFUSALS,
} from "./tenant-checkout";
import { tenantPriceLine } from "./tenant-standards";

function form(o: Record<string, string>) {
  const fd = new FormData();
  for (const [k, v] of Object.entries(o)) fd.set(k, v);
  return fd;
}

describe("tenant checkout addresses", () => {
  it("builds the origin from the resolved host: https, http only for a local host, nothing for a bad host", () => {
    expect(tenantCheckoutOrigin("books.example.com")).toBe("https://books.example.com");
    expect(tenantCheckoutOrigin("Books.Example.com")).toBe("https://books.example.com");
    expect(tenantCheckoutOrigin("demo.localhost:3000")).toBe("http://demo.localhost:3000");
    for (const bad of ["", "evil.com/path", "a b.com", "https://x.com", "x.com@evil.com", "x.com\\evil"]) expect(tenantCheckoutOrigin(bad)).toBeNull();
  });

  it("keeps success and cancel on the tenant host, with a checked slug", () => {
    expect(tenantWorkbookUrls("https://books.example.com", "wb-a")).toEqual({
      successUrl: "https://books.example.com/paid?session_id={CHECKOUT_SESSION_ID}&w=wb-a",
      cancelUrl: "https://books.example.com/buy/wb-a?cancelled=1",
    });
    expect(() => tenantWorkbookUrls("https://books.example.com", "../x")).toThrow();
    expect(tenantMembershipUrls("https://b.example", "x?y=1").successUrl).toBe("https://b.example/paid?session_id={CHECKOUT_SESSION_ID}&m=1");
  });
});

describe("what Stripe and the reader are told", () => {
  it("names the site, powered by Akana, and the code only", () => {
    expect(tenantWorkbookDescription("AK-0001", "Quillmoor Press")).toBe("AK-0001 on Quillmoor Press, powered by Akana");
  });

  it("cleans a site name: one line, no control characters, at most 80 characters", () => {
    expect(cleanSiteName("A\nB\u0007  C")).toBe("A B C");
    expect(cleanSiteName("x".repeat(200)).length).toBe(80);
  });

  it("has words for every refusal, and none with an em dash", () => {
    for (const r of TENANT_CHECKOUT_REFUSALS) {
      expect(TENANT_CHECKOUT_MESSAGES[r]).toBeTruthy();
      expect(TENANT_CHECKOUT_MESSAGES[r]).not.toMatch(/—/);
    }
  });

  it("says a price is not on sale here only where checkout is off", () => {
    const card = { isDemo: false, pricePointId: "p2" };
    expect(tenantPriceLine(card)).toMatch(/Not on sale on this site yet\.$/);
    expect(tenantPriceLine(card, { onSale: true })).not.toMatch(/Not on sale/);
    expect(tenantPriceLine({ isDemo: true, pricePointId: "p2" }, { onSale: true })).toBe("Demo title. Not for sale.");
  });
});

describe("the forms (red team: no tenant from the browser)", () => {
  it("reads the workbook and the two versions, and nothing that names a tenant, price or user", () => {
    const got = parseTenantBuyForm(form({ workbook: "wb-a", terms: "reader-2026-10", consent: "immediate-access-2026-10", tenant_id: "x", sale_tenant_id: "y", price: "1", user_id: "z" }));
    expect(got).toEqual({ slug: "wb-a", terms: "reader-2026-10", consent: "immediate-access-2026-10" });
    expect(parseTenantBuyForm(form({ workbook: "../x" }))).toBeNull();
    expect(parseTenantBuyForm(form({}))).toBeNull();
  });

  it("takes the single-person plans only", () => {
    expect(parseTenantJoinForm(form({ plan: "monthly", from: "wb-a", sale_tenant_id: "y" }))).toEqual({ plan: "monthly", from: "wb-a", terms: null, consent: null, payment: null });
    expect(parseTenantJoinForm(form({ plan: "two_monthly" }))).toBeNull();
    expect(parseTenantJoinForm(form({ plan: "yearly", from: "https://evil" }))?.from).toBeNull();
  });

  it("reads the payment box only when ticked, with the words shown", () => {
    const words = "I understand I will pay £7.99 every month until I cancel.";
    expect(parseTenantJoinForm(form({ plan: "monthly", payment_ack: "yes", payment_version: "pay-until-cancel-2027-01", payment_text: words }))?.payment).toEqual({
      version: "pay-until-cancel-2027-01",
      text: words,
    });
    expect(parseTenantJoinForm(form({ plan: "monthly", payment_version: "pay-until-cancel-2027-01", payment_text: words }))?.payment).toBeNull();
    expect(parseTenantJoinForm(form({ plan: "monthly", payment_ack: "yes", payment_version: "pay-until-cancel-2027-01", payment_text: "x".repeat(301) }))?.payment).toBeNull();
  });

  it("sends a refused reader to a path on this host", () => {
    expect(tenantRefusalPath("signed_out", "/buy/wb-a")).toBe("/sign-in?next=%2Fbuy%2Fwb-a");
    expect(tenantRefusalPath("gates", "/join?w=wb-a")).toBe("/welcome?next=%2Fjoin%3Fw%3Dwb-a");
    expect(tenantRefusalPath("demo", "/buy/wb-a")).toBe("/buy/wb-a?error=demo");
    expect(tenantRefusalPath("member", "/join?w=wb-a")).toBe("/join?w=wb-a&error=member");
  });
});
