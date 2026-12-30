import type { ReactNode } from 'react';
import ControlIcon, { type ControlIconName } from '../scorer/ControlIcon';

/** One thing to do: what it is, how, and one button. Small links under it are for the exceptions. */
export default function Task(props: {
  title: string;
  icon: ControlIconName;
  about?: string;
  action?: string;
  actionIcon?: ControlIconName;
  primary?: boolean;
  disabled?: boolean;
  problem?: string;
  onPress?: () => void;
  links?: ReactNode;
}) {
  const { title, icon, about, action, actionIcon, primary, disabled, problem, onPress, links } = props;
  return (
    <>
      <h3 className="room-title">
        <ControlIcon name={icon} />
        {title}
      </h3>
      {about && <p>{about}</p>}
      {problem && (
        <p className="room-problem" role="alert">
          {problem}
        </p>
      )}
      {action && (
        <button
          type="button"
          className={`shell-button room-button${primary ? ' is-primary' : ''}`}
          disabled={disabled}
          onClick={onPress}
        >
          {actionIcon && <ControlIcon name={actionIcon} />}
          {action}
        </button>
      )}
      {links && <p className="room-links">{links}</p>}
    </>
  );
}

export function Check() {
  return (
    <svg className="room-check" viewBox="0 0 16 16" aria-hidden="true">
      <path d="M3 8.5 6.5 12 13 4.5" />
    </svg>
  );
}
