import { useEffect, useId, useRef, useState } from 'react';

/**
 * A compact explanation for a term that is useful to some scorekeepers but noise to everyone else.
 *
 * It opens on hover, on keyboard focus, and on a press. The press has to be handled here: Safari does
 * not focus a button that is tapped, so on an iPad nothing would happen.
 */
export default function HelpTooltip(props: { label: string; children: string; glyph?: '?' | 'i' }) {
  const { label, children, glyph = '?' } = props;
  const tooltipId = useId();
  const box = useRef<HTMLSpanElement>(null);
  const [open, setOpen] = useState(false);
  const [dismissed, setDismissed] = useState(false);

  useEffect(() => {
    if (!open) return undefined;
    const elsewhere = (event: PointerEvent) => {
      if (!box.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', elsewhere);
    return () => document.removeEventListener('pointerdown', elsewhere);
  }, [open]);

  return (
    <span
      ref={box}
      className="help-tooltip"
      data-open={open ? 'true' : undefined}
      data-dismissed={dismissed ? 'true' : undefined}
    >
      <button
        type="button"
        className="help-tooltip-trigger"
        aria-label={label}
        aria-describedby={tooltipId}
        onFocus={() => setDismissed(false)}
        onPointerEnter={() => setDismissed(false)}
        onBlur={() => setOpen(false)}
        onClick={() => {
          setOpen(!open);
          setDismissed(open);
        }}
        onKeyDown={(event) => {
          if (event.key !== 'Escape') return;
          setOpen(false);
          setDismissed(true);
        }}
      >
        <span aria-hidden="true">{glyph}</span>
      </button>
      <span id={tooltipId} className="help-tooltip-popover" role="tooltip">
        {children}
      </span>
    </span>
  );
}
