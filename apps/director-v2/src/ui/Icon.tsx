/** Drawn on one 16-unit grid with one line weight, so they sit together and beside text. */
const PATHS = {
  check: 'M3 8.5 6.5 12 13 4.5',
  close: 'M4 4l8 8M12 4l-8 8',
  alert: 'M8 2 14.5 13.5H1.5ZM8 6.5v3.2M8 11.6v.1',
  add: 'M8 3v10M3 8h10',
  up: 'M8 13V3M4 7l4-4 4 4',
  down: 'M8 3v10M4 9l4 4 4-4',
  undo: 'M6 3 3 6l3 3M3 6h6a4 4 0 0 1 0 8H6',
  grip: 'M6 4v.1M10 4v.1M6 8v.1M10 8v.1M6 12v.1M10 12v.1',
  import: 'M8 2.5v7M5 6.8 8 9.8l3-3M2.5 9.5v4h11v-4',
  print: 'M4.5 6V2.5h7V6M4.5 11.5h-2V6h11v5.5h-2M4.5 9.5h7v4h-7Z',
  code: 'M2.5 2.5h4v4h-4ZM9.5 2.5h4v4h-4ZM2.5 9.5h4v4h-4ZM9.5 9.5h1.5M13.5 9.5v1.5M11.5 13.5h2M9.5 12v1.5',
  link: 'M6.8 9.2a2.6 2.6 0 0 0 3.7 0l2.2-2.2a2.6 2.6 0 0 0-3.7-3.7l-.8.8M9.2 6.8a2.6 2.6 0 0 0-3.7 0L3.3 9a2.6 2.6 0 0 0 3.7 3.7l.8-.8',
  edit: 'M3 13l.6-2.8L11 2.8 13.2 5 5.8 12.4Z',
  back: 'M9.5 3 4.5 8l5 5',
  next: 'M6.5 3l5 5-5 5',
  open: 'M2.5 12.5v-9h4l1.5 2h5.5v7Z',
  save: 'M8 2.5v7.5M5 7l3 3 3-3M3 13h10',
  waiting: 'M8 2.5a5.5 5.5 0 1 0 0 11 5.5 5.5 0 0 0 0-11Z',
  playing: 'M8 2.5a5.5 5.5 0 1 0 0 11 5.5 5.5 0 0 0 0-11ZM8 5v3.2l2 1.3',
  quiet: 'M2.5 2.5l11 11M5.2 9.2a4 4 0 0 1 1.4-.9M3 6.8a7 7 0 0 1 2-1.4M8 4.6a7.3 7.3 0 0 1 5 2.2M8 12v.1',
  off: 'M4 8h8',
  device: 'M3 2.5h10v11H3ZM7 11.5h2',
  paper: 'M3.5 2h6l3 3v9h-9ZM9.5 2v3h3M5.5 8h5M5.5 10.5h5',
  mail: 'M2 3.5h12v9H2ZM2.3 4l5.7 5 5.7-5',
  folder: 'M2 3.5h4.2l1.5 2H14v7.5H2Z',
  cloud: 'M4.5 12.5a3 3 0 0 1-.3-6 4 4 0 0 1 7.7 1 2.5 2.5 0 0 1-.4 5Z',
  live: 'M8 8v.1M5.5 10.5a3.6 3.6 0 0 1 0-5M10.5 5.5a3.6 3.6 0 0 1 0 5M3.3 12.7a6.7 6.7 0 0 1 0-9.4M12.7 3.3a6.7 6.7 0 0 1 0 9.4',
  people:
    'M6 7.5a2.3 2.3 0 1 0 0-4.6 2.3 2.3 0 0 0 0 4.6ZM1.8 13.2a4.2 4.2 0 0 1 8.4 0M10.4 3.2a2.2 2.2 0 0 1 0 4.1M11.8 9.6a4 4 0 0 1 2.4 3.6',
  buzzer: 'M2.5 13h11M4 13v-2.2a4 4 0 0 1 8 0V13M8 4.2v-1.7M3.6 5.6 2.5 4.5M12.4 5.6l1.1-1.1',
  arrive: 'M9.5 2.5h4v11h-4M2.5 8h7M7 5.2 9.8 8 7 10.8',
  tasks: 'M2.5 4.3 3.6 5.4 5.6 3M2.5 11 3.6 12.1l2-2.4M8 4.3h5.5M8 11h5.5',
  flag: 'M4 14V2.5h8.5l-2.2 3 2.2 3H4',
  drive: 'M5.5 7V2.5h5V7M4 7h8v6.5H4ZM7.2 4.7v.1M8.8 4.7v.1',
  bell: 'M4 11V7.2a4 4 0 0 1 8 0V11l1.3 1.5H2.7ZM6.8 14.2h2.4',
  'bell-off':
    'M4 11V7.2a4 4 0 0 1 .8-2.4M6.4 3.6A4 4 0 0 1 12 7.2V9M12.5 12.5H2.7L4 11M6.8 14.2h2.4M2.5 2.5l11 11',
  message: 'M2.5 3h11v8H7.5L4.5 13.5V11h-2Z',
  phone:
    'M4 2.5h2.2l1 3-1.5 1.1a7.5 7.5 0 0 0 3.7 3.7l1.1-1.5 3 1V12a1.5 1.5 0 0 1-1.5 1.5A9.5 9.5 0 0 1 2.5 4 1.5 1.5 0 0 1 4 2.5Z',
  app: 'M3 2.5h7v3.5M10 10v3.5H3v-11M7 8h7M11.5 5.5 14 8l-2.5 2.5',
} as const;

export type IconName = keyof typeof PATHS;

export function Icon({ name }: { name: IconName }) {
  return (
    <svg className="icon" viewBox="0 0 16 16" aria-hidden="true">
      <path d={PATHS[name]} />
    </svg>
  );
}
