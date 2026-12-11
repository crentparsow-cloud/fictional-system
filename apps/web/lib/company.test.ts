import { describe, expect, it } from "vitest";
import { DEFAULT_COMPANY } from "@akana/emails";
import { company, companyLine } from "@/lib/company";

/** One identity line for pages and emails (legal board, 11 December 2026). */
describe("company identity line", () => {
  it("names the company, where it is registered and the registered office", () => {
    expect(companyLine()).toBe("Akana Holdings, a company registered in England and Wales, registered office 128 City Road, London EC1V 2NX");
  });

  it("matches the email footer", () => {
    expect(companyLine()).toBe(DEFAULT_COMPANY);
  });

  it("states a reply time and no placeholder", () => {
    expect(company.replyTime).toBe("2 working days");
  });
});
