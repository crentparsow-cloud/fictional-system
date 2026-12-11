import { describe, expect, it } from "vitest";
import { DEFAULT_COMPANY, footerText } from "./layout";
import { renderDataProtectionAck } from "./data-protection-ack";

/** The company line in every email footer (review finding M12; legal board, 11 December 2026). */
describe("email footer company line", () => {
  it("uses the same company facts as the web pages while POSTAL_ADDRESS is blank or a placeholder", () => {
    for (const postal of [undefined, null, "", "  ", "PLACEHOLDER", "[company address]"]) {
      expect(footerText("service", {}, postal).company).toBe(DEFAULT_COMPANY);
    }
    expect(DEFAULT_COMPANY).toBe("Akana Holdings, a company registered in England and Wales, registered office 128 City Road, London EC1V 2NX");
  });

  it("uses POSTAL_ADDRESS when it is set", () => {
    expect(footerText("service", {}, " 1 Test Street, London ").company).toBe("1 Test Street, London");
  });

  it("never prints a square-bracket placeholder", () => {
    const r = renderDataProtectionAck({ reference: "DP-0A1B2C3D4E", respondBy: "7 January 2027", received: "7 December 2026" }, undefined);
    expect(r.text).toContain(DEFAULT_COMPANY);
    expect(r.text).not.toMatch(/\[[A-Za-z ]+\]/);
    expect(r.html).not.toMatch(/\[(?:Company|company) /);
  });
});

describe("gift of membership footer", () => {
  it("does not tell someone without an account that the email is about their account", async () => {
    const { renderReader } = await import("./reader");
    const r = renderReader(
      "gift_received",
      { name: "", appUrl: "https://example.test", settingsUrl: "https://example.test/you", senderName: "Sam", months: "3 months", claimUrl: "https://example.test/gift/abc", claimBy: "21 October 2027" } as never,
      {},
      undefined,
    );
    expect(r.text).not.toContain("about your account");
    expect(r.text).toContain("chose to give you a membership");
    expect(r.text).toContain(DEFAULT_COMPANY);
  });
});
