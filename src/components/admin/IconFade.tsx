/**
 * ICON FADE (R38): two icons stacked in a fixed-size box, only their opacity changes between the states (`a` → `b`). No blur, no rotation, and the text beside the
 * icon never moves (the box has a fixed width). The change is a CSS transition on `opacity` with the motion tokens; with reduced motion it lasts 1 ms.
 * The icons are decoration: the state is always written in words next to them or in the accessible name of the control.
 */
export function IconFade({ state, a, b, className = "" }: { state: "a" | "b"; a: React.ReactNode; b: React.ReactNode; className?: string }) {
  return (
    <span aria-hidden="true" data-testid="icon-fade" data-state={state} className={`icon-fade ${className}`}>
      <span data-icon="a">{a}</span>
      <span data-icon="b">{b}</span>
    </span>
  );
}
