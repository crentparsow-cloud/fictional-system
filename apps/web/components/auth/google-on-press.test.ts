import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Build round 3, L2: Google's script loads only after the visitor presses
 * "Continue with Google", never when the page opens (PECR reg 6). The
 * component is read as source: the only call that adds the script is inside
 * the press handler, and the mount effect does not load anything.
 */
const src = readFileSync(path.join(process.cwd(), "components/auth/GoogleOneTap.tsx"), "utf8");

function body(from: string): string {
  const start = src.indexOf(from);
  expect(start, from).toBeGreaterThan(-1);
  // Up to the next top-level declaration.
  const rest = src.slice(start + from.length);
  const end = rest.search(/\n(?:export )?(?:async )?function |\n  return \(/);
  return end === -1 ? rest : rest.slice(0, end);
}

describe("Google sign-in loads on press only", () => {
  it("calls loadGsi from the press handler and nowhere else", () => {
    const calls = src.match(/loadGsi\(\)/g) ?? [];
    // One call in start(), one in the definition line.
    expect(calls.length).toBe(2);
    expect(body("async function start()")).toContain("await loadGsi()");
    expect(src).toMatch(/function loadGsi\(\): Promise<void>/);
  });

  it("the mount effect only cleans up", () => {
    const effect = src.slice(src.indexOf("useEffect("), src.indexOf("async function start()"));
    expect(effect.length).toBeGreaterThan(0);
    expect(effect).not.toMatch(/loadGsi|createElement|prompt\(|initialize\(/);
  });

  it("shows Akana's own button first, wired to the press handler", () => {
    expect(src).toMatch(/<button type="button"[^>]*onClick=\{start\}/);
    expect(src).not.toMatch(/next\/script|<script/);
  });

  it("the sign-in line says Google's script loads only on the press", () => {
    for (const f of ["messages/en-GB.json", "messages/en-US.json"]) {
      const m = JSON.parse(readFileSync(path.join(process.cwd(), f), "utf8")) as Record<string, string>;
      expect(m["signIn.privacy"], f).toMatch(/only (?:if|when) you press Continue with Google/);
      expect(m["signIn.privacy"], f).not.toMatch(/runs on this page/);
    }
  });
});
