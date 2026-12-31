/** The pictures on the marketing pages. Every one is the real program, filled with a made-up tournament. */

export interface IPicture {
  src: string;
  width: number;
  height: number;
  alt: string;
}

/** A program's window. `first` is the picture a page opens with, which loads before anything else. */
export function Shot({
  picture,
  caption,
  first = false,
}: {
  picture: IPicture;
  caption?: string;
  first?: boolean;
}) {
  return (
    <figure className={first ? 'about-product-visual about-shot' : 'about-shot'}>
      <img
        {...picture}
        alt={picture.alt}
        {...(first ? { fetchPriority: 'high' } : { loading: 'lazy', decoding: 'async' })}
      />
      {caption !== undefined && <figcaption>{caption}</figcaption>}
    </figure>
  );
}

/** Phones side by side, each with what it shows underneath. A narrow screen scrolls them. */
export function Phones({
  phones,
  label,
}: {
  phones: { picture: IPicture; name: string; body: string }[];
  label: string;
}) {
  return (
    // A scrolling region has to be reachable from the keyboard.
    // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex
    <div className="about-phones" role="group" aria-label={label} tabIndex={0}>
      {phones.map(({ picture, name, body }) => (
        <figure key={name}>
          <img {...picture} alt={picture.alt} loading="lazy" decoding="async" />
          <figcaption>
            <strong>{name}</strong> {body}
          </figcaption>
        </figure>
      ))}
    </div>
  );
}
