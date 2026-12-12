import { describe, expect, it } from "vitest";
import { createDevTransport } from "@akana/emails";
import { licenceEndKey, londonDate, sendLicenceEndNotices, type LicenceEndNotice } from "./licence-end-mail";

/** 0091: the licence end email to the licensee organisation's owners. */
const row: LicenceEndNotice = {
  licence_id: "e9100000-0000-0000-0000-0000000000e1",
  licence_ref: "LIC-91AAA",
  book_title: "Book <91A>",
  ended_at: "2026-07-01T23:30:00Z",
  end_party: "akana",
  workbooks_off: "2",
  user_id: "e9100000-0000-0000-0000-000000000006",
  email: "owner91@test.example",
  display_name: "Olu Owner",
};

describe("licence end email", () => {
  it("dates in London time", () => {
    expect(londonDate("2026-07-01T23:30:00Z")).toBe("2 July 2026");
    expect(londonDate("nonsense")).toBeNull();
  });

  it("sends once per owner and licence, and skips bad rows", async () => {
    const dev = createDevTransport();
    const claimed = new Set<string>();
    const store = {
      notices: async () => [row, { ...row, user_id: "not-a-user" }],
      claim: (k: string) => (claimed.has(k) ? false : (claimed.add(k), true)),
      release: (k: string) => void claimed.delete(k),
    };
    const deps = { env: { EMAIL_MODE: "live", EMAIL_FROM: "Akana <hello@akana.example>", EMAIL_REPLY_TO: "help@akana.example" }, log: () => {}, transport: dev.transport, origin: "https://akana.example" };
    expect(await sendLicenceEndNotices(store, deps)).toEqual({ sent: 1, skipped: 1, failed: 0 });
    expect(await sendLicenceEndNotices(store, deps)).toEqual({ sent: 0, skipped: 2, failed: 0 });
    expect([...claimed]).toEqual([licenceEndKey(row.licence_id, row.user_id)]);
    const text = dev.sends[0]!.text;
    expect(text).toContain("Hi Olu,");
    expect(text).toContain("Akana ended your licence LIC-91AAA");
    expect(text).toContain("Book 91A");
    expect(text).toContain("2 July 2026");
    expect(text).not.toContain("<91A>");
    expect(text).toContain("its 2 workbooks off sale");
  });

  it("a failed read is a failure, not a throw", async () => {
    const out = await sendLicenceEndNotices(
      { notices: async () => { throw new Error("x"); }, claim: () => true, release: () => {} },
      { env: {}, log: () => {}, origin: "https://akana.example" },
    );
    expect(out.failed).toBe(1);
  });
});
