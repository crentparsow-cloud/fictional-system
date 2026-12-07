import { describe, expect, it } from "vitest";
import { isBoundedJson, readBoundedForm, readBoundedJson, readBoundedText } from "@/lib/request-body";

const post = (body: BodyInit, headers: Record<string, string> = {}) => new Request("http://localhost/x", { method: "POST", body, headers });

function chunked(parts: string[]): ReadableStream<Uint8Array> {
  const enc = new TextEncoder();
  return new ReadableStream({ start(c) { for (const p of parts) c.enqueue(enc.encode(p)); c.close(); } });
}

describe("readBoundedText and readBoundedJson (AS-01)", () => {
  it("refuses a declared length over the cap before reading", async () => {
    expect(await readBoundedText(post("x", { "content-length": "999999" }), 100)).toEqual({ ok: false, status: 413, error: "too_large" });
  });
  it("stops a body with no length once it passes the cap", async () => {
    const r = new Request("http://localhost/x", { method: "POST", body: chunked(["a".repeat(60), "b".repeat(60)]), duplex: "half" } as RequestInit);
    expect(await readBoundedText(r, 100)).toEqual({ ok: false, status: 413, error: "too_large" });
  });
  it("bad JSON is a 400, not a throw", async () => {
    expect(await readBoundedJson(post("{nope"), 100)).toEqual({ ok: false, status: 400, error: "invalid_json" });
  });
  it("reads JSON within the cap", async () => {
    expect(await readBoundedJson(post('{"a":1}'), 100)).toEqual({ ok: true, value: { a: 1 } });
  });
  it("reads a urlencoded form within the cap", async () => {
    const r = await readBoundedForm(post("op=stop&x=1", { "content-type": "application/x-www-form-urlencoded" }), 100);
    expect(r.ok && r.value.get("op")).toBe("stop");
  });
});

describe("isBoundedJson (AS-01)", () => {
  const b = { maxDepth: 8, maxNodes: 100 };
  it("accepts the answer shapes", () => {
    expect(isBoundedJson("x", b)).toBe(true);
    expect(isBoundedJson([["a", 1, null]], b)).toBe(true);
    expect(isBoundedJson({ options: ["a"], weights: [1], scores: [[1]] }, b)).toBe(true);
  });
  it("refuses depth, size and non-JSON values without recursion", () => {
    let deep: unknown = [];
    for (let i = 0; i < 100_000; i++) deep = [deep];
    expect(isBoundedJson(deep, b)).toBe(false);
    expect(isBoundedJson(Array.from({ length: 200 }, () => 1), b)).toBe(false);
    expect(isBoundedJson(Number.NaN, b)).toBe(false);
    expect(isBoundedJson(new Date(), b)).toBe(false);
  });
});
