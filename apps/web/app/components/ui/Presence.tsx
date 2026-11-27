// Enter and leave animations with CSS keyframes instead of an animation library (about 35 KB of
// compressed JavaScript on every page). An element mounts with its entrance class; when it goes away
// it is inert during the exit and unmounts immediately for reduced motion. Content present at
// the first render never animates in.
import { cloneElement, useLayoutEffect, useRef, useState, type CSSProperties, type ReactElement, type ReactNode } from "react";

type Animatable = ReactElement<{ className?: string; style?: CSSProperties; inert?: boolean }>;

export function Presence({ show, children, enter, exit, duration }: {
  show: boolean;
  /** One element; it receives the animation class. */
  children: Animatable;
  enter: string;
  exit: string;
  /** Milliseconds the exit class plays before the element unmounts. */
  duration: number;
}) {
  const [shown, setShown] = useState(show);
  const [phase, setPhase] = useState<"still" | "in" | "out" | "gone">(show ? "still" : "gone");
  // Commit the new phase with the new content, not one paint after it.
  if (shown !== show) {
    setShown(show);
    setPhase(show ? "in" : phase === "gone" ? "gone" : "out");
  }
  const last = useRef<Animatable>(children);
  if (show) last.current = children;
  useLayoutEffect(() => {
    if (phase !== "out") return;
    const media = window.matchMedia?.("(prefers-reduced-motion: reduce)");
    const finish = () => setPhase(current => current === "out" ? "gone" : current);
    if (media?.matches || duration <= 0) {
      finish();
      return;
    }
    const onMotion = () => { if (media?.matches) finish(); };
    const timer = setTimeout(finish, duration);
    media?.addEventListener?.("change", onMotion);
    return () => {
      clearTimeout(timer);
      media?.removeEventListener?.("change", onMotion);
    };
  }, [phase, duration]);
  if (!show && phase === "gone") return null;
  const child = show ? children : last.current;
  // The entrance class is on from the render that shows it: waiting for the effect painted one frame of the
  // finished state before the animation restarted from nothing, a flash over the whole page for a sheet.
  const cls = !show ? exit : phase === "still" ? "" : enter;
  return cloneElement(child, { className: `${child.props.className ?? ""} ${cls}`.trim(), inert: show ? child.props.inert : true });
}

/** A natural-height disclosure with a brief fade; never animate reading layout height. */
export function Collapse({ open, children, duration = 160, className = "" }: { open: boolean; children: ReactNode; duration?: number; className?: string }) {
  return (
    <Presence show={open} enter="anim-collapse-in" exit="anim-collapse-out" duration={duration}>
      <div className={`grid ${className}`} style={{ "--anim-ms": `${duration}ms` } as CSSProperties}>
        <div className="min-h-0 overflow-hidden">{children}</div>
      </div>
    </Presence>
  );
}
