/**
 * The page for Scorer, the scoresheet.
 *
 * It is at `about/scoring/`, which is where links already point.
 *
 * Rendered to static HTML at build time like every page here; see `aboutPrerenderPlugin` in
 * `vite.config.ts`.
 *
 * It may not name a ruling. `KeyboardScoring` takes every action from the tournament's own format, so what a
 * second key means is up to that format. `ScoringPage.test.tsx` checks the words.
 */
import { ActionLinks, PageFooter, PageHeader, pageUrl } from './PageChrome';
import { Shot } from './Pictures';

const slug = 'scoring' as const;
const directorUrl = pageUrl(slug, 'director');

const stages = [
  {
    number: '01',
    name: 'Record the answer',
    idea: 'Who answered, and the result',
    detail:
      'Select the points beside the player, or press two keys: the player’s seat number, then the result. The choices come from the tournament’s scoring rules.',
  },
  {
    number: '02',
    name: 'Resolve the tossup',
    idea: 'The other team answers, or nobody does',
    detail: 'Scorer shows only the answers that the rules still allow.',
  },
  {
    number: '03',
    name: 'Score the bonus',
    idea: 'If the format uses bonuses',
    detail: 'Enter the total, or score it part by part.',
  },
];

const recoveries = [
  {
    title: 'Undo and redo',
    body: 'Undo takes back the last thing you entered. You can go back several steps, and forward again.',
  },
  {
    title: 'Earlier questions',
    body: 'Open any question to change who answered, what it was worth or the bonus. The score updates, and the change is recorded.',
  },
  {
    title: 'Substitutions',
    body: 'Substitutions are recorded on the scoresheet. The tournament sets when they are allowed.',
  },
  {
    title: 'Closed tabs and lost connections',
    body: 'Each question is saved on the device as it is scored. Open Scorer again to continue the game.',
  },
];

function LoopSection() {
  return (
    <section className="about-section about-flow" aria-labelledby="loop-heading">
      <div className="about-section-heading about-flow-heading about-reveal">
        <h2 id="loop-heading">Score a question</h2>
      </div>
      <ol className="about-stages">
        {stages.map((stage) => (
          <li key={stage.number}>
            <h3 className="about-stage-name">
              <span className="about-stage-number" aria-hidden="true">
                {stage.number}
              </span>
              {stage.name}
            </h3>
            <p className="about-stage-idea">{stage.idea}</p>
            <p className="about-stage-detail">{stage.detail}</p>
          </li>
        ))}
      </ol>
    </section>
  );
}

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
        <section className="about-hero" aria-labelledby="scoring-title">
          <p className="about-kicker">QBSheet Scorer</p>
          <h1 id="scoring-title">Keep score in a browser</h1>
          <p className="about-hero-copy">
            Scorer is a quiz bowl scoresheet for laptops, tablets and phones. It adds up the score, keeps
            player stats and saves every question on the device.
          </p>
          <ActionLinks slug={slug} />
        </section>

        <Shot
          name="scorer-game"
          alt="Scorer at tossup 17 of 20, with buttons for each player’s points and the latest questions beside them"
          caption="Room 3 of a made-up tournament."
          first
        />

        <LoopSection />

        <section className="about-section about-feature" aria-labelledby="rules-heading">
          <div className="about-section-heading about-reveal">
            <h2 id="rules-heading">Your scoring rules</h2>
            <p className="about-feature-body">
              Scorer uses the rules of the game you open. In a game you create, you set them yourself.
            </p>
            <ul className="about-points">
              <li>Tossup values and bonuses</li>
              <li>Number of players and substitutions</li>
              <li>Overtime and a clock</li>
              <li>A scoresheet or a table layout</li>
            </ul>
          </div>
          <Shot
            name="scorer-bonus"
            alt="Scorer waiting for Greenwood A’s bonus, with buttons for 0, 10, 20 and 30"
          />
        </section>

        <section className="about-section about-feature about-room" aria-labelledby="room-heading">
          <div className="about-section-heading about-reveal">
            <h2 id="room-heading">In a tournament room</h2>
            <p className="about-feature-body">
              For a tournament run with <a href={directorUrl}>QBSheet Director</a>, scan the room’s desk card
              or type its code at <code>qbsheet.com/join</code>. The room’s games are ready when each round
              starts.
            </p>
            <ul className="about-points">
              <li>The director sees the score during the game, and the result sends itself</li>
              <li>
                Press <strong>Get the director</strong>, choose what is wrong, and see when somebody is on the
                way
              </li>
              <li>If a device stops working, another one can continue from what Director received</li>
              <li>You can keep scoring if the connection drops. Scorer sends the game when it returns</li>
            </ul>
          </div>
          <Shot
            name="scorer-room"
            alt="Room 1 in Scorer before round 4, with both teams, a Start round 4 button and Get the director"
          />
        </section>

        <RecoverySection />

        <section className="about-section about-start" aria-labelledby="ways-heading">
          <div className="about-section-heading about-section-heading-narrow">
            <h2 id="ways-heading">Start and finish a game</h2>
          </div>
          <dl className="about-definition-list">
            <div>
              <dt>Create a game</dt>
              <dd>Enter the teams, players and rules for a practice, scrimmage or tryout.</dd>
            </div>
            <div>
              <dt>Open a file</dt>
              <dd>Open a QBJ file from the tournament. Scorer asks for anything the file leaves out.</dd>
            </div>
            <div>
              <dt>Practice</dt>
              <dd>
                A guided practice game goes through a full round, with a correction and a substitution. A
                separate drill covers the keyboard.
              </dd>
            </div>
            <div>
              <dt>Finish</dt>
              <dd>
                Check the completed scoresheet, then submit it. Without a connection, you can send the result
                as a file, copy it, or show it as a code for the director to scan. The game stays on the
                device, and you can download it again.
              </dd>
            </div>
          </dl>
        </section>

        <section className="about-section about-keyboard" aria-labelledby="keyboard-heading">
          <div className="about-section-heading about-section-heading-narrow">
            <h2 id="keyboard-heading">Keyboard shortcuts</h2>
            <p>Every action also has a button.</p>
          </div>
          <dl className="about-definition-list">
            <div>
              <dt>Seats</dt>
              <dd>
                <code>1</code> to <code>4</code> are the left team’s seats, and <code>5</code> to{' '}
                <code>8</code> are the right team’s. The numbers are beside the players.
              </dd>
            </div>
            <div>
              <dt>Results</dt>
              <dd>
                A second key records the result. Which keys work depends on the tournament’s scoring rules.
              </dd>
            </div>
            <div>
              <dt>No answer</dt>
              <dd>
                <code>Space</code> records a question that neither team answered.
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
          <p>There is nothing to install. The practice game is on the first screen.</p>
          <ActionLinks slug={slug} />
        </section>
      </main>

      <PageFooter slug={slug} />
    </div>
  );
}
