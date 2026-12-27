import { useState, type ReactNode } from 'react';
import { createPortal, flushSync } from 'react-dom';

/**
 * What comes out of the printer. It sits beside the app rather than inside it, so the layout of the
 * screen can never push a page around. While there is a Paper, printing prints that and nothing else.
 */
export function Paper({ wide, children }: { wide?: boolean; children: ReactNode }) {
  return createPortal(<div className={wide ? 'paper wide' : 'paper'}>{children}</div>, document.body);
}

/** For a screen with more than one thing to print: which one, and a way to print any of them. */
export function usePrint<T extends string>(first: T): [T, (what: T) => void] {
  const [what, setWhat] = useState(first);
  return [
    what,
    (next) => {
      flushSync(() => setWhat(next));
      window.print();
    },
  ];
}

/** The top of a printed page. */
export function Letterhead({
  name,
  details,
  children,
}: {
  name: string;
  details: string[];
  children: string;
}) {
  const line = details.filter(Boolean).join(' · ');
  return (
    <header className="letterhead">
      <h1>{children}</h1>
      <p>
        <b>{name}</b>
        {line && <span>{line}</span>}
      </p>
    </header>
  );
}
