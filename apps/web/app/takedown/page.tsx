import type { Metadata } from "next";
import Link from "next/link";
import { InfoFooter } from "@/components/InfoFooter";
import { brand } from "@/lib/brand";
import { company, support } from "@/lib/company";
import { DHero } from "@/components/info/DHero";
import { NoticeForm } from "./NoticeForm";

export const metadata: Metadata = {
  title: "Report content",
  description: `Tell ${brand.name} about a workbook that copies your work or is unlawful.`,
  alternates: { canonical: "/takedown" },
};

/**
 * Notice and takedown (F-123). The public form for copyright, trade mark and
 * other unlawful content notices. Staff work the queue at /admin/takedowns.
 * UK notice and takedown: the form asks for what a notice under reg 22 of the
 * Electronic Commerce (EC Directive) Regulations 2002 should contain, and the
 * page gives a postal and email contact for notices sent another way.
 */
export default function TakedownPage() {
  const [street, town, postcode] = company.address;
  const contact = support();
  return (
    <main className="d-page">
      <DHero
        eyebrow={brand.name}
        title="Report content"
        lead={`Use this form if a workbook on ${brand.name} copies your work without permission, uses your trade mark, or is unlawful in another way.`}
      />
      <div className="wrap contact-page d-formpage">

      <p>
        A person reads every notice. If it is complete and valid, we take the workbook off sale and tell the author or publisher why. They can reply with a
        counter-notice. Depending on the case, readers who already bought it may keep access or lose it. Either way they keep their own answers and can
        download them.
      </p>
      <p className="muted small">
        A false notice can have legal consequences. We may share your notice, including your name, with the author or publisher, as the law allows.
      </p>
      <p className="muted small">
        If you cannot use this form, send your notice by post to {company.legalName}, {street}, {town} {postcode}
        {contact.email ? (
          <>
            , or by email to <a href={`mailto:${contact.email}`}>{contact.label}</a>
          </>
        ) : null}
        . Please give your name and address, the workbook and where it is on {brand.name}, and why you say it is unlawful.
      </p>
      <p className="muted small">
        Need help, not a legal notice? <Link href="/contact">Contact us</Link> or open <Link href="/help-now">Help now</Link>.
      </p>
      <p className="muted small">
        Is it your title that was taken down? <Link href="/takedown/counter">Send a counter-notice</Link>.
      </p>

      <NoticeForm kind="notice" />
      <InfoFooter />
      </div>
    </main>
  );
}
