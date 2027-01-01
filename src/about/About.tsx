/**
 * The front page: QBSheet as a whole, and how its three programs work together.
 *
 * Director, Scorer and Live each have a page. This one says what they are and what each does during a round.
 * The pictures are of the same moment in the same made-up tournament, so the scores agree.
 *
 * Scorer also works by itself, and a director can use paper or another app. That is said in a section of its
 * own, because a coach who only wants a scoresheet could otherwise read this page and think they need all of it.
 *
 * Rendered to static HTML at build time by `aboutPrerenderPlugin` in `vite.config.ts`, and it ships without
 * React. So it holds no state, no effects and no event handlers.
 *
 * Nothing here may assume one format. `IScorekeeperFormat` does not, and `AboutPage.test.tsx` checks the words.
 */
import type { ReactNode } from 'react';
import {
  ActionLinks,
  PageFooter,
  PageHeader,
  githubUrl,
  pageUrl,
  qbjDocsUrl,
  releasesUrl,
  scorerUrl,
} from './PageChrome';
import { Feature, Picture, Stage } from './Pictures';

const slug = '' as const;

/** Relative, because this page does not know what directory the deployment put it in. */
const directorUrl = pageUrl(slug, 'director');
const scorerPageUrl = pageUrl(slug, 'scoring');
const livePageUrl = pageUrl(slug, 'qblive');

const download = { href: releasesUrl, label: 'Download Director', external: true } as const;
const scorer = { href: scorerUrl(slug), label: 'Open Scorer' } as const;

const choices: { title: string; body: ReactNode }[] = [
  { title: 'Scorer on its own', body: 'For practices, scrimmages and tryouts. No Director, no account.' },
  { title: 'Paper rooms', body: 'Print scoresheets, then enter results and player stats.' },
  { title: 'Other scorekeeping apps', body: 'Import results from anything that exports QBJ.' },
  { title: 'Live is optional', body: 'Off by default. Player names can be hidden.' },
];

/** What each program does during a round, and what it runs on. */
function PartSections() {
  return (
    <>
      <Feature
        id="director-part"
        heading="Director"
        picture="director-stats"
        alt="Standings for both pools in Director, during round 4"
      >
        <p>
          Builds the schedule, sends games to rooms, collects results and fills in the playoffs as prelims
          finish. Full stat reports, with SQBS, QBJ and YellowFruit export.
        </p>
        <p className="about-part-needs">Mac, Windows and Linux</p>
        <a href={directorUrl}>About Director</a>
      </Feature>
      <Feature
        id="scorer-part"
        heading="Scorer"
        picture="scorer-bonus"
        alt="Scorer waiting for Greenwood A’s bonus, with buttons for 0, 10, 20 and 30"
        flipped
      >
        <p>
          An electronic scoresheet with configurable scoring, for touch or keyboard. It works offline.
          Connected rooms report to Director tossup by tossup.
        </p>
        <p className="about-part-needs">Any current browser</p>
        <a href={scorerPageUrl}>About Scorer</a>
      </Feature>
    </>
  );
}

function LiveSection() {
  return (
    <section className="about-wall" aria-labelledby="live-part-heading">
      <Picture name="tv-hall" alt="Live on a TV on a school wall, showing all six games in round 4" />
      <div className="about-wall-inner">
        <div className="about-section-heading about-reveal">
          <h2 id="live-part-heading">Live</h2>
          <p>Public scores, schedule, standings and stats, about 10 seconds behind the room.</p>
          <p className="about-part-needs">Phone and TV views</p>
          <a href={livePageUrl}>About Live</a>
        </div>
        <div className="about-wall-phones">
          <Picture
            name="phone-schedule"
            alt="Greenwood A’s schedule on a phone, with three wins and its current game"
          />
          <Picture name="phone-standings" alt="Pool A standings on a phone, with Greenwood A first" />
        </div>
      </div>
    </section>
  );
}

function ChoiceSection() {
  return (
    <div className="about-band">
      <section className="about-section about-assurances" aria-labelledby="choices-heading">
        <div className="about-section-heading about-reveal">
          <h2 id="choices-heading">Use what you need</h2>
        </div>
        <div className="about-assurance-grid about-reveal">
          {choices.map((choice) => (
            <article key={choice.title}>
              <h3>{choice.title}</h3>
              <p>{choice.body}</p>
            </article>
          ))}
        </div>
      </section>
    </div>
  );
}

export default function About() {
  return (
    <div className="about-page">
      <PageHeader slug={slug} />

      <main>
        <Stage
          id="about-title"
          scene="system"
          pictures={[
            {
              name: 'mac-run',
              alt: 'Director on a laptop during round 4, with the score in each room and a call for help from room 5',
            },
            {
              name: 'ipad-game',
              alt: 'Scorer on a tablet in room 3, with Greenwood A leading Emerald 240 to 50',
            },
            {
              name: 'phone-home',
              alt: 'Live on a phone, following Greenwood A as it leads Emerald 240 to 50',
            },
          ]}
        >
          <h1 id="about-title">Quiz bowl tournaments, start to finish</h1>
          <div>
            <p className="about-hero-copy">
              Build the schedule, score every room and post live stats. Free and open source.
            </p>
            <ActionLinks slug={slug} primary={download} secondary={scorer} />
          </div>
        </Stage>

        <PartSections />

        <LiveSection />

        <ChoiceSection />

        <section className="about-section about-open" aria-labelledby="open-heading">
          <div className="about-section-heading about-section-heading-narrow">
            <h2 id="open-heading">Files and source</h2>
          </div>
          <dl className="about-definition-list">
            <div>
              <dt>Import</dt>
              <dd>Teams from YellowFruit, SQBS and QBJ files, or a pasted list. Results from QBJ.</dd>
            </div>
            <div>
              <dt>Export</dt>
              <dd>
                YellowFruit, SQBS, QBJ and HTML reports. <a href={qbjDocsUrl}>QBJ documentation</a>.
              </dd>
            </div>
            <div>
              <dt>Source</dt>
              <dd>
                AGPL-3.0-or-later. <a href={githubUrl}>GitHub repository</a>.
              </dd>
            </div>
            <div>
              <dt>Hosting</dt>
              <dd>
                Static files, plus two optional services.{' '}
                <a href={pageUrl(slug, 'self-host')}>Self-hosting guide</a>.
              </dd>
            </div>
          </dl>
        </section>

        <section className="about-final" aria-labelledby="start-heading">
          <h2 id="start-heading">Set up your next tournament</h2>
          <ActionLinks slug={slug} primary={download} secondary={scorer} />
        </section>
      </main>

      <PageFooter slug={slug} />
    </div>
  );
}
