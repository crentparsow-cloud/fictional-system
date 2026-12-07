/**
 * PR-07: what a page shows while its data loads. A quiet line that a screen
 * reader hears once, and blocks that hold the space so nothing jumps when the
 * page arrives. No spinner that runs forever: reduced motion stops the pulse.
 */
export function LoadingState({ label = "Loading" }: { label?: string }) {
  return (
    <div className="load-state" role="status" aria-live="polite">
      <p className="admin-vh">{label}</p>
      <div className="load-block load-block-title" aria-hidden="true" />
      <div className="load-block" aria-hidden="true" />
      <div className="load-block" aria-hidden="true" />
      <div className="load-block load-block-short" aria-hidden="true" />
    </div>
  );
}
