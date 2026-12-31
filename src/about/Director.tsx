/**
 * The page for QBSheet Director, the desktop application that runs a tournament.
 *
 * Rendered to static HTML at build time like every page here; see `aboutPrerenderPlugin` in
 * `vite.config.ts`. Everything it says is in `docs/director-v2/SPEC.md` and works today. That includes
 * what Director does not do: it is not signed, it does not update itself, and three kinds of round are
 * not supported.
 */
import type { ReactNode } from 'react';
import checkIn from '../assets/about-director-phone-check-in.webp';
import directing from '../assets/about-director-phone-directing.webp';
import formatImage from '../assets/about-director-format.webp';
import roomsImage from '../assets/about-director-rooms.webp';
import runImage from '../assets/about-director-run.webp';
import statsImage from '../assets/about-director-stats.webp';
import { ActionLinks, PageFooter, PageHeader, githubUrl, pageUrl, releasesUrl } from './PageChrome';
import { Phones, Shot, type IPicture } from './Pictures';

const slug = 'director' as const;

const download = { href: releasesUrl, label: 'Download Director', external: true } as const;
const repository = { href: githubUrl, label: 'View on GitHub', external: true } as const;

const run: IPicture = {
  src: runImage,
  width: 2000,
  height: 1250,
  alt: 'QBSheet Director during round 4: live scores and the current tossup for each room, and a room asking for help with a wrong packet',
};

/** What a tournament needs before the first round, during it, and after the last one. */
const features: { id: string; heading: string; body: ReactNode; points: string[]; picture: IPicture }[] = [
  {
    id: 'setup',
    heading: 'Teams, format and schedule',
    body: 'Paste your teams, enter how many rooms and rounds you have, and pick a format from the ones that fit. Director makes the schedule. Playoff games fill in as results arrive.',
    points: [
      'Round robins, pools, playoff brackets, single and double elimination, Swiss, and advantaged finals',
      'Separate divisions in one tournament',
      'Tossup values, bonuses, lightning rounds and other parts set to your rules',
      'Start times, lunch and packets on the schedule',
    ],
    picture: {
      src: formatImage,
      width: 2000,
      height: 1250,
      alt: 'Choosing a format in Director: two pools of six with playoffs, next to other formats that fit six rooms and ten rounds',
    },
  },
  {
    id: 'rooms',
    heading: 'Scoring in the rooms',
    body: 'Print a desk card for each room. The scorekeeper scans it once with a phone, tablet or laptop and gets that room’s games for the whole day. You see scores during each game, and results arrive by themselves.',
    points: [
      'Automatic: over any Wi-Fi or mobile data, encrypted between the room and Director',
      'This Wi-Fi only: works at a venue with no internet',
      'Room links: send each room a link, and get results back as files, a Google Form or codes to scan',
      'Paper: print scoresheets, then type in the scores and stats',
    ],
    picture: {
      src: roomsImage,
      width: 2000,
      height: 1250,
      alt: 'Director’s Rooms screen, comparing Automatic, This Wi-Fi only and Room links',
    },
  },
  {
    id: 'stats',
    heading: 'Stats and exports',
    body: 'Standings, individuals, scoreboard, team and player detail, round report, head to head, packets, highlights and awards. They update after every game, and you can print them or export web pages, SQBS and QBJ files.',
    points: [
      'Prelims, playoffs and all games, each with its own reports',
      'Fixing a player’s name also fixes their finished games',
      'Save the tournament as a YellowFruit file',
    ],
    picture: {
      src: statsImage,
      width: 2000,
      height: 1250,
      alt: 'Standings in Director for two pools, with points per game, powers, tens, negs and points per bonus',
    },
  },
];

/** The things that go wrong at a tournament, and what Director does about each. */
const problems = [
  {
    title: 'A team is late',
    body: 'They take the place of a team that left, or play whoever has a bye. Rounds they missed do not count as losses.',
  },
  {
    title: 'A team protests',
    body: 'Director shows who protested, which question and why. The game can count for now, and places are not final until the protest is settled.',
  },
  {
    title: 'A room reads the wrong packet',
    body: 'Director keeps track of what each game has read and offers a backup to read instead.',
  },
  {
    title: 'Two teams are tied',
    body: 'You choose the tiebreakers and their order, including a tiebreaker game.',
  },
  {
    title: 'A round runs long',
    body: 'Director marks the rooms that are behind and works out when the next round can start.',
  },
  {
    title: 'The laptop has a problem',
    body: 'Rooms keep scoring without it. Director can copy every round to a USB stick or an online folder, so you can open the tournament on another computer.',
  },
];

function FeatureSections() {
  return features.map((feature) => (
    <section
      key={feature.id}
      className="about-section about-feature"
      aria-labelledby={`${feature.id}-heading`}
    >
      <div className="about-section-heading about-reveal">
        <h2 id={`${feature.id}-heading`}>{feature.heading}</h2>
        <p className="about-feature-body">{feature.body}</p>
        <ul className="about-points">
          {feature.points.map((point) => (
            <li key={point}>{point}</li>
          ))}
        </ul>
      </div>
      <Shot picture={feature.picture} />
    </section>
  ));
}

function PhoneSection() {
  return (
    <section className="about-section about-feature" aria-labelledby="phones-heading">
      <div className="about-section-heading about-reveal">
        <h2 id="phones-heading">Directing from a phone</h2>
        <p className="about-feature-body">
          Someone you choose can run rounds from their phone while the laptop stays at the control table.
          Helpers scan a staff code to check in teams, answer rooms, move buzzers, score a room or type in
          paper scores. You decide which of those each phone can do.
        </p>
        <ul className="about-points">
          <li>Rooms can call the director and say what is wrong</li>
          <li>Messages to one room, every room or everyone following on QBSheet Live</li>
          <li>Staff assignments, equipment, check-in, fees and a checklist for the day</li>
        </ul>
      </div>
      <Phones
        label="Director on a phone"
        phones={[
          {
            name: 'Run',
            body: 'The same rounds, scores and calls as on the laptop.',
            picture: {
              src: directing,
              width: 780,
              height: 1560,
              alt: 'Running round 4 from a phone, with each room’s score and current tossup',
            },
          },
          {
            name: 'Check in',
            body: 'One of the jobs a helper can do.',
            picture: {
              src: checkIn,
              width: 780,
              height: 1560,
              alt: 'A helper checking in teams on a phone, with 7 of 12 teams here',
            },
          },
        ]}
      />
    </section>
  );
}

function ProblemSection() {
  return (
    <div className="about-band">
      <section className="about-section about-assurances" aria-labelledby="problems-heading">
        <div className="about-section-heading about-reveal">
          <h2 id="problems-heading">Problems during the day</h2>
        </div>
        <div className="about-assurance-grid about-reveal">
          {problems.map((problem) => (
            <article key={problem.title}>
              <h3>{problem.title}</h3>
              <p>{problem.body}</p>
            </article>
          ))}
        </div>
      </section>
    </div>
  );
}

function InstallSection() {
  return (
    <section className="about-section about-install" aria-labelledby="install-heading">
      <div className="about-section-heading about-section-heading-narrow">
        <h2 id="install-heading">What you need</h2>
        <p>One computer for the tournament, and a device with a browser for each room.</p>
      </div>
      <dl className="about-definition-list">
        <div>
          <dt>Computer</dt>
          <dd>
            Mac, Windows or Linux. On Windows it installs without an administrator, or runs from a folder
            without installing. Chromebooks and iPads can keep score and direct, but cannot run the
            tournament.
          </dd>
        </div>
        <div>
          <dt>First opening</dt>
          <dd>
            Director is not signed yet, so your computer will warn you the first time you open it. It does not
            update itself, so check for a new version before a tournament.
          </dd>
        </div>
        <div>
          <dt>Your files</dt>
          <dd>
            Teams can come from YellowFruit, SQBS, QBJ or CSV files. A tournament already under way in
            YellowFruit can be opened and finished in Director.
          </dd>
        </div>
        <div>
          <dt>Not supported</dt>
          <dd>Relay rounds, games with three teams, and individual events.</dd>
        </div>
        <div>
          <dt>Cost</dt>
          <dd>
            Free and open source. <a href={githubUrl}>View the source on GitHub</a>.
          </dd>
        </div>
      </dl>
    </section>
  );
}

export default function Director() {
  return (
    <div className="about-page">
      <PageHeader slug={slug} />

      <main>
        <section className="about-hero" aria-labelledby="director-title">
          <p className="about-kicker">QBSheet Director</p>
          <h1 id="director-title">Run your quiz bowl tournament.</h1>
          <p className="about-hero-copy">
            Director makes the schedule, collects scores from every room and keeps the stats. It is free and
            runs on Mac, Windows and Linux.
          </p>
          <ActionLinks slug={slug} primary={download} secondary={repository} />
        </section>

        <Shot picture={run} caption="Round 4 of a made-up tournament. Room 5 has asked for help." first />

        <FeatureSections />

        <PhoneSection />

        <ProblemSection />

        <InstallSection />

        <section className="about-final" aria-labelledby="director-cta-heading">
          <h2 id="director-cta-heading">Download Director</h2>
          <p>
            Rooms score with <a href={pageUrl(slug, 'scoring')}>QBSheet</a>. Teams and parents can follow on{' '}
            <a href={pageUrl(slug, 'qblive')}>QBSheet Live</a>.
          </p>
          <ActionLinks slug={slug} primary={download} secondary={repository} />
        </section>
      </main>

      <PageFooter slug={slug} />
    </div>
  );
}
