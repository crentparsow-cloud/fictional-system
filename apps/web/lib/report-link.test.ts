import { describe, expect, it } from "vitest";
import { parseReportRef, reportHref, reportMessage, reportWhat } from "./report-link";

const id = "e9100000-0000-0000-0000-0000000000f1";

describe("report links (0091)", () => {
  it("accepts only the three references with a row id", () => {
    expect(parseReportRef(`gift:${id}`)).toBe(`gift:${id}`);
    expect(parseReportRef(`REPLY:${id.toUpperCase()}`)).toBe(`reply:${id}`);
    expect(parseReportRef(`certificate:${id}`)).toBe(`certificate:${id}`);
    expect(parseReportRef(`workbook:${id}`)).toBeNull();
    expect(parseReportRef("<script>")).toBeNull();
    expect(parseReportRef(undefined)).toBeNull();
    expect(parseReportRef([`gift:${id}`, "x"])).toBe(`gift:${id}`);
  });

  it("builds the link and the starting message", () => {
    expect(reportHref(`gift:${id}`)).toBe(`/report?ref=gift%3A${id}`);
    expect(reportWhat(`reply:${id}`)).toBe("a reply from a check-in partner");
    expect(reportMessage(`gift:${id}`)).toBe(`Reference: gift:${id}\nI am reporting the message with a gift. What is wrong with it:\n`);
    expect(reportMessage(null)).not.toContain("Reference");
  });
});
