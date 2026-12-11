import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const web = join(__dirname, "..");

function files(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(join(web, dir))) {
    const rel = join(dir, name);
    if (statSync(join(web, rel)).isDirectory()) files(rel, out);
    else if (/\.(tsx|json)$/.test(name) || (/\.ts$/.test(name) && !name.endsWith(".test.ts"))) out.push(rel);
  }
  return out;
}

/** Second Syracuse review, PR-15: interface copy against docs/VOICE.md. lib/trust.ts is the Trust page's text (another batch). */
describe("interface copy follows docs/VOICE.md (PR-15)", () => {
  const BANNED = [/Something went wrong/, /\bunlock(s|ed)?\b/i, /\bOops\b/, /\bjourney\b/i, /\bgame-changer\b/i, /We apologi[sz]e/, /\bsimply\b/i];
  it("no banned phrase in a string a person sees", () => {
    for (const f of [...files("app"), ...files("components"), ...files("messages")]) {
      const lines = readFileSync(join(web, f), "utf8").split("\n").filter((l) => !/^\s*(\*|\/\/|\/\*)/.test(l));
      for (const re of BANNED) {
        const hit = lines.find((l) => re.test(l));
        expect(hit, `${f}: ${hit}`).toBeUndefined();
      }
    }
  });
});
