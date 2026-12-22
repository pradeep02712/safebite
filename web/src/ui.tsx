import { useEffect, useRef, useState, type ReactNode } from "react";

/** Says what went wrong and offers the way out. */
export function Problem({ message, retry }: { message: string; retry?: () => void }) {
  return (
    <div className="problem" role="alert">
      <p>{message}</p>
      {retry && <button onClick={retry}>Try again</button>}
    </div>
  );
}

/** Asks once more in place before something that cannot be undone. */
export function ConfirmButton({ label, question, yes, className = "", onConfirm }: { label: string; question: string; yes: string; className?: string; onConfirm: () => void }) {
  const [asking, setAsking] = useState(false);
  const keep = useRef<HTMLButtonElement>(null);
  const start = useRef<HTMLButtonElement>(null);
  const wasAsking = useRef(false);
  useEffect(() => {
    if (asking) keep.current?.focus();
    else if (wasAsking.current) start.current?.focus();
    wasAsking.current = asking;
  }, [asking]);

  if (!asking) return <button type="button" ref={start} className={className} onClick={() => setAsking(true)}>{label}</button>;
  return (
    <div className="confirm" role="group" aria-label={question} onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); setAsking(false); } }}>
      <p>{question}</p>
      <div className="actions">
        <button type="button" className="danger" onClick={() => { setAsking(false); onConfirm(); }}>{yes}</button>
        <button type="button" ref={keep} onClick={() => setAsking(false)}>Go back</button>
      </div>
    </div>
  );
}

/** Grey shapes where content is about to appear. */
export const Skeleton = ({ lines, label }: { lines: number; label: string }) => (
  <div className="skeleton" role="status">
    <span className="sr-only">{label}</span>
    {Array.from({ length: lines }, (_, i) => <span key={i} className="bone" />)}
  </div>
);

export const Brand = ({ children, inert = false }: { children?: ReactNode; inert?: boolean }) => (
  <header className="topbar" inert={inert}>
    <a className="brand" href="/"><img src="/icon.svg" alt="" width="30" height="30" /> SafeBite</a>
    {children}
  </header>
);

export function Stepper({ name, count, busy = false, onSet }: { name: string; count: number; busy?: boolean; onSet: (n: number) => void }) {
  return (
    <span className="stepper">
      <button type="button" aria-label={count === 1 ? `Remove ${name}` : `One less ${name}`} disabled={busy} onClick={() => onSet(count - 1)}>−</button>
      <span aria-live="polite">{count}</span>
      <button type="button" aria-label={`One more ${name}`} disabled={busy || count >= 20} onClick={() => onSet(count + 1)}>+</button>
    </span>
  );
}
