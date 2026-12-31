/**
 * The front page: QBSheet as a whole, and how its three programs work together.
 *
 * Director, Scorer and Live each have a page. This one says what they are and follows one game through all
 * three. The pictures are of the same moment in the same made-up game, so the score is the same in each.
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
import { Picture, type PictureName } from './Pictures';

const slug = '' as const;

/** Relative, because this page does not know what directory the deployment put it in. */
const directorUrl = pageUrl(slug, 'director');
const scorerPageUrl = pageUrl(slug, 'scoring');
const livePageUrl = pageUrl(slug, 'qblive');

const download = { href: releasesUrl, label: 'Download Director', external: true } as const;
const scorer = { href: scorerUrl(slug), label: 'Open Scorer' } as const;

const parts = [
  {
    name: 'Director',
    body: 'Runs the tournament. You enter the teams, choose a format, watch every room and get the stats.',
    needs: 'One Mac, Windows or Linux computer',
    href: directorUrl,
  },
  {
    name: 'Scorer',
    body: 'Keeps score in each room. The scorekeeper enters who answered and what it was worth.',
    needs: 'A browser on any laptop, tablet or phone',
    href: scorerPageUrl,
  },
  {
    name: 'Live',
    body: 'Shows the tournament to everyone else: scores, schedule, standings and stats.',
    needs: 'A link, on a phone or a TV',
    href: livePageUrl,
  },
];

/** One round, in order. `where` is the program each picture is of. */
const round: { where: string; title: string; body: string; picture: PictureName; alt: string }[] = [
  {
    where: 'Scorer',
    title: 'The next game appears in the room',
    body: 'When you start a round in Director, each room gets its game with the teams, players and rules filled in.',
    picture: 'round-start',
    alt: 'Round 4 in Scorer, ready to start, with both teams and their players',
  },
  {
    where: 'Scorer',
    title: 'The scorekeeper scores each question',
    body: 'They select the points beside the player who buzzed. Scorer adds up the score.',
    picture: 'round-score',
    alt: 'Greenwood A leading Emerald 240 to 50 in Scorer, with buttons for each player’s points',
  },
  {
    where: 'Director',
    title: 'You see every room',
    body: 'Director shows the score and the current tossup in each room, and marks rooms that fall behind.',
    picture: 'round-watch',
    alt: 'Four rooms in Director. Room 3 has Greenwood A 240, Emerald 50, at 16 of 20 tossups',
  },
  {
    where: 'Director',
    title: 'Rooms can call you',
    body: 'The scorekeeper chooses what is wrong. They see when you are on your way.',
    picture: 'round-call',
    alt: 'Director showing that room 5 has the wrong packet, or that a team has heard it',
  },
  {
    where: 'Live',
    title: 'Teams and parents follow along',
    body: 'New scores reach Live within about 10 seconds.',
    picture: 'round-live',
    alt: 'The same game in Live: Greenwood A 240, Emerald 50, room 3, tossup 16',
  },
  {
    where: 'Director',
    title: 'The stats update',
    body: 'A finished game goes into the standings and player stats. Playoff games fill in when their teams are known.',
    picture: 'round-stats',
    alt: 'Pool A standings in Director, with Greenwood A first at 3 and 0',
  },
];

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

function PartSection() {
  return (
    <section className="about-section about-stack about-parts" aria-labelledby="parts-heading">
      <h2 id="parts-heading" className="visually-hidden">
        The three programs
      </h2>
      <div className="about-part-grid">
        {parts.map((part) => (
          <article key={part.name}>
            <h3>{part.name}</h3>
            <p>{part.body}</p>
            <p className="about-part-needs">{part.needs}</p>
            <a href={part.href}>About {part.name}</a>
          </article>
        ))}
      </div>
    </section>
  );
}

function RoundSection() {
  return (
    <section className="about-section about-stack about-round" aria-labelledby="round-heading">
      <div className="about-section-heading about-reveal">
        <h2 id="round-heading">How a round works</h2>
        <p>Round 4 of a made-up tournament, in all three programs.</p>
      </div>
      <ol className="about-round-steps">
        {round.map((step) => (
          <li key={step.title}>
            <Picture name={step.picture} alt={step.alt} />
            <p className="about-round-where">{step.where}</p>
            <h3>{step.title}</h3>
            <p>{step.body}</p>
          </li>
        ))}
      </ol>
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
        <section className="about-hero" aria-labelledby="about-title">
          <h1 id="about-title">Software for running quiz bowl tournaments</h1>
          <p className="about-hero-copy">
            QBSheet makes the schedule, keeps score in every room and publishes the results. It is free and
            open source.
          </p>
          <ActionLinks slug={slug} primary={download} secondary={scorer} />
        </section>

        <div className="about-together">
          <figure>
            <Picture
              name="director-run"
              alt="Director during round 4, with the score in each room and a call for help from room 5"
              first
            />
            <figcaption>Director</figcaption>
          </figure>
          <figure>
            <Picture name="scorer-game" alt="Scorer in room 3, with Greenwood A leading Emerald 240 to 50" />
            <figcaption>Scorer</figcaption>
          </figure>
          <figure>
            <Picture name="live-tv" alt="Live on a TV on a school wall, showing all six games in round 4" />
            <figcaption>Live</figcaption>
          </figure>
        </div>

        <PartSection />

        <RoundSection />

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
