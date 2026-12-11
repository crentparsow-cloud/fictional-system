import { describe, expect, it } from "vitest";
import { settleOpenCheckouts, type OpenCheckoutApi } from "@/lib/checkout-open";

/** MO-03 (fix plan 2): a second tab's checkout for the same title. */

function api(statuses: Record<string, string>, expireFails = false) {
  const expired: string[] = [];
  const a: OpenCheckoutApi = {
    retrieve: async (id) => ({ status: statuses[id] ?? null }),
    expire: async (id) => {
      if (expireFails) {
        statuses[id] = "complete";
        throw new Error("session is not open");
      }
      expired.push(id);
      statuses[id] = "expired";
    },
  };
  return { a, expired };
}

describe("MO-03 an earlier checkout for the same title", () => {
  it("an open session in another tab is expired, so only the new one can be paid", async () => {
    const { a, expired } = api({ cs_1: "open" });
    expect(await settleOpenCheckouts(a, ["cs_1"])).toBe("clear");
    expect(expired).toEqual(["cs_1"]);
  });
  it("a session already paid stops a second checkout", async () => {
    const { a, expired } = api({ cs_1: "complete" });
    expect(await settleOpenCheckouts(a, ["cs_1"])).toBe("paid");
    expect(expired).toEqual([]);
  });
  it("paid between the read and the expiry: refused", async () => {
    const { a } = api({ cs_1: "open" }, true);
    expect(await settleOpenCheckouts(a, ["cs_1"])).toBe("paid");
  });
  it("expired sessions are left alone", async () => {
    const { a, expired } = api({ cs_1: "expired" });
    expect(await settleOpenCheckouts(a, ["cs_1"])).toBe("clear");
    expect(expired).toEqual([]);
  });
});
