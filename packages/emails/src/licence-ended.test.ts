import { describe, expect, it } from "vitest";
import { renderAuthor } from "./author";

/** 0091: the email to the licensee organisation's owners when an author licence ends. */
const base = { studioUrl: "https://akana.example/studio", supportEmail: "help@akana.example", bookTitle: "The Quiet Year", licenceRef: "LIC-91AAA", endedOn: "12 December 2026" };

describe("licence_ended", () => {
  it("names the book and reference, says what came off sale and what buyers keep", () => {
    const r = renderAuthor("licence_ended", { ...base, endedBy: "term", workbooksOff: 2 }, {}, "1 Test Street, London");
    expect(r.subject).toBe("Your licence for a book has ended");
    expect(r.text).toContain("LIC-91AAA for The Quiet Year reached the end of its term on 12 December 2026");
    expect(r.text).toContain("its 2 workbooks off sale to new readers and out of the membership");
    expect(r.text).toContain("Readers who bought a workbook keep it");
    expect(r.text).toContain("sign the licence again");
  });

  it("says who ended it, and handles nothing on sale", () => {
    expect(renderAuthor("licence_ended", { ...base, endedBy: "akana", workbooksOff: 1 }).text).toContain("Akana ended your licence");
    expect(renderAuthor("licence_ended", { ...base, endedBy: "author", workbooksOff: 1 }).text).toContain("its workbook off sale");
    expect(renderAuthor("licence_ended", { ...base, endedBy: "author", workbooksOff: 0 }).text).toContain("nothing else changed");
  });
});
