/**
 * The bookshops "Get the book" may send a reader to (review AS-04). The one
 * list: /go/<slug> follows a store link only when its host is one of these
 * or a subdomain of one (www.amazon.co.uk matches amazon.co.uk). A link to
 * any other host sends the reader back to the workbook page instead.
 *
 * The Amazon stores are the ones the launch markets use (lib/markets.ts);
 * the rest are the main ebook, print and audiobook shops in those markets.
 * Add a shop here, with its test, before an author's link to it will work.
 */
export const RETAILER_HOSTS: readonly string[] = [
  "amazon.com",
  "amazon.co.uk",
  "amazon.ca",
  "amazon.com.au",
  "audible.com",
  "audible.co.uk",
  "barnesandnoble.com",
  "blackwells.co.uk",
  "books.apple.com",
  "bookshop.org",
  "booktopia.com.au",
  "gutenberg.org",
  "indigo.ca",
  "kobo.com",
  "mightyape.co.nz",
  "play.google.com",
  "waterstones.com",
];

/** True when host is a listed shop or a subdomain of one. */
export function isRetailerHost(host: string, list: readonly string[] = RETAILER_HOSTS): boolean {
  const h = host.trim().toLowerCase().replace(/\.$/, "");
  if (!h) return false;
  return list.some((r) => h === r || h.endsWith(`.${r}`));
}
