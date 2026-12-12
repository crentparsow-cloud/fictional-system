import { afterEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_COMPANY, companyFooterLine, validCompanyNumber } from "./layout";
import { createDevTransport, createMailer } from "./mailer";

/**
 * Build round 3, L2: every email footer carries the company number once it
 * is set (Trading Disclosures Regulations 2015, reg 25). It comes from the
 * mailer's COMPANY_NUMBER, or NEXT_PUBLIC_COMPANY_NUMBER as the web footer
 * uses. Blank or a placeholder leaves it out.
 */
const reader = { name: "Sam", appUrl: "https://example.test/home", settingsUrl: "https://example.test/you", supportEmail: "support@example.test", themeName: "x" };

function send(env: Record<string, string | undefined>) {
  const dev = createDevTransport();
  const mailer = createMailer({
    env: { EMAIL_MODE: "live", EMAIL_FROM: "Akana <hello@example.test>", ...env },
    isSuppressed: () => false,
    log: () => undefined,
    transport: dev.transport,
  });
  return { mailer, sends: dev.sends };
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("company number in the email footer", () => {
  it("accepts only a Companies House number", () => {
    expect(validCompanyNumber("12345678")).toBe("12345678");
    expect(validCompanyNumber(" sc123456 ")).toBe("SC123456");
    for (const bad of [undefined, null, "", "  ", "[company number]", "1234", "123456789", "ABC12345"]) {
      expect(validCompanyNumber(bad), String(bad)).toBeNull();
    }
  });

  it("adds the number to the company line, and leaves the line alone without one", () => {
    expect(companyFooterLine(undefined, undefined)).toBe(DEFAULT_COMPANY);
    expect(companyFooterLine("PLACEHOLDER", "[company number]")).toBe(DEFAULT_COMPANY);
    expect(companyFooterLine(undefined, "12345678")).toBe(`${DEFAULT_COMPANY}. Company number 12345678`);
    expect(companyFooterLine("1 Test Street, London.", "12345678")).toBe("1 Test Street, London. Company number 12345678");
  });

  it("prints it in the text and HTML of a sent email from COMPANY_NUMBER", async () => {
    const { mailer, sends } = send({ COMPANY_NUMBER: "12345678" });
    const r = await mailer.sendReader("password_changed", { ...reader, when: "now", device: "Mac" }, { to: "sam@example.test" });
    expect(r.status).toBe("sent");
    expect(sends[0]?.text).toContain("Company number 12345678");
    expect(sends[0]?.html).toContain("Company number 12345678");
  });

  it("falls back to NEXT_PUBLIC_COMPANY_NUMBER, and prints nothing while it is blank", async () => {
    vi.stubEnv("NEXT_PUBLIC_COMPANY_NUMBER", "SC654321");
    const a = send({});
    await a.mailer.sendReader("password_changed", { ...reader, when: "now", device: "Mac" }, { to: "sam@example.test" });
    expect(a.sends[0]?.text).toContain("Company number SC654321");

    vi.stubEnv("NEXT_PUBLIC_COMPANY_NUMBER", "");
    const b = send({});
    await b.mailer.sendReader("password_changed", { ...reader, when: "now", device: "Mac" }, { to: "sam@example.test" });
    expect(b.sends[0]?.text).not.toContain("Company number");
    expect(b.sends[0]?.text).toContain(DEFAULT_COMPANY);
  });

  it("does not let a company number stand in for the postal address marketing mail needs", async () => {
    const { mailer } = send({ COMPANY_NUMBER: "12345678", POSTAL_ADDRESS: "PLACEHOLDER" });
    const r = await mailer.sendReader("crosssell_general", reader, { to: "sam@example.test", links: { unsubscribe: "https://example.test/u", oneClick: "https://example.test/o" } });
    expect(r.status).toBe("refused");
    expect(r.reason).toBe("postal_placeholder");
  });
});
