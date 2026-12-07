# Data protection requests (PO-07)

Added 7 December 2026, fix plan 2, batch 3. Wording for the solicitor to confirm (docs/compliance/legal-corrections.md, section I).

## How a request arrives

A person chooses "My personal data (a data protection request or complaint)" on the contact form at /contact. The message is stored in `support_messages` with the topic `data_protection`, as any other message is.

Migration 0080 adds a row to `data_protection_requests` at the same moment, holding the reference (`DP-` and ten characters), the date received and the date a reply is due: one calendar month from receipt (UK GDPR Article 12(3)). The row holds no name, address or text, so it stays as the record after the message itself is pruned (24 months) or cleared by an erasure.

The page shows the reference and the reply-by date. The server emails a fixed acknowledgement with the same two facts (`packages/emails/src/data-protection-ack.ts`). It carries nothing the sender typed and no link, and goes at most once a calendar month to one address, because the form takes any address. When it is sent, `acknowledged_at` is stamped.

Requests by email to the support address do not reach the log by themselves. Staff forward them through the contact form under the same topic, using the sender's address, so they are logged and dated from the day the email arrived. Note the real receipt date in the reply if the forward is late.

## What staff do

1. Open /admin/support. Open requests are listed at the top in the order their replies are due.
2. Check who is asking before sharing or changing anything. A signed-in reader's own account tools (download, delete, consent) answer most requests: point them there.
3. Reply from the team inbox, quoting the reference.
4. Close the request on /admin/support with its outcome: answered, refused (reasons given and the right to complain to the ICO stated), withdrawn, or not a data protection request. Closing is audited.
5. If the request is complex or one of several from the same person, the reply can be extended by up to two more months. Tell the person within the first month and say why. Staff with the owner or support role call `public.data_protection_extend(id, months, reason)`; it is audited.

## Complaints

A complaint about how we handled personal data uses the same topic and the same one-month rule. Every final reply names the Information Commissioner's Office (ico.org.uk) as the place to complain next.
