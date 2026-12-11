import { ImageResponse } from "next/og";
import { brand } from "@/lib/brand";
import { activeDirection } from "@/lib/design/active";

/**
 * L11: the default share image for every page that has no image of its own
 * (a workbook page has /og/<slug>). Made once at build: the brand name and
 * its line on the active direction's colours. No claim, no reader data.
 */
export const alt = `${brand.name}: ${brand.line}`;
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

export default function OpenGraphImage() {
  const c = activeDirection.light;
  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", flexDirection: "column", justifyContent: "center", padding: 96, background: c.canvas, color: c.ink }}>
        <div style={{ fontSize: 120, fontWeight: 800, color: c["brand-text"], letterSpacing: -4 }}>{brand.name}</div>
        <div style={{ fontSize: 52, marginTop: 24 }}>{brand.line}</div>
        <div style={{ width: 160, height: 12, marginTop: 48, background: c.brand, borderRadius: 6 }} />
      </div>
    ),
    size,
  );
}
