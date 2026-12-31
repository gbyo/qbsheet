/**
 * The page for QBSheet Director, the desktop application that runs a tournament.
 *
 * Rendered to static HTML at build time like every page here; see `aboutPrerenderPlugin` in
 * `vite.config.ts`. Everything it says is in `docs/director-v2/SPEC.md` and works today. That includes
 * what Director does not do: it is not signed, it does not update itself, and three kinds of round are
 * not supported.
 */
import { ActionLinks, PageFooter, PageHeader, githubUrl, pageUrl, releasesUrl } from './PageChrome';
import { Feature, Phones, Stage, type PictureName } from './Pictures';

const slug = 'director' as const;

const download = { href: releasesUrl, label: 'Download Director', external: true } as const;
const repository = { href: githubUrl, label: 'View on GitHub', external: true } as const;

/** What a tournament needs before the first round, during it, and after the last one. */
const features: {
  id: string;
  heading: string;
  body: string;
  points: string[];
  picture: PictureName;
  alt: string;
}[] = [
  {
    id: 'setup',
    heading: 'Formats and scheduling',
    body: 'Enter your rooms and rounds, then pick from the formats that fit the field or build one.',
    points: [
      'Round robins, pools, cards, Swiss, single and double elimination',
      'Carryover, tiered rebracketing, wildcards and superplayoffs',
      'One-game, advantaged and play-in finals',
      'Divisions, byes, breaks and packet assignments',
    ],
    picture: 'director-format',
    alt: 'Choosing a format in Director: two pools of six with playoffs, next to other formats that fit six rooms and ten rounds',
  },
  {
    id: 'rooms',
    heading: 'Rooms',
    body: 'Rooms scan a code once and get their schedule for the day. Scores update every tossup, and results submit from the room.',
    points: [
      'Automatic: any internet connection, end-to-end encrypted',
      'This Wi-Fi only: no internet needed',
      'Room links: results come back as files, a Google Form or QR codes',
      'Paper: printed scoresheets and manual entry',
    ],
    picture: 'director-rooms',
    alt: 'Director’s Rooms screen, comparing Automatic, This Wi-Fi only and Room links',
  },
  {
    id: 'stats',
    heading: 'Stats',
    body: 'Standings, individuals, scoreboard, team and player detail, round report and head-to-head, for prelims, playoffs or combined.',
    points: [
      'HTML, SQBS, QBJ and YellowFruit export',
      'Packet, highlight and award reports',
      'Name corrections apply to finished games',
    ],
    picture: 'director-stats',
    alt: 'Standings in Director for two pools, with points per game, powers, tens, negs and points per bonus',
  },
];

/** What changes a schedule or a result, and what Director does about it. */
const changes = [
  {
    title: 'Late and dropped teams',
    body: 'Put a late team in a dropped team’s place or against a bye. Missed rounds aren’t losses.',
  },
  {
    title: 'Protests',
    body: 'Logged with the question and reason. Places aren’t final until they’re resolved.',
  },
  { title: 'Packets', body: 'Tracks what each game read. If a room opens the wrong one, assign a backup.' },
  { title: 'Tiebreakers', body: 'Set the criteria and their order, tiebreaker games included.' },
  { title: 'Timing', body: 'Flags rooms running behind and shows when the next round can start.' },
  {
    title: 'Backups',
    body: 'Saved every round, with copies to USB or a synced folder. Rooms keep scoring if Director goes down.',
  },
];

function FeatureSections() {
  return features.map((feature, index) => (
    <Feature
      key={feature.id}
      id={feature.id}
      heading={feature.heading}
      picture={feature.picture}
      alt={feature.alt}
      flipped={index % 2 === 1}
    >
      <p>{feature.body}</p>
      <ul className="about-points">
        {feature.points.map((point) => (
          <li key={point}>{point}</li>
        ))}
      </ul>
    </Feature>
  ));
}

function PhoneSection() {
  return (
    <section className="about-section about-feature is-phones" aria-labelledby="phones-heading">
      <div className="about-section-heading about-reveal">
        <h2 id="phones-heading">Directing from a phone</h2>
        <p>Give someone control of rounds, or a staff code limited to the jobs you pick.</p>
        <ul className="about-points">
          <li>Check-in, room calls, buzzers, scorekeeping and paper entry</li>
          <li>Messages to a room, all rooms or Live</li>
          <li>Staff assignments, equipment, fees and a checklist</li>
        </ul>
      </div>
      <Phones
        label="Director on a phone"
        phones={[
          {
            name: 'phone-director',
            title: 'Run',
            body: 'Rounds, scores and room calls.',
            alt: 'Running round 4 from a phone, with each room’s score and current tossup',
          },
          {
            name: 'phone-staff',
            title: 'Check in',
            body: 'Teams and staff.',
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
        <h2 id="install-heading">Requirements</h2>
      </div>
      <dl className="about-definition-list">
        <div>
          <dt>Director</dt>
          <dd>
            Mac, Windows or Linux. Windows needs no admin rights and has a portable version. iPads and
            Chromebooks can score and direct, but can’t host.
          </dd>
        </div>
        <div>
          <dt>Rooms</dt>
          <dd>Any device with a current browser.</dd>
        </div>
        <div>
          <dt>Unsigned</dt>
          <dd>Expect an OS warning on first launch. There’s no auto-update.</dd>
        </div>
        <div>
          <dt>Import</dt>
          <dd>
            Teams from YellowFruit, SQBS or QBJ files or a pasted list, or a YellowFruit tournament in
            progress.
          </dd>
        </div>
        <div>
          <dt>Unsupported</dt>
          <dd>Relay rounds, three-team games and individual events.</dd>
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
        <Stage
          id="director-title"
          scene="director"
          pictures={[
            {
              name: 'mac-run',
              alt: 'Director on a laptop during round 4: the score and current tossup in each room, and a call from room 5 about a wrong packet',
            },
            { name: 'phone-director', alt: 'The same round on the phone of somebody directing' },
          ]}
        >
          <div>
            <p className="about-kicker">QBSheet Director</p>
            <h1 id="director-title">Your control room on one laptop</h1>
          </div>
          <div>
            <p className="about-hero-copy">
              Schedule the field, watch every room’s score, rebracket and publish stats. Free for Mac, Windows
              and Linux.
            </p>
            <ActionLinks slug={slug} primary={download} secondary={repository} />
          </div>
        </Stage>

        <FeatureSections />

        <PhoneSection />

        <ChangeSection />

        <InstallSection />

        <section className="about-final" aria-labelledby="director-cta-heading">
          <h2 id="director-cta-heading">Download Director</h2>
          <p>
            Rooms use <a href={pageUrl(slug, 'scoring')}>Scorer</a>. Spectators use{' '}
            <a href={pageUrl(slug, 'qblive')}>Live</a>.
          </p>
          <ActionLinks slug={slug} primary={download} secondary={repository} />
        </section>
      </main>

      <PageFooter slug={slug} />
    </div>
  );
}
