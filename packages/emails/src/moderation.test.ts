import { describe, expect, it } from "vitest";
import { MODERATION_REVIEW_DAYS, renderModeration } from "./moderation";
import { createDevTransport, createMailer } from "./mailer";

const contactUrl = "https://akana.example/contact";

describe("moderation notices (0091)", () => {
  it("a removal gives the reason category and the review route, and never the removed words", () => {
    const r = renderModeration("message_removed", { name: "Ray", subject: "gift_message", reason: "unlawful", contactUrl }, "1 Test Street, London");
    expect(r.subject).toBe("We removed something you sent on Akana");
    expect(r.text).toContain("Hello Ray,");
    expect(r.text).toContain("the message you wrote with a gift");
    expect(r.text).toContain("unlawful, threatening, abusive or harassing");
    expect(r.text).toContain("sections 12 and 13 of our reader terms");
    expect(r.text).toContain(`within ${MODERATION_REVIEW_DAYS} days`);
    expect(r.text).toContain(contactUrl);
  });

  it("a suspension says what it means and that nothing was deleted", () => {
    const r = renderModeration("account_suspended", { reason: "spam", contactUrl }, null);
    expect(r.subject).toBe("Your Akana account is suspended");
    expect(r.text).toContain("Hello,");
    expect(r.text).toContain("you cannot sign in");
    expect(r.text).toContain("Nothing in your account has been deleted");
    expect(r.text).toContain("something sent from it was spam or tried to sell something");
  });

  it("a stopped feature names the feature, and a restore says it is back", () => {
    const s = renderModeration("feature_stopped", { feature: "partner_note", reason: "private_info", contactUrl }, null);
    expect(s.text).toContain("writing a note for your check-in partner");
    expect(s.text).toContain("something you sent shared someone else's private information");
    const r = renderModeration("restored", { feature: "account", contactUrl }, null);
    expect(r.subject).toBe("Your Akana account is open again");
  });

  it("refuses anything outside the fixed lists, so no typed text can get in", () => {
    expect(() => renderModeration("message_removed", { subject: "gift_message", reason: "buy now" as never, contactUrl }, null)).toThrow();
    expect(() => renderModeration("message_removed", { subject: "<b>x</b>" as never, reason: "spam", contactUrl }, null)).toThrow();
    expect(() => renderModeration("feature_stopped", { feature: "account" as never, reason: "spam", contactUrl }, null)).toThrow();
    expect(() => renderModeration("restored", { feature: "account", contactUrl: "https://spam.example/buy" }, null)).toThrow();
    const odd = renderModeration("restored", { name: "<a href=x>Click</a>", feature: "gift_message", contactUrl }, null);
    expect(odd.text).toContain("Hello,");
    expect(odd.html).not.toContain("Click");
  });

  it("is sent as a transactional reader email", async () => {
    const dev = createDevTransport();
    const m = createMailer({ env: { EMAIL_MODE: "live", EMAIL_FROM: "Akana <hello@akana.example>" }, isSuppressed: () => false, log: () => {}, transport: dev.transport });
    const r = await m.sendModeration("feature_stopped", { feature: "gift_message", reason: "spam", contactUrl }, { to: "ray@example.com", dedupeKey: "moderation:1" });
    expect(r.status).toBe("sent");
    expect(r.entry.template).toBe("moderation_feature_stopped");
    expect(r.entry.category).toBe("transactional");
    expect(dev.sends).toHaveLength(1);
  });
});
