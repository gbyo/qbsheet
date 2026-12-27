/** Drawn on one 16-unit grid with one line weight, so they sit together and beside text. */
const PATHS = {
  check: 'M3 8.5 6.5 12 13 4.5',
  close: 'M4 4l8 8M12 4l-8 8',
  alert: 'M8 2 14.5 13.5H1.5ZM8 6.5v3.2M8 11.6v.1',
  up: 'M8 13V3M4 7l4-4 4 4',
  down: 'M8 3v10M4 9l4 4 4-4',
  undo: 'M6 3 3 6l3 3M3 6h6a4 4 0 0 1 0 8H6',
  grip: 'M6 4v.1M10 4v.1M6 8v.1M10 8v.1M6 12v.1M10 12v.1',
  print: 'M4.5 6V2.5h7V6M4.5 11.5h-2V6h11v5.5h-2M4.5 9.5h7v4h-7Z',
  code: 'M2.5 2.5h4v4h-4ZM9.5 2.5h4v4h-4ZM2.5 9.5h4v4h-4ZM9.5 9.5h1.5M13.5 9.5v1.5M11.5 13.5h2M9.5 12v1.5',
  edit: 'M3 13l.6-2.8L11 2.8 13.2 5 5.8 12.4Z',
  back: 'M9.5 3 4.5 8l5 5',
  next: 'M6.5 3l5 5-5 5',
  open: 'M2.5 12.5v-9h4l1.5 2h5.5v7Z',
  save: 'M8 2.5v7.5M5 7l3 3 3-3M3 13h10',
  waiting: 'M8 2.5a5.5 5.5 0 1 0 0 11 5.5 5.5 0 0 0 0-11Z',
  playing: 'M8 2.5a5.5 5.5 0 1 0 0 11 5.5 5.5 0 0 0 0-11ZM8 5v3.2l2 1.3',
  quiet: 'M2.5 2.5l11 11M5.2 9.2a4 4 0 0 1 1.4-.9M3 6.8a7 7 0 0 1 2-1.4M8 4.6a7.3 7.3 0 0 1 5 2.2M8 12v.1',
  off: 'M4 8h8',
} as const;

export type IconName = keyof typeof PATHS;

export function Icon({ name }: { name: IconName }) {
  return (
    <svg className="icon" viewBox="0 0 16 16" aria-hidden="true">
      <path d={PATHS[name]} />
    </svg>
  );
}
