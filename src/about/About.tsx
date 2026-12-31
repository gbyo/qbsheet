/**
 * The public product page.
 *
 * # This component never runs in a browser
 *
 * It is rendered to static HTML at build time by `aboutPrerenderPlugin` in `vite.config.ts`, and the
 * deployed page ships that HTML with no React behind it. So it holds no state, no effects and no
 * event handlers: everything interactive about this page is a link, and the one piece of behaviour —
 * the scroll reveals — is thirty lines of `reveal.ts` that finds its targets by class name.
 *
 * Keeping it a React component anyway is worth it for one reason. The wordmark, the type scale, the
 * tokens and the button are the scorer's, and a hand-written HTML file would be a second copy of all
 * of them that nothing keeps in step. Rendering the real component means the page cannot drift from
 * the application it is advertising, and it means the copy below is unit-testable.
 *
 * # Written for the person deciding whether to use it
 *
 * The reader this page is composed for is a tournament director deciding whether sixteen rooms can be
 * asked to use it, or a scorekeeper deciding whether it fits a practice table. So the middle of the page
 * is the scoring workflow in the order the scorekeeper meets it: start with a game, score it, finish
 * with a result. Start deliberately covers all three ways in: open a QBJ assignment, join a
 * tournament room, or create a game yourself. That is one sequence rather than a feature list, and
 * it is laid out as one — three stages on a rule — because a reader looking at a grid of capabilities
 * still has to work out which of them happen in what order.
 *
 * What follows it is the set of properties that decision actually turns on, and it is a section of its
 * own rather than a fourth stage of the sequence.
 *
 * # No claim here is aspirational
 *
 * Every sentence below describes behaviour this repository implements today, and the ones that name a
 * format name it as narrowly as the code does. Nothing on this page may assume powers, negs, a bonus
 * shape, a roster size, or a substitution model, because `IScorekeeperFormat` assumes none of them and
 * a tournament whose format the copy quietly excluded is a tournament that reads this page and leaves.
 */
import directorImage from '../assets/about-director-run.webp';
import liveImage from '../assets/about-live-tv.webp';
import productImage from '../assets/about-qbsheet-practice.webp';
import { ActionLinks, PageFooter, PageHeader, githubUrl, pageUrl, qbjDocsUrl } from './PageChrome';

const slug = '' as const;

/** Relative, because this page does not know what directory the deployment put it in. */
const selfHostUrl = pageUrl(slug, 'self-host');
const directorUrl = pageUrl(slug, 'director');
const livePageUrl = pageUrl(slug, 'qblive');

/**
 * The three stages of a game, in the order the scorekeeper meets them.
 *
 * `detail` is deliberately conditional where the implementation is. A game may come from a QBJ
 * assignment, tournament control, or manual setup, and QBSheet asks for the rest (`RosterSetup`,
 * `ScoringRulesSetup`) when needed. The copy names all three ways in without promising that an
 * assignment contains fields a generic QBJ may not have. Tournament control is one path, never a
 * requirement, and a finished result remains useful without it.
 */
const stages = [
  {
    number: '01',
    name: 'Start',
    idea: 'Start with a game.',
    detail:
      'Open a QBJ assignment, join a tournament room, or create a game yourself for practice, scrimmages, and tryouts. QBSheet asks for the teams, players, and scoring rules it still needs.',
  },
  {
    number: '02',
    name: 'Score',
    idea: 'Score the game.',
    detail:
      'Tap the points next to the player who buzzed, or use the keyboard. QBSheet adds up the score and keeps player stats. Any earlier question can be corrected.',
  },
  {
    number: '03',
    name: 'Finish',
    idea: 'Keep the finished result.',
    detail:
      'When the game is over, QBSheet keeps the result on the device. Connected games can be sent back to tournament control; any game can be downloaded as QBJ.',
  },
];

/** The four things a director asks about a scoresheet before putting it in sixteen rooms. */
const assurances = [
  {
    title: 'No internet required',
    body: 'Once a game is open, scoring keeps working without a connection. Reloading the page brings the game back.',
  },
  {
    title: 'Less setup at the table',
    body: 'If the game file already has the teams, players and rules, the scorekeeper does not enter them again.',
  },
  {
    title: 'Any scoring rules',
    body: 'Set the tossup values, bonuses, number of players, substitutions and overtime your tournament uses.',
  },
  {
    title: 'Saved after every question',
    body: 'Each question is saved on the device as it is scored. Finished games stay there for days and can be downloaded again.',
  },
];

/**
 * The workflow, which is the one sequence on the page.
 *
 * The rule above each stage is drawn before that stage's words appear, and the three are sequenced, so
 * the section is read left to right once rather than landing all at once. It is the only place here
 * where the motion carries an idea — direction — and it is still under 700ms. `about.css` owns the
 * timing; `reveal.ts` only decides when it starts.
 */
function WorkflowStages() {
  return (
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
  );
}

/** The workflow, and nothing else. It ends where the three stages end. */
function WorkflowSection() {
  return (
    <section className="about-section about-flow" aria-labelledby="scoring-heading">
      <div className="about-section-heading about-flow-heading about-reveal">
        <h2 id="scoring-heading">Scoring a game</h2>
      </div>
      <WorkflowStages />
    </section>
  );
}

/**
 * The four things a director asks, on their own.
 *
 * These used to sit under the workflow, and sharing a section with it made both harder to read: a
 * sequence and a set of properties are different kinds of thing, and a reader arriving at a ruled grid
 * immediately below three numbered stages has to work out that the grid is not a fourth stage. So they
 * are a section, and the tint is what says so before anybody reads a word of them.
 *
 * No rules between them either. They are four independent claims with nothing to compare across, and a
 * table grid on a set like that is a border doing the work whitespace already did.
 */
function AssuranceSection() {
  return (
    <div className="about-band">
      <section className="about-section about-assurances" aria-labelledby="tournament-day-heading">
        <div className="about-section-heading about-reveal">
          <h2 id="tournament-day-heading">At a tournament</h2>
        </div>
        <div className="about-assurance-grid about-reveal">
          {assurances.map((assurance) => (
            <article key={assurance.title}>
              <h3>{assurance.title}</h3>
              <p>{assurance.body}</p>
            </article>
          ))}
        </div>
      </section>
    </div>
  );
}

/**
 * The two programs beside the scoresheet, each with its picture and a link to its own page.
 *
 * The reader who has got this far is often the person who would need all three: somebody choosing a
 * scoresheet for sixteen rooms also has to run those rooms and put the standings where people can see
 * them. This page is still about the scoresheet, so it says one thing about each and links to the rest.
 */
function FamilySection() {
  return (
    <section className="about-section about-screens about-family" aria-labelledby="family-heading">
      <div className="about-section-heading about-flow-heading about-reveal">
        <h2 id="family-heading">Running the whole tournament?</h2>
        <p>The scoresheet works by itself. These two work with it, and they are also free.</p>
      </div>
      <div className="about-products">
        <article>
          <a href={directorUrl} tabIndex={-1} aria-hidden="true">
            <img src={directorImage} width="2000" height="1250" alt="" loading="lazy" decoding="async" />
          </a>
          <h3>QBSheet Director</h3>
          <p>
            Makes the schedule, collects scores from the rooms and keeps the stats. For Mac, Windows and
            Linux. <a href={directorUrl}>About Director</a>
          </p>
        </article>
        <article>
          <a href={livePageUrl} tabIndex={-1} aria-hidden="true">
            <img src={liveImage} width="2200" height="1240" alt="" loading="lazy" decoding="async" />
          </a>
          <h3>QBSheet Live</h3>
          <p>
            A public page with scores, standings and stats, for phones and TVs.{' '}
            <a href={livePageUrl}>About QBSheet Live</a>
          </p>
        </article>
      </div>
    </section>
  );
}

export default function About() {
  return (
    <div className="about-page">
      <PageHeader slug={slug} />

      <main>
        <section className="about-hero" aria-labelledby="about-title">
          <h1 id="about-title">The simpler way to keep score.</h1>
          <p className="about-hero-copy">
            QBSheet is a free quiz bowl scoresheet that runs in a browser. It works offline, and it can use
            your tournament’s own scoring rules.
          </p>
          <ActionLinks slug={slug} />
        </section>

        <figure className="about-product-visual">
          <img
            src={productImage}
            width="2200"
            height="1430"
            alt="QBSheet scoring a tied practice game between Ninety Six and Greenwood"
            /* This page's largest paint, and in the served HTML before any script runs. */
            fetchPriority="high"
          />
          <figcaption>The real QBSheet scoring interface, shown during a guided practice game.</figcaption>
        </figure>

        <WorkflowSection />

        <AssuranceSection />

        <FamilySection />

        <section className="about-section about-open" aria-labelledby="open-heading">
          <div className="about-section-heading about-section-heading-narrow">
            <h2 id="open-heading">Open files and open source</h2>
            <p>You can move games between QBSheet and other quiz bowl software.</p>
          </div>
          <dl className="about-definition-list">
            <div>
              <dt>QBJ</dt>
              <dd>
                The file format for games and results. <a href={qbjDocsUrl}>Read the QBJ documentation</a>.
              </dd>
            </div>
            <div>
              <dt>Open source</dt>
              <dd>
                QBSheet is licensed under the GNU AGPL. <a href={githubUrl}>View the source on GitHub</a>.
              </dd>
            </div>
            <div>
              <dt>Self-hosting</dt>
              <dd>
                Run your own copy on any static host. <a href={selfHostUrl}>Read the self-hosting guide</a>.
              </dd>
            </div>
          </dl>
        </section>

        <section className="about-final" aria-labelledby="ready-heading">
          <h2 id="ready-heading">Ready to score?</h2>
          <p>Create a game, open a game file, or join your tournament.</p>
          <ActionLinks slug={slug} />
        </section>
      </main>

      <PageFooter slug={slug} />
    </div>
  );
}
