import { useMemo } from 'react';
import { renderSVG } from 'uqr';

/** Always black on white: some phone cameras cannot read an inverted code. */
export function Code({ link }: { link: string }) {
  const svg = useMemo(() => renderSVG(link, { border: 2, ecc: 'L' }), [link]);
  return (
    <div className="code" role="img" aria-label="Code to scan" dangerouslySetInnerHTML={{ __html: svg }} />
  );
}
