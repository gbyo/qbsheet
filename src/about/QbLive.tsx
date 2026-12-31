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
    body: 'Your team’s live score, next game and room, results and announcements.',
    alt: 'Home in Live for Greenwood A: 3–0, first in its pool, and leading its current game 240 to 50',
  },
  {
    name: 'phone-schedule',
    title: 'Schedule',
    body: 'Your team’s games or all of them. Open a game for its box score.',
    alt: 'Greenwood A’s schedule in Live, with three wins and the game being played',
  },
  {
    name: 'phone-standings',
    title: 'Standings',
    body: 'Every pool and bracket, with your team marked.',
    alt: 'Standings for Pool A in Live, with Greenwood A highlighted',
  },
  {
    name: 'phone-stats',
    title: 'Stats',
    body: 'Team and player stats, with the player you follow marked.',
    alt: 'Team stats in Live',
  },
];

const slides: { name: PictureName; title: string; body: string; alt: string }[] = [
  {
    name: 'live-tv-standings',
    title: 'Standings',
    body: 'One screen for each pool or bracket.',
    alt: 'Standings for Pool A on a TV',
  },
  {
    name: 'live-tv-players',
    title: 'Top players',
    body: 'Left out if the director hides players’ names.',
    alt: 'The top nine players on a TV',
  },
  {
    name: 'live-tv-results',
    title: 'Results',
    body: 'Every score from the round before.',
    alt: 'Round 3 results on a TV',
  },
];

/** Each of these is a rule in the protocol or the service, not something one screen happens to do. */
const guarantees = [
  {
    title: 'Games appear when their round starts',
    body: 'The director can show rounds earlier. Playoff brackets and tiebreakers follow the same rule.',
  },
  {
    title: 'Player names can be hidden',
    body: 'Player names and stats are shown unless the director turns them off. Grades are never sent.',
  },
  {
    title: 'Viewers cannot change anything',
    body: 'The link only shows the tournament. You can post or print it.',
  },
  {
    title: 'No estimated times',
    body: 'Start times come from the director. A round without one shows no time.',
  },
];

function PhoneSection() {
  return (
    <section className="about-section about-screens" aria-labelledby="screens-heading">
      <div className="about-section-heading about-flow-heading about-reveal">
        <h2 id="screens-heading">On a phone</h2>
        <p>
          Choose one team or several to see their games first. New scores appear within about 10 seconds. You
          don’t need an app or an account.
        </p>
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
          Open the TV link on a screen in the cafeteria or hallway. Every 12 seconds it moves to the next of
          these: games being played, the next round, last round’s results, standings and top players.
          Announcements stay at the bottom, and people can scan the code to open the page on their phones.
          Once results are final it shows the champion, awards and final standings.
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
      <p className="about-aside">
        The projector view shows the same thing with Pause, Next and Full screen buttons.
      </p>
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
          Live is part of <a href={directorUrl}>QBSheet Director</a>.
        </p>
      </div>
      <dl className="about-definition-list">
        <div>
          <dt>Link and code</dt>
          <dd>
            On the Rooms screen, press <strong>Turn on</strong>. You get a link and a code to print or show,
            and a separate link for a TV.
          </dd>
        </div>
        <div>
          <dt>Announcements</dt>
          <dd>Send a message to everyone on Live. You can take it back.</dd>
        </div>
        <div>
          <dt>Afterwards</dt>
          <dd>
            The page is deleted 90 days after its last update, or after a year if you marked the results
            final. Turning Live off deletes it at once.
          </dd>
        </div>
        <div>
          <dt>Your own copy</dt>
          <dd>
            This project runs the service. You can also use a copy in your own Cloudflare account.{' '}
            <a href={qbliveDocsUrl}>Read the protocol</a>.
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
          <h2 id="public-heading">What the public can see</h2>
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
            <h1 id="qblive-title">Follow a quiz bowl tournament</h1>
          </div>
          <div>
            <p className="about-hero-copy">
              Live shows a tournament’s scores, schedule, standings and stats, and updates during games. Open
              the tournament’s link on a phone, or put it on a TV.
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
          <p>Use the tournament’s link, or scan its code. Your device remembers the tournament.</p>
          <ActionLinks slug={slug} primary={open} secondary={director} />
        </section>
      </main>

      <PageFooter slug={slug} />
    </div>
  );
}
