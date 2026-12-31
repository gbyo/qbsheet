/**
 * The page for QBSheet Live, the public view of a tournament.
 *
 * `live.qbsheet.com` serves the application, and without a tournament's link it has nothing to show. So
 * this page says what it is, and that a tournament is reached through the link its director shares.
 *
 * It is still at `about/qblive/`, which is where links already point. "QBLive" was its name before.
 *
 * Rendered to static HTML at build time like every page here; see `aboutPrerenderPlugin` in
 * `vite.config.ts`.
 *
 * The five tabs are `apps/live-web/src/App.tsx`, and what a TV shows is `views/Board.tsx`. When a game is
 * published, player names, and never estimating a time are rules in `docs/QBLIVE.md`. How long a page is
 * kept is in `docs/director-v2/HOSTED_LIVE.md`.
 */
import { ActionLinks, PageFooter, PageHeader, liveUrl, pageUrl, qbliveDocsUrl } from './PageChrome';
import { Phones, Picture, Stage, type PictureName } from './Pictures';

const slug = 'qblive' as const;

const directorUrl = pageUrl(slug, 'director');
const open = { href: liveUrl, label: 'Open Live', external: true } as const;
const director = { href: directorUrl, label: 'About Director' } as const;

/** Four of the five tabs, named as Live names them. The fifth, Updates, holds the announcements. */
const phones: { name: PictureName; title: string; body: string; alt: string }[] = [
  {
    name: 'phone-home',
    title: 'Home',
    body: 'Current score, next room, results and announcements.',
    alt: 'Home in Live for Greenwood A: 3–0, first in its pool, and leading its current game 240 to 50',
  },
  {
    name: 'phone-schedule',
    title: 'Schedule',
    body: 'Your teams or every game, with box scores.',
    alt: 'Greenwood A’s schedule in Live, with three wins and the game being played',
  },
  {
    name: 'phone-standings',
    title: 'Standings',
    body: 'Every pool and bracket.',
    alt: 'Standings for Pool A in Live, with Greenwood A highlighted',
  },
  {
    name: 'phone-stats',
    title: 'Stats',
    body: 'Teams and individuals.',
    alt: 'Team stats in Live',
  },
];

const slides: { name: PictureName; title: string; body: string; alt: string }[] = [
  {
    name: 'live-tv-standings',
    title: 'Standings',
    body: 'One per pool or bracket.',
    alt: 'Standings for Pool A on a TV',
  },
  {
    name: 'live-tv-players',
    title: 'Top players',
    body: 'Hidden when player names are.',
    alt: 'The top nine players on a TV',
  },
  {
    name: 'live-tv-results',
    title: 'Results',
    body: 'The previous round.',
    alt: 'Round 3 results on a TV',
  },
];

/** Each of these is a rule in the protocol or the service, not something one screen happens to do. */
const guarantees = [
  {
    title: 'Pairings',
    body: 'Published when the round starts, or earlier if the director chooses. Playoffs and tiebreakers work the same way.',
  },
  {
    title: 'Player names',
    body: 'Shown with stats unless the director turns them off. Grades are never sent.',
  },
  {
    title: 'Read-only link',
    body: 'Post it or print it. It can’t change anything.',
  },
  {
    title: 'Start times',
    body: 'Only the director’s times. Nothing is estimated.',
  },
];

function PhoneSection() {
  return (
    <section className="about-section about-screens" aria-labelledby="screens-heading">
      <div className="about-section-heading about-flow-heading about-reveal">
        <h2 id="screens-heading">On a phone</h2>
        <p>Follow one or more teams. Scores run about 10 seconds behind the room. No app or account.</p>
      </div>
      <Phones phones={phones} label="Live on a phone" />
    </section>
  );
}

function TvSection() {
  return (
    <section className="about-section about-screens" aria-labelledby="tv-heading">
      <div className="about-section-heading about-flow-heading about-reveal">
        <h2 id="tv-heading">On a TV</h2>
        <p>
          Rotates every 12 seconds through current games, the next round, last round’s results, standings and
          top players, with announcements and a QR code. Switches to awards and final standings once results
          are final.
        </p>
      </div>
      <ul className="about-screen-row">
        {slides.map((entry) => (
          <li key={entry.name}>
            <div className="about-shot">
              <Picture name={entry.name} alt={entry.alt} />
            </div>
            <h3>{entry.title}</h3>
            <p>{entry.body}</p>
          </li>
        ))}
      </ul>
      <p className="about-aside">The projector view adds Pause, Next and Full screen.</p>
    </section>
  );
}

function DirectorSection() {
  return (
    <section className="about-section about-turn-on" aria-labelledby="turn-on-heading">
      <div className="about-section-heading about-section-heading-narrow">
        <p className="about-kicker">For directors</p>
        <h2 id="turn-on-heading">Turn on Live</h2>
        <p>
          Built into <a href={directorUrl}>QBSheet Director</a>.
        </p>
      </div>
      <dl className="about-definition-list">
        <div>
          <dt>Link and code</dt>
          <dd>Turn on Live from the Rooms screen to get a link, a QR code and a TV link.</dd>
        </div>
        <div>
          <dt>Announcements</dt>
          <dd>Post to everyone on Live, and retract if plans change.</dd>
        </div>
        <div>
          <dt>Retention</dt>
          <dd>
            On the hosted service, pages are deleted 90 days after the last update, or a year if results are
            marked final, and turning Live off deletes the page. A self-hosted copy keeps them until you delete
            them.
          </dd>
        </div>
        <div>
          <dt>Hosting</dt>
          <dd>
            Run by this project, or self-hosted on Cloudflare.{' '}
            <a href={qbliveDocsUrl}>Protocol documentation</a>.
          </dd>
        </div>
      </dl>
    </section>
  );
}

function GuaranteeSection() {
  return (
    <div className="about-band">
      <section className="about-section about-assurances" aria-labelledby="public-heading">
        <div className="about-section-heading about-reveal">
          <h2 id="public-heading">What’s public</h2>
        </div>
        <div className="about-assurance-grid about-reveal">
          {guarantees.map((guarantee) => (
            <article key={guarantee.title}>
              <h3>{guarantee.title}</h3>
              <p>{guarantee.body}</p>
            </article>
          ))}
        </div>
      </section>
    </div>
  );
}

export default function QbLive() {
  return (
    <div className="about-page">
      <PageHeader slug={slug} />

      <main>
        <Stage
          id="qblive-title"
          scene="live"
          pictures={[
            {
              name: 'tv-hall',
              alt: 'Live on a TV on a school wall: six games being played in round 4, a code to scan, and an announcement about lunch',
            },
            { name: 'phone-home', alt: 'The same tournament on a phone, following Greenwood A' },
          ]}
        >
          <div>
            <p className="about-kicker">QBSheet Live</p>
            <h1 id="qblive-title">Live scores from every room</h1>
          </div>
          <div>
            <p className="about-hero-copy">
              Plus the schedule, standings and player stats, on phones and TVs. Built into Director.
            </p>
            <ActionLinks slug={slug} primary={open} secondary={director} />
          </div>
        </Stage>

        <PhoneSection />

        <TvSection />

        <GuaranteeSection />

        <DirectorSection />

        <section className="about-final" aria-labelledby="qblive-cta-heading">
          <h2 id="qblive-cta-heading">Open a tournament</h2>
          <p>Use the tournament’s link or QR code.</p>
          <ActionLinks slug={slug} primary={open} secondary={director} />
        </section>
      </main>

      <PageFooter slug={slug} />
    </div>
  );
}
