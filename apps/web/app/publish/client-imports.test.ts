import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/**
 * PR-09: the /publish and /newsletter forms run in the browser. They must not
 * pull in the schema package, zod, the email package or the house style
 * checks, which cost about 427 KB for one list of genres. The genre list is
 * a prop from the server page.
 */
const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), "utf8");
const valueImports = (src: string) => [...src.matchAll(/^import\s+(?!type\b)[^;]*?from\s+"([^"]+)"/gms)].map((m) => m[1]);
const HEAVY = ["@akana/schema", "@akana/emails", "@akana/validate", "zod", "@/lib/newsletter", "@/lib/newsletter-signup", "@/lib/leads", "@/lib/house-style"];

describe("client form imports", () => {
  for (const file of ["./enquiry-form.tsx", "./options.ts", "../newsletter/signup-form.tsx", "../../lib/newsletter-signup-state.ts"]) {
    it(`${file} imports nothing heavy`, () => {
      const imports = valueImports(read(file));
      expect(imports.filter((i) => HEAVY.includes(i!))).toEqual([]);
    });
  }

  it("the publish page passes the genre list to the form", () => {
    expect(read("./page.tsx")).toMatch(/<EnquiryForm[^>]*genres=\{GENRES\.map/);
  });
});
