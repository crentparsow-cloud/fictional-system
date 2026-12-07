import { describe, expect, it } from "vitest";
import { pickBookLink } from "./book-link";

describe("pickBookLink (F-017)", () => {
  const links = { GB: "https://www.amazon.co.uk/dp/X", US: "https://www.amazon.com/dp/X", AU: "http://insecure.example/dp/X" };

  it("uses the reader's market first, then GB, then US", () => {
    expect(pickBookLink(links, "US")).toBe("https://www.amazon.com/dp/X");
    expect(pickBookLink(links, "IE")).toBe("https://www.amazon.co.uk/dp/X");
    expect(pickBookLink({ US: links.US }, "CA")).toBe("https://www.amazon.com/dp/X");
    expect(pickBookLink({ NZ: "https://www.mightyape.co.nz/x" }, null)).toBe("https://www.mightyape.co.nz/x");
  });

  it("never follows a link that is not https, and gives null when nothing is usable", () => {
    expect(pickBookLink({ AU: links.AU }, "AU")).toBeNull();
    expect(pickBookLink({ GB: "javascript:alert(1)" }, "GB")).toBeNull();
    expect(pickBookLink(null, "GB")).toBeNull();
    expect(pickBookLink(["https://x.example"], "GB")).toBeNull();
  });

  it("follows only listed bookshops (AS-04)", () => {
    expect(pickBookLink({ GB: "https://shop.example/x" }, "GB")).toBeNull();
    expect(pickBookLink({ GB: "https://amazon.co.uk.evil.example/x" }, "GB")).toBeNull();
    expect(pickBookLink({ GB: "https://evilamazon.co.uk/x" }, "GB")).toBeNull();
    expect(pickBookLink({ GB: "https://user@www.amazon.co.uk/x" }, "GB")).toBeNull();
    // An unlisted link for the reader's market falls through to a listed one.
    expect(pickBookLink({ CA: "https://shop.example/x", US: "https://www.amazon.com/dp/X" }, "CA")).toBe("https://www.amazon.com/dp/X");
  });
});
