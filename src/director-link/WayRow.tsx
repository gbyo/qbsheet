import type { ReactNode } from 'react';

/** One way a result gets to the director: words on the left, one button on the right, always the same size. */
export default function WayRow(props: {
  name: string;
  about: string;
  /** This device has done its part. It cannot know whether a form was submitted or an email arrived. */
  done?: boolean;
  action?: string;
  /** For screen readers, when several buttons say the same. */
  label?: string;
  primary?: boolean;
  disabled?: boolean;
  problem?: string;
  onPress?: () => void;
  /** Small links under the words. */
  children?: ReactNode;
}) {
  const { name, about, done, action, label, primary, disabled, problem, onPress, children } = props;
  return (
    <li className="way-row">
      <div>
        <h3>
          {name}
          {done && (
            <svg className="way-done" viewBox="0 0 16 16" role="img" aria-label="Done here">
              <path d="M3 8.5 6.5 12 13 4.5" />
            </svg>
          )}
        </h3>
        <p>{about}</p>
        {children && <p className="way-links">{children}</p>}
        {problem && <p role="alert">{problem}</p>}
      </div>
      {action && (
        <button
          type="button"
          className={`shell-button${primary ? ' is-primary' : ''}`}
          aria-label={label}
          disabled={disabled}
          onClick={onPress}
        >
          {action}
        </button>
      )}
    </li>
  );
}
