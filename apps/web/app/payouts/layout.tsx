import { StudioShell } from "@/components/studio/StudioShell";

/** PR-13: payouts are part of the Studio, so they keep the Studio shell and its navigation. */
export default function PayoutsLayout({ children }: { children: React.ReactNode }) {
  return <StudioShell>{children}</StudioShell>;
}
