import { useEffect, useRef, useState, type ReactNode } from "react";

// M39g. One card of the Voice Agent window. A card with a `title` button folds open and shut; one
// without is always open. When a "Set up" button (or a Status row) names this card, it opens,
// scrolls into view and is lit for LIT_MS (Part A: "with that card open and briefly lit").

export const LIT_MS = 1_600;

// Which card was asked for, and a count so asking for the same card twice lights it twice.
export interface Spot {
  card: string;
  n: number;
}

export function Card(props: {
  id: string;
  spot: Spot | null;
  title?: ReactNode;
  // Beside the title: a status word, or a logo before it.
  badge?: ReactNode;
  icon?: ReactNode;
  initiallyOpen?: boolean;
  tone?: "danger" | "muted";
  children: ReactNode;
}): JSX.Element {
  const { id, spot, title, badge, icon, tone, children } = props;
  const foldable = title !== undefined;
  const [open, setOpen] = useState(props.initiallyOpen ?? !foldable);
  const [lit, setLit] = useState(false);
  const ref = useRef<HTMLElement>(null);

  useEffect(() => {
    if (spot === null || spot.card !== id) return;
    setOpen(true);
    setLit(true);
    ref.current?.scrollIntoView?.({ block: "nearest", behavior: "smooth" });
    const timer = setTimeout(() => setLit(false), LIT_MS);
    return () => clearTimeout(timer);
  }, [spot, id]);

  const classes = ["card", tone === undefined ? "" : `card-${tone}`, lit ? "lit" : "", open ? "open" : ""]
    .filter((name) => name !== "")
    .join(" ");
  return (
    <section ref={ref} className={classes} data-card={id} aria-labelledby={foldable ? `card-${id}` : undefined}>
      {foldable && (
        <button
          type="button"
          id={`card-${id}`}
          className="card-head"
          aria-expanded={open}
          onClick={() => setOpen((now) => !now)}
        >
          {icon}
          <span className="card-title">{title}</span>
          {badge}
          <span className="card-chevron" aria-hidden="true" />
        </button>
      )}
      {open && <div className="card-body">{children}</div>}
    </section>
  );
}
