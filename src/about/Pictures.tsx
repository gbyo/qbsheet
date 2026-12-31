/**
 * The pictures on the marketing pages. Each one is the real program, with a made-up tournament in it.
 *
 * A picture is `src/assets/about-<name>.webp`, and `about-<name>-dark.webp` is the same screen in the dark
 * appearance. `appearance.ts` picks the right one for somebody who chose an appearance in Scorer.
 *
 * `mac`, `ipad` and `phone` pictures have the device around the screen and a clear background, for the top of
 * a page and for what is used on a phone. `tv-hall` is a render. The others are the screen alone, which is
 * easier to read, and `about.css` gives those a border.
 */
import type { ReactNode } from 'react';

/** Every picture and its size in pixels, so that a page does not move when one arrives. */
const sizes = {
  'mac-run': [2200, 1342],
  'ipad-game': [1800, 1301],
  'phone-director': [720, 1484],
  'phone-staff': [720, 1484],
  'phone-scorer': [720, 1484],
  'phone-home': [720, 1484],
  'phone-schedule': [720, 1484],
  'phone-standings': [720, 1484],
  'phone-stats': [720, 1484],
  'tv-hall': [2200, 1240],
  'director-stats': [2000, 1251],
  'director-rooms': [2000, 1251],
  'director-format': [2000, 1251],
  'scorer-room': [2000, 1349],
  'live-tv-standings': [1200, 675],
  'scorer-bonus': [2000, 1349],
  'live-tv-players': [1200, 675],
  'live-tv-results': [1200, 675],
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

/**
 * The top of a page: what it is about, and the devices it runs on.
 *
 * `scene` names the arrangement, which `about.css` places. The first picture is the large one, and the others
 * stand in front of it.
 */
export function Stage({
  scene,
  pictures,
  children,
  id,
}: {
  scene: 'system' | 'director' | 'scorer' | 'live';
  pictures: { name: PictureName; alt: string }[];
  children: ReactNode;
  /** The id of the page's heading. */
  id: string;
}) {
  return (
    <div className="about-stage">
      <section className="about-hero" aria-labelledby={id}>
        {children}
      </section>
      <div className={`about-scene is-${scene}`}>
        {pictures.map(({ name, alt }, index) => (
          <Picture key={name} name={name} alt={alt} first={index === 0} />
        ))}
      </div>
    </div>
  );
}

/** Words beside one screen of a program. `flipped` puts the screen first. */
export function Feature({
  id,
  heading,
  picture,
  alt,
  flipped = false,
  children,
}: {
  id: string;
  heading: string;
  picture: PictureName;
  alt: string;
  flipped?: boolean;
  children: ReactNode;
}) {
  return (
    <section
      className={flipped ? 'about-section about-feature is-flipped' : 'about-section about-feature'}
      aria-labelledby={`${id}-heading`}
    >
      <div className="about-section-heading about-reveal">
        <h2 id={`${id}-heading`}>{heading}</h2>
        {children}
      </div>
      <div className="about-shot">
        <Picture name={picture} alt={alt} />
      </div>
    </section>
  );
}

/** Phones side by side, each with what it shows underneath. A narrow window scrolls them. */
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
