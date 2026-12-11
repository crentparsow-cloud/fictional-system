import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
import { ackClaimKey, acknowledgeDataProtection, longDate, type AckDeps } from "@/lib/data-protection-ack";
import { processSupport } from "@/lib/support";
import { SUPPORT_TOPICS, SUPPORT_TOPIC_LABELS } from "@/lib/admin/support";

/** PO-07 (second review): a data protection route on the contact form, acknowledged and logged. */

const row = { reference: "DP-0A1B2C3D4E", received_at: "2026-12-07T10:00:00Z", respond_by: "2027-01-07T10:00:00Z" };

function deps(claimed: Set<string>) {
  const sent: { to: string; props: unknown }[] = [];
  const marked: string[] = [];
  const d: AckDeps = {
    lookup: async () => row,
    claim: async (k) => {
      if (claimed.has(k)) return false;
      claimed.add(k);
      return true;
    },
    send: async (to, props) => {
      sent.push({ to, props });
      return true;
    },
    markAcknowledged: async (id) => {
      marked.push(id);
    },
    now: () => new Date("2026-12-07T10:00:00Z"),
  };
  return { d, sent, marked };
}

describe("the contact form offers a data protection topic", () => {
  it("is listed with plain words", () => {
    expect(SUPPORT_TOPICS).toContain("data_protection");
    expect(SUPPORT_TOPIC_LABELS.data_protection).toMatch(/personal data/);
  });

  it("acknowledges a data protection message with its reference and reply-by date", async () => {
    const fd = new FormData();
    fd.set("topic", "data_protection");
    fd.set("name", "Dee");
    fd.set("email", "dee@example.test");
    fd.set("message", "Please send me a copy of my data.");
    fd.set("consent", "yes");
    const seen: unknown[] = [];
    const r = await processSupport({ status: "idle", attempt: 0 }, fd, {
      ip: "1.2.3.4",
      salt: "s".repeat(32),
      submit: async () => ({ id: "m1", error: null }),
      acknowledge: async (a) => {
        seen.push(a);
        return { reference: "DP-0A1B2C3D4E", respondBy: "7 January 2027" };
      },
    });
    expect(r).toMatchObject({ status: "success", dataProtection: { reference: "DP-0A1B2C3D4E", respondBy: "7 January 2027" } });
    expect(seen).toEqual([{ messageId: "m1", email: "dee@example.test", name: "Dee" }]);
  });
});

describe("acknowledgeDataProtection", () => {
  it("emails once a month per address and records it", async () => {
    const claimed = new Set<string>();
    const a = deps(claimed);
    expect(await acknowledgeDataProtection({ messageId: "m1", email: "Dee@Example.test" }, a.d)).toEqual({ reference: row.reference, respondBy: "7 January 2027" });
    expect(a.sent).toEqual([{ to: "Dee@Example.test", props: { reference: row.reference, respondBy: "7 January 2027", received: "7 December 2026" } }]);
    expect(a.marked).toEqual(["m1"]);
    const b = deps(claimed);
    await acknowledgeDataProtection({ messageId: "m2", email: "dee@example.test" }, b.d);
    expect(b.sent).toHaveLength(0);
  });

  it("keeps the address out of the claim key", () => {
    expect(ackClaimKey("dee@example.test", new Date("2026-12-07T00:00:00Z"))).toMatch(/^dp-ack:[0-9a-f]{64}:2026-12$/);
  });

  it("writes dates the way the email expects", () => {
    expect(longDate("2027-01-07T10:00:00Z")).toBe("7 January 2027");
  });
});
