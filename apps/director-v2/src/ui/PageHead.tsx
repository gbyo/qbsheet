import type { ReactNode } from 'react';

/**
 * The top of every screen: what this is, one sentence about it, and what to do. The blue button is
 * always at the right end, so the next step is always in the same place.
 */
export function PageHead({
  title,
  aside,
  children,
  actions,
}: {
  title: string;
  /** A few quiet words beside the title. */
  aside?: string;
  children?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <header className="page-head">
      <div>
        <h1>
          {title}
          {aside && <span>{aside}</span>}
        </h1>
        {children && <p>{children}</p>}
      </div>
      {actions && <div className="actions">{actions}</div>}
    </header>
  );
}
