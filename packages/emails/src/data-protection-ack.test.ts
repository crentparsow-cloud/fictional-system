import { describe, expect, it } from "vitest";
import { renderDataProtectionAck } from "./data-protection-ack";

/** PO-07: the acknowledgement of a data protection request. */
const props = { reference: "DP-0A1B2C3D4E", respondBy: "7 January 2027", received: "7 December 2026" };

describe("data protection acknowledgement", () => {
  it("gives the reference, the reply-by date and the ICO", () => {
    const r = renderDataProtectionAck(props, "1 Test Street, London");
    expect(r.subject).toBe("We have your data protection request (DP-0A1B2C3D4E)");
    expect(r.text).toContain("We will reply by 7 January 2027");
    expect(r.text).toContain("one calendar month");
    expect(r.text).toContain("Information Commissioner's Office");
  });

  it("carries no link", () => {
    const r = renderDataProtectionAck(props, "1 Test Street, London");
    expect(r.text).not.toMatch(/https?:\/\//i);
    expect(r.html).not.toMatch(/href=/i);
  });

  it("refuses anything but a log reference and written-out dates, so no sender text can get in", () => {
    expect(() => renderDataProtectionAck({ ...props, reference: "Buy now at spam.example" }, null)).toThrow();
    expect(() => renderDataProtectionAck({ ...props, respondBy: "<b>soon</b>" }, null)).toThrow();
  });
});
