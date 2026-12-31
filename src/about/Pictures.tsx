/**
 * The pictures on the marketing pages. Each one is the real program, with a made-up tournament in it.
 *
 * A picture is `src/assets/about-<name>.webp`, and `about-<name>-dark.webp` is the same screen in the dark
 * appearance. `appearance.ts` picks the right one for somebody who chose an appearance in Scorer.
 */

/** Every picture and its size in pixels, so that a page does not move when one arrives. */
const sizes = {
  'director-run': [2000, 1250],
  'director-format': [2000, 1250],
  'director-rooms': [2000, 1250],
  'director-stats': [2000, 1250],
  'director-phone': [780, 1560],
  'staff-phone': [780, 1560],
  'scorer-game': [2000, 1390],
  'scorer-bonus': [2000, 1390],
  'scorer-room': [2000, 1390],
  'live-home': [780, 1560],
  'live-schedule': [780, 1560],
  'live-standings': [780, 1560],
  'live-stats': [780, 1560],
  'live-tv': [2200, 1240],
  'live-tv-standings': [1200, 675],
  'live-tv-players': [1200, 675],
  'live-tv-results': [1200, 675],
  'round-start': [1200, 500],
  'round-score': [1200, 500],
  'round-watch': [1200, 500],
  'round-call': [1200, 500],
  'round-live': [1200, 500],
  'round-stats': [1200, 500],
} as const;

export type PictureName = keyof typeof sizes;

const files = import.meta.glob<string>('../assets/about-*.webp', {
  eager: true,
  query: '?url',
  import: 'default',
});

/** `first` is for a picture at the top of a page, which loads before anything else. */
export function Picture({ name, alt, first = false }: { name: PictureName; alt: string; first?: boolean }) {
  const [width, height] = sizes[name];
  const dark = files[`../assets/about-${name}-dark.webp`];
  return (
    <picture>
      {dark !== undefined && <source media="(prefers-color-scheme: dark)" srcSet={dark} />}
      <img
        src={files[`../assets/about-${name}.webp`]}
        width={width}
        height={height}
        alt={alt}
        {...(first ? { fetchPriority: 'high' as const } : { loading: 'lazy', decoding: 'async' })}
      />
    </picture>
  );
}

/** One screen of a program, with a border. */
export function Shot({
  name,
  alt,
  caption,
  first = false,
}: {
  name: PictureName;
  alt: string;
  caption?: string;
  first?: boolean;
}) {
  return (
    <figure className={first ? 'about-product-visual about-shot' : 'about-shot'}>
      <Picture name={name} alt={alt} first={first} />
      {caption !== undefined && <figcaption>{caption}</figcaption>}
    </figure>
  );
}

/** Phone screens side by side, each with what it shows underneath. A narrow window scrolls them. */
export function Phones({
  phones,
  label,
}: {
  phones: { name: PictureName; alt: string; title: string; body: string }[];
  label: string;
}) {
  return (
    // A scrolling region has to be reachable from the keyboard.
    // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex
    <div className="about-phones" role="group" aria-label={label} tabIndex={0}>
      {phones.map(({ name, alt, title, body }) => (
        <figure key={name}>
          <Picture name={name} alt={alt} />
          <figcaption>
            <strong>{title}</strong> {body}
          </figcaption>
        </figure>
      ))}
    </div>
  );
}
