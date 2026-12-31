/**
 * The page for QBSheet Director, the desktop application that runs a tournament.
 *
 * Rendered to static HTML at build time like every page here; see `aboutPrerenderPlugin` in
 * `vite.config.ts`. Everything it says is in `docs/director-v2/SPEC.md` and works today. That includes
 * what Director does not do: it is not signed, it does not update itself, and three kinds of round are
 * not supported.
 */
import type { ReactNode } from 'react';
import { ActionLinks, PageFooter, PageHeader, githubUrl, pageUrl, releasesUrl } from './PageChrome';
import { Phones, Shot, type PictureName } from './Pictures';

const slug = 'director' as const;

const download = { href: releasesUrl, label: 'Download Director', external: true } as const;
const repository = { href: githubUrl, label: 'View on GitHub', external: true } as const;

/** What a tournament needs before the first round, during it, and after the last one. */
const features: {
  id: string;
  heading: string;
  body: ReactNode;
  points: string[];
  picture: PictureName;
  alt: string;
}[] = [
  {
    id: 'setup',
    heading: 'Teams, format and schedule',
    body: 'Paste your teams, enter how many rooms and rounds you have, and choose a format that fits. Director makes the schedule and fills in playoff games as results arrive.',
    points: [
      'Round robins, pools, playoff brackets, single and double elimination, Swiss, and advantaged finals',
      'Separate divisions in one tournament',
      'Tossup values, bonuses, lightning rounds and other parts set to your rules',
      'Start times, lunch and packets on the schedule',
    ],
    picture: 'director-format',
    alt: 'Choosing a format in Director: two pools of six with playoffs, next to other formats that fit six rooms and ten rounds',
  },
  {
    id: 'rooms',
    heading: 'Scoring in the rooms',
    body: 'Print a desk card for each room. The scorekeeper scans it once with a phone, tablet or laptop, and Scorer opens with that room’s games for the day. You see each score during the game, and results arrive by themselves.',
    points: [
      'Automatic: over any Wi-Fi or mobile data, encrypted between the room and Director',
      'This Wi-Fi only: works at a venue with no internet',
      'Room links: send each room a link, and get results back as files, a Google Form or codes to scan',
      'Paper: print scoresheets, then type in the scores and stats',
    ],
    picture: 'director-rooms',
    alt: 'Director’s Rooms screen, comparing Automatic, This Wi-Fi only and Room links',
  },
  {
    id: 'stats',
    heading: 'Stats and exports',
    body: 'Standings, individuals, scoreboard, team and player detail, round report, head to head, packets, highlights and awards. They update after every game. You can print them or export web pages, SQBS and QBJ files.',
    points: [
      'Prelims, playoffs and all games, each with its own reports',
      'Fixing a player’s name also fixes their finished games',
      'Save the tournament as a YellowFruit file',
    ],
    picture: 'director-stats',
    alt: 'Standings in Director for two pools, with points per game, powers, tens, negs and points per bonus',
  },
];

/** What Director does with the things that change a schedule or a result. */
const changes = [
  {
    title: 'Late teams',
    body: 'Give them the place of a team that left, or a game against a team with a bye. Rounds they missed do not count as losses.',
  },
  {
    title: 'Protests',
    body: 'See who protested, which question and why. You can count the game for now. Places are not final until you settle the protest.',
  },
  {
    title: 'Packets',
    body: 'Director records which packet each game read. If a room opens the wrong one, choose a backup.',
  },
  {
    title: 'Ties',
    body: 'Choose the tiebreakers and their order. A tiebreaker game can be one of them.',
  },
  {
    title: 'Start times',
    body: 'Director marks rooms that are behind and shows when the next round can start.',
  },
  {
    title: 'Backups',
    body: 'Director saves each round on the computer, and can copy it to a USB stick or an online folder. Rooms keep scoring if the computer stops.',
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
      <Shot name={feature.picture} alt={feature.alt} />
    </section>
  ));
}

function PhoneSection() {
  return (
    <section className="about-section about-feature" aria-labelledby="phones-heading">
      <div className="about-section-heading about-reveal">
        <h2 id="phones-heading">Directing from a phone</h2>
        <p className="about-feature-body">
          You can let someone else run rounds from a phone. Helpers scan a staff code to check in teams,
          answer rooms, move buzzers, score a room or type in paper scores. You choose which jobs to allow.
        </p>
        <ul className="about-points">
          <li>Rooms can call the director and say what is wrong</li>
          <li>Messages to one room, every room or everyone on Live</li>
          <li>Staff assignments, equipment, check-in, fees and a checklist for the day</li>
        </ul>
      </div>
      <Phones
        label="Director on a phone"
        phones={[
          {
            name: 'director-phone',
            title: 'Run',
            body: 'The same rounds, scores and calls as on the laptop.',
            alt: 'Running round 4 from a phone, with each room’s score and current tossup',
          },
          {
            name: 'staff-phone',
            title: 'Check in',
            body: 'One of the jobs a helper can do.',
            alt: 'A helper checking in teams on a phone, with 7 of 12 teams here',
          },
        ]}
      />
    </section>
  );
}

function ChangeSection() {
  return (
    <div className="about-band">
      <section className="about-section about-assurances" aria-labelledby="changes-heading">
        <div className="about-section-heading about-reveal">
          <h2 id="changes-heading">During the tournament</h2>
        </div>
        <div className="about-assurance-grid about-reveal">
          {changes.map((change) => (
            <article key={change.title}>
              <h3>{change.title}</h3>
              <p>{change.body}</p>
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
        <p>You need one computer for the tournament, and a device with a browser for each room.</p>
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
            Director is not signed, so your computer warns you the first time you open it. It does not update
            itself. Check for a new version before a tournament.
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
          <h1 id="director-title">Run your tournament from one computer</h1>
          <p className="about-hero-copy">
            Director is quiz bowl tournament software for Mac, Windows and Linux. It makes the schedule,
            collects scores from every room and keeps the stats. It is free.
          </p>
          <ActionLinks slug={slug} primary={download} secondary={repository} />
        </section>

        <Shot
          name="director-run"
          alt="Director during round 4: the score and current tossup in each room, and a call from room 5 about a wrong packet"
          caption="Round 4 of a made-up tournament."
          first
        />

        <FeatureSections />

        <PhoneSection />

        <ChangeSection />

        <InstallSection />

        <section className="about-final" aria-labelledby="director-cta-heading">
          <h2 id="director-cta-heading">Download Director</h2>
          <p>
            Rooms keep score in <a href={pageUrl(slug, 'scoring')}>Scorer</a>. Teams and parents can follow on{' '}
            <a href={pageUrl(slug, 'qblive')}>Live</a>.
          </p>
          <ActionLinks slug={slug} primary={download} secondary={repository} />
        </section>
      </main>

      <PageFooter slug={slug} />
    </div>
  );
}
