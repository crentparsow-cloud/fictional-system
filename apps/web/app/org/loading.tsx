import { LoadingState } from "@/components/load/LoadingState";

/** PR-07: shown while this section's data loads. */
export default function Loading() {
  return <LoadingState label="Loading your organisation" />;
}
