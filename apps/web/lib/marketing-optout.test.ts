import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { offersChoice, offersNotice, wantsNoOffers } from "@/lib/marketing-optout";

/**
 * Build round 3, L2 (0088): a reader can refuse offers by email at sign-up
 * and switch it in You (PECR reg 22(3)). Both write marketing_optouts through
 * public.marketing_optout_set; the database side is tested in
 * supabase/tests/0088_privacy_consent.sql.
 */
const form = (o: Record<string, string>) => ({ get: (k: string) => o[k] ?? null });
const read = (f: string) => readFileSync(path.join(process.cwd(), f), "utf8");

describe("offers by email", () => {
  it("reads the sign-up box: only a ticked box refuses", () => {
    expect(wantsNoOffers(form({ offers: "no" }))).toBe(true);
    expect(wantsNoOffers(form({}))).toBe(false);
    expect(wantsNoOffers(form({ offers: "yes" }))).toBe(false);
  });

  it("reads the You switch and ignores anything else", () => {
    expect(offersChoice(form({ offers: "off" }))).toBe("off");
    expect(offersChoice(form({ offers: "on" }))).toBe("on");
    expect(offersChoice(form({ offers: "maybe" }))).toBeNull();
    expect(offersChoice(form({}))).toBeNull();
    expect(offersNotice("off")).toMatch(/not send you offers/);
    expect(offersNotice("nonsense")).toBeNull();
    expect(offersNotice(undefined)).toBeNull();
  });

  it("the sign-up box is optional and unticked, and the action records it", () => {
    const page = read("app/(auth)/welcome/page.tsx");
    const box = page.match(/<input id="offers"[^>]*\/>/)?.[0] ?? "";
    expect(box).toContain('type="checkbox"');
    expect(box).not.toMatch(/defaultChecked|checked|required/);
    const action = read("app/(auth)/welcome/action.ts");
    expect(action).toContain("wantsNoOffers(formData)");
    expect(action).toMatch(/rpc\("marketing_optout_set", \{ p_opt_out: true, p_source: "signup" \}\)/);
  });

  it("the You switch calls the reader's own function", () => {
    const action = read("app/(reader)/you/offers-actions.ts");
    expect(action).toMatch(/rpc\("marketing_optout_set", \{ p_opt_out: choice === "off", p_source: "settings" \}\)/);
    expect(action).toContain("requireReaderFactor");
    expect(read("app/(reader)/you/page.tsx")).toContain("action={setOffers}");
  });

  it("the win-back claim checks the opt-out at the moment of sending", () => {
    const sql = read("../../supabase/migrations/0088_privacy_consent.sql");
    const claim = sql.slice(sql.indexOf("create or replace function app.winback_claim"));
    expect(claim.slice(0, claim.indexOf("end $$;"))).toMatch(/from public\.marketing_optouts o where o\.user_id = p_user/);
  });
});
