import { useLayoutEffect, useState, type ReactNode } from 'react';
import { createPortal, flushSync } from 'react-dom';

/**
 * What comes out of the printer. It sits beside the app rather than inside it, so the layout of the
 * screen can never push a page around. While there is a Paper, printing prints that and nothing else.
 *
 * `title` names the printout. The print job, a saved PDF and a browser's page header all take the name of
 * the page, so the page is called this for as long as the paper is there.
 */
export function Paper({
  title,
  wide,
  over,
  children,
}: {
  title: string;
  wide?: boolean;
  /** From a window on top of a page that has something to print too. Only this one is printed. */
  over?: boolean;
  children: ReactNode;
}) {
  useLayoutEffect(() => {
    const before = document.title;
    document.title = title;
    return () => {
      document.title = before;
    };
  }, [title]);
  const kind = `paper${wide ? ' wide' : ''}${over ? ' over' : ''}`;
  return createPortal(<div className={kind}>{children}</div>, document.body);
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
