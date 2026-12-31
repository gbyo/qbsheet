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
  {
    title: 'Only the scoresheet',
    body: 'Create a game in Scorer for a practice, scrimmage or tryout. You don’t need Director or an account.',
  },
  {
    title: 'Paper in some rooms',
    body: 'Director prints scoresheets. You or a helper type in the scores and player stats after the game.',
  },
  {
    title: 'Another scoring app',
    body: 'Director imports results from any app that exports QBJ files.',
  },
  {
    title: 'No public page',
    body: 'Live stays off until you turn it on in Director. You can also hide players’ names.',
  },
];

/** What each program does during a round, and what it runs on. */
function PartSections() {
  return (
    <>
      <Feature
        id="director-part"
        heading="Director runs the tournament"
        picture="director-stats"
        alt="Standings for both pools in Director, during round 4"
      >
        <p>
          You enter the teams, choose a format and start each round. During the round you see the score and
          current tossup in every room, and a scorekeeper who needs help can call you.
        </p>
        <p>Finished games go into the standings and player stats.</p>
        <p className="about-part-needs">Runs on one Mac, Windows or Linux computer.</p>
        <a href={directorUrl}>About Director</a>
      </Feature>
      <Feature
        id="scorer-part"
        heading="Scorer keeps score in each room"
        picture="scorer-bonus"
        alt="Scorer waiting for Greenwood A’s bonus, with buttons for 0, 10, 20 and 30"
        flipped
      >
        <p>
          When a round starts, each room gets its game with the teams, players and rules filled in. The
          scorekeeper selects the points beside the player who buzzed, and Scorer adds up the score.
        </p>
        <p className="about-part-needs">Runs in a browser on any laptop, tablet or phone.</p>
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
          <h2 id="live-part-heading">Live shows the scores to everyone</h2>
          <p>
            Teams and parents see scores, the schedule, standings and stats. New scores appear within about 10
            seconds.
          </p>
          <p className="about-part-needs">Opens from a link, on a phone or a TV.</p>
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
          <h2 id="choices-heading">Use the parts you need</h2>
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
          <h1 id="about-title">Software for running quiz bowl tournaments</h1>
          <div>
            <p className="about-hero-copy">
              QBSheet makes the schedule, keeps score in every room and publishes the results. It is free and
              open source.
            </p>
            <ActionLinks slug={slug} primary={download} secondary={scorer} />
          </div>
        </Stage>

        <PartSections />

        <LiveSection />

        <ChoiceSection />

        <section className="about-section about-open" aria-labelledby="open-heading">
          <div className="about-section-heading about-section-heading-narrow">
            <h2 id="open-heading">Files and source code</h2>
          </div>
          <dl className="about-definition-list">
            <div>
              <dt>Tournament files</dt>
              <dd>
                Director imports teams from YellowFruit, SQBS, QBJ and CSV files. It saves YellowFruit, SQBS
                and QBJ files.
              </dd>
            </div>
            <div>
              <dt>Game files</dt>
              <dd>
                Scorer opens and saves QBJ. <a href={qbjDocsUrl}>Read the QBJ documentation</a>.
              </dd>
            </div>
            <div>
              <dt>Source code</dt>
              <dd>
                QBSheet is licensed under the GNU AGPL. <a href={githubUrl}>View the source on GitHub</a>.
              </dd>
            </div>
            <div>
              <dt>Self-hosting</dt>
              <dd>
                You can run your own copy.{' '}
                <a href={pageUrl(slug, 'self-host')}>Read the self-hosting guide</a>.
              </dd>
            </div>
          </dl>
        </section>

        <section className="about-final" aria-labelledby="start-heading">
          <h2 id="start-heading">Get started</h2>
          <p>Set up a tournament in Director, or open Scorer to join a tournament or create a game.</p>
          <ActionLinks slug={slug} primary={download} secondary={scorer} />
        </section>
      </main>

      <PageFooter slug={slug} />
    </div>
  );
}
