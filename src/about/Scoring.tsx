/**
 * The page for Scorer, the scoresheet.
 *
 * It is at `about/scoring/`, which is where links already point.
 *
 * Rendered to static HTML at build time like every page here; see `aboutPrerenderPlugin` in
 * `vite.config.ts`.
 *
 * Powers, negs and bouncebacks are named as settings, because each comes from the tournament's own format.
 * The page may not say that a key or a button always means one of them. `ScoringPage.test.tsx` checks.
 */
import { ActionLinks, PageFooter, PageHeader, pageUrl } from './PageChrome';
import { Feature, Stage } from './Pictures';

const slug = 'scoring' as const;
const directorUrl = pageUrl(slug, 'director');

const recoveries = [
  { title: 'Undo and redo', body: 'Multiple steps, in either direction.' },
  {
    title: 'Earlier questions',
    body: 'Change the player, ruling or bonus on any question. The score recalculates and the edit is logged.',
  },
  {
    title: 'Substitutions',
    body: 'Recorded on the scoresheet. The tournament controls when they’re allowed.',
  },
  { title: 'Recovery', body: 'Every question is saved on the device. Reopen Scorer to resume.' },
];

function RecoverySection() {
  return (
    <div className="about-band">
      <section className="about-section about-assurances" aria-labelledby="corrections-heading">
        <div className="about-section-heading about-reveal">
          <h2 id="corrections-heading">Corrections and recovery</h2>
        </div>
        <div className="about-assurance-grid about-reveal">
          {recoveries.map((recovery) => (
            <article key={recovery.title}>
              <h3>{recovery.title}</h3>
              <p>{recovery.body}</p>
            </article>
          ))}
        </div>
      </section>
    </div>
  );
}

export default function Scoring() {
  return (
    <div className="about-page">
      <PageHeader slug={slug} />

      <main>
        <Stage
          id="scoring-title"
          scene="scorer"
          pictures={[
            {
              name: 'ipad-game',
              alt: 'Scorer on a tablet at tossup 17 of 20, with buttons for each player’s points and the latest questions beside them',
            },
            { name: 'phone-scorer', alt: 'Scorer on a phone, waiting for a bonus' },
          ]}
        >
          <div>
            <p className="about-kicker">QBSheet Scorer</p>
            <h1 id="scoring-title">A better way to keep score</h1>
          </div>
          <div>
            <p className="about-hero-copy">
              Tap or type each buzz, and the score and player stats keep up. Runs on any laptop, tablet or
              phone, even when the Wi-Fi drops.
            </p>
            <ActionLinks slug={slug} />
          </div>
        </Stage>

        <Feature
          id="rules"
          heading="Scoring rules"
          picture="scorer-bonus"
          alt="Scorer waiting for Greenwood A’s bonus, with buttons for 0, 10, 20 and 30"
        >
          <p>Rooms get the tournament’s rules. For standalone games, set your own.</p>
          <ul className="about-points">
            <li>Powers, negs and custom tossup values</li>
            <li>Bonuses, bouncebacks and lightning</li>
            <li>Overtime, timed rounds and lineup size</li>
            <li>Scoresheet or table layout</li>
          </ul>
        </Feature>

        <Feature
          id="room"
          heading="In a tournament room"
          picture="scorer-room"
          alt="Room 3 in Scorer before round 4, with both teams, a Start round 4 button and Get the director"
          flipped
        >
          <p>
            Scan the desk card or enter the room code at <code>qbsheet.com/join</code>. Games load from{' '}
            <a href={directorUrl}>QBSheet Director</a> each round.
          </p>
          <ul className="about-points">
            <li>Live scores and automatic result submission</li>
            <li>
              <strong>Get the director</strong> sends the reason and shows when they’re coming
            </li>
            <li>Switch devices mid-game from the last question Director received</li>
            <li>Offline scoring that syncs on reconnect</li>
          </ul>
        </Feature>

        <RecoverySection />

        <section className="about-section about-start" aria-labelledby="ways-heading">
          <div className="about-section-heading about-section-heading-narrow">
            <h2 id="ways-heading">Games and results</h2>
          </div>
          <dl className="about-definition-list">
            <div>
              <dt>New game</dt>
              <dd>Enter teams, players and rules for a practice or scrimmage.</dd>
            </div>
            <div>
              <dt>QBJ</dt>
              <dd>Open a game file. Scorer asks for anything missing.</dd>
            </div>
            <div>
              <dt>Practice</dt>
              <dd>A guided round and a keyboard drill.</dd>
            </div>
            <div>
              <dt>Results</dt>
              <dd>
                Submit to Director, or hand off by file, clipboard or QR code. Finished games stay on the
                device for at least a week.
              </dd>
            </div>
          </dl>
        </section>

        <section className="about-section about-keyboard" aria-labelledby="keyboard-heading">
          <div className="about-section-heading about-section-heading-narrow">
            <h2 id="keyboard-heading">Keyboard shortcuts</h2>
          </div>
          <dl className="about-definition-list">
            <div>
              <dt>Player</dt>
              <dd>
                <code>1</code> to <code>4</code> for the left team, <code>5</code> to <code>8</code> for the
                right.
              </dd>
            </div>
            <div>
              <dt>Ruling</dt>
              <dd>A second key, set by the scoring rules.</dd>
            </div>
            <div>
              <dt>No buzz</dt>
              <dd>
                <code>Space</code>
              </dd>
            </div>
            <div>
              <dt>Undo and redo</dt>
              <dd>
                <code>Ctrl/⌘ + Z</code> and <code>Ctrl/⌘ + Shift + Z</code>.
              </dd>
            </div>
          </dl>
        </section>

        <section className="about-final" aria-labelledby="scoring-cta-heading">
          <h2 id="scoring-cta-heading">Open Scorer</h2>
          <p>No install or account. There’s a practice game on the first screen.</p>
          <ActionLinks slug={slug} />
        </section>
      </main>

      <PageFooter slug={slug} />
    </div>
  );
}
