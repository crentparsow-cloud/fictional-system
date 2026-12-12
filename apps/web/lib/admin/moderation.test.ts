import { describe, expect, it } from "vitest";
import { cleanNote, moderationAbilities, noticeTemplate, notifyTargets, parseFind, parseLift, parseRemove, parseRestrict, readFindResult } from "./moderation";

/** 0091: the moderation console's rules, mirroring app.moderation_staff and app.moderation_suspender. */
const id = "e9100000-0000-0000-0000-0000000000f1";
const form = (o: Record<string, string>) => (k: string) => o[k] ?? null;

describe("moderation abilities", () => {
  it("support moderates but does not suspend; owners and editors do both; others neither", () => {
    expect(moderationAbilities(["support"])).toEqual({ moderate: true, suspend: false });
    expect(moderationAbilities(["editor"])).toEqual({ moderate: true, suspend: true });
    expect(moderationAbilities(["owner"])).toEqual({ moderate: true, suspend: true });
    expect(moderationAbilities(["finance", "safety_reviewer"])).toEqual({ moderate: false, suspend: false });
    expect(moderationAbilities(null)).toEqual({ moderate: false, suspend: false });
  });
});

describe("moderation forms", () => {
  it("find takes an email or a report reference, and a reason", () => {
    expect(parseFind(form({ query: " Reader@Example.com ", reason: "Ticket 12" }))).toEqual({ ok: true, value: { query: "reader@example.com", reason: "Ticket 12" } });
    expect(parseFind(form({ query: `gift:${id}`, reason: "Ticket 12" })).ok).toBe(true);
    expect(parseFind(form({ query: "workbook:1", reason: "Ticket 12" })).ok).toBe(false);
    expect(parseFind(form({ query: "a@b.co", reason: "x" })).ok).toBe(false);
  });

  it("a removal needs a known kind, an id, a reason code, a note and the confirm box", () => {
    const good = { kind: "partner_reply", id, reason_code: "spam", note: "Ticket 12, selling", confirm: "yes" };
    expect(parseRemove(form(good))).toEqual({ ok: true, value: { kind: "partner_reply", id, reasonCode: "spam", note: "Ticket 12, selling", support: null } });
    expect(parseRemove(form({ ...good, kind: "answer" })).ok).toBe(false);
    expect(parseRemove(form({ ...good, reason_code: "rude" })).ok).toBe(false);
    expect(parseRemove(form({ ...good, note: "<b>bad</b>" })).ok).toBe(false);
    expect(parseRemove(form({ ...good, confirm: "" })).ok).toBe(false);
    expect(parseRemove(form({ ...good, support: "not-an-id" })).ok).toBe(false);
  });

  it("a stop takes a feature and a target; a lift takes a row id and a note", () => {
    expect(parseRestrict(form({ feature: "account", target: id, reason_code: "unlawful", note: "Threats in a reply", confirm: "yes" })).ok).toBe(true);
    expect(parseRestrict(form({ feature: "everything", target: id, reason_code: "unlawful", note: "Threats", confirm: "yes" })).ok).toBe(false);
    expect(parseLift(form({ restriction: "12", note: "Appeal upheld" }))).toEqual({ ok: true, value: { restrictionId: 12, note: "Appeal upheld" } });
    expect(parseLift(form({ restriction: "0", note: "Appeal upheld" })).ok).toBe(false);
  });

  it("cleans notes", () => {
    expect(cleanNote("  two\\nlines  ")).toBe("two\\nlines");
    expect(cleanNote("a\u0007bcdef")).toBe("a bcdef");
    expect(cleanNote("abc")).toBeNull();
  });
});

describe("reading results", () => {
  it("keeps only well formed rows", () => {
    const r = readFindResult({
      found: true,
      user_id: id,
      email: "r@example.com",
      gifts: [{ id, message: "Hi", status: "paid", created_at: "2026-12-12T10:00:00Z" }, { id: "bad", message: "x" }],
      partner: { id, status: "accepted", note: null, partner_name: "Sam" },
      replies: [{ id, body: "Hello", created_at: "2026-12-12T10:00:00Z" }],
      restrictions: [{ id: 3, feature: "account", reason_code: "spam", started_at: "2026-12-12T10:00:00Z" }, { id: 4, feature: "nope" }],
      actions: [],
    });
    expect(r.gifts).toHaveLength(1);
    expect(r.partner?.partnerName).toBe("Sam");
    expect(r.restrictions).toEqual([{ id: 3, feature: "account", reasonCode: "spam", startedAt: "2026-12-12T10:00:00Z" }]);
    expect(readFindResult(null).found).toBe(false);
  });

  it("reads who to tell and picks the template", () => {
    expect(notifyTargets({ action_id: 7, notify_user: id, notify_partner: null })).toEqual({ actionId: 7, userId: id, partnerId: null, already: false });
    expect(notifyTargets({ restriction_id: 2, already: true }).already).toBe(true);
    expect(noticeTemplate("removed", "gift_message")).toBe("message_removed");
    expect(noticeTemplate("restricted", "account")).toBe("account_suspended");
    expect(noticeTemplate("restricted", "partner_note")).toBe("feature_stopped");
    expect(noticeTemplate("lifted", "account")).toBe("restored");
  });
});
