/**
 * Short answers to the questions the other pages do not have a natural place for.
 *
 * # Grouping
 *
 * Four groups, ordered by what most often blocks a decision: whether it runs on the hardware an event
 * already has, whether it scores that event's rules, where the game data goes, and what the licensing
 * and cost are. An answer that needs more than a few sentences links to the page written for it
 * rather than expanding here.
 *
 * # Answers are bounded by what this repository knows
 *
 * Where the answer depends on the browser or the deployment, the answer says so. Durable storage is
 * the clearest case: `GameDatabase` treats a restricted profile, private browsing and an exhausted
 * quota as ordinary states and reports when a store is not durable, so the answer is that QBSheet
 * reports it — not that it cannot happen. The device check the browser answer refers to is
 * `DeviceReadiness`.
 *
 * Nothing here describes how many events use QBSheet, what hardware they use, or how they host it.
 * None of that is knowable from this repository, and a marketing claim in a FAQ is still a claim.
 *
 * # Format neutrality
 *
 * The format answers restate `IScorekeeperFormat` and `IRoomProcedure`, both of which are a
 * tournament's own configuration rather than a fixed list. This page is under more pressure than any
 * other here to enumerate format names, and enumerating them is exactly what would narrow the answer.
 * `FaqPage.test.tsx` asserts their absence by name.
 */
import {
  ActionLinks,
  PageFooter,
  PageHeader,
  githubUrl,
  licenseUrl,
  pageUrl,
  qbjDocsUrl,
} from './PageChrome';
import type { ReactNode } from 'react';

const slug = 'faq' as const;

interface IQuestion {
  question: string;
  answer: ReactNode;
}

interface IGroup {
  id: string;
  heading: string;
  kicker: string;
  questions: IQuestion[];
}

const groups: IGroup[] = [
  {
    id: 'devices',
    kicker: 'Hardware',
    heading: 'Devices and browsers',
    questions: [
      {
        question: 'What has to be installed?',
        answer: (
          <>
            Scorer and Live run in a browser. You can also install Scorer from the browser as an app. Director
            is installed on the computer that runs the tournament.
          </>
        ),
      },
      {
        question: 'Does it work on Chromebooks, iPads, and phones?',
        answer: <>Yes. On a phone you scroll to see both teams. A physical keyboard is optional.</>,
      },
      {
        question: 'Which browsers are supported?',
        answer: (
          <>
            Current versions of Chrome, Edge, Safari, and Firefox. Scorer has a device check for storage, file
            downloads and offline use. Run it on each device before the tournament.
          </>
        ),
      },
      {
        question: 'Do rooms have to stay online?',
        answer: (
          <>
            No. Once a game is open, scoring does not require a network connection. A reload restores the game
            from the device, and a connected room sends what it has when the connection returns.
          </>
        ),
      },
    ],
  },
  {
    id: 'formats',
    kicker: 'Rules',
    heading: 'Formats and scoring',
    questions: [
      {
        question: 'Does it support our format?',
        answer: (
          <>
            Tossup values, bonuses, the number of players and overtime all come from the tournament’s scoring
            rules, so check those against your format. Relay rounds, games with three teams and individual
            events are not supported.
          </>
        ),
      },
      {
        question: 'Can rules differ between games?',
        answer: (
          <>
            Yes. Scoring rules belong to the game. Breaks, the clock and when lineups may change are set
            separately.
          </>
        ),
      },
      {
        question: 'How are protests recorded?',
        answer: (
          <>
            A room can mark a question as under protest and continue scoring. In a connected room the director
            sees who protested, which question and why.
          </>
        ),
      },
      {
        question: 'Can a scorekeeper correct an earlier question?',
        answer: (
          <>
            Yes, at any point in the round. The score updates.{' '}
            <a href={pageUrl(slug, 'scoring')}>About Scorer</a>.
          </>
        ),
      },
    ],
  },
  {
    id: 'tournaments',
    kicker: 'Tournaments',
    heading: 'Running a tournament',
    questions: [
      {
        question: 'Which part runs the tournament?',
        answer: (
          <>
            QBSheet Director. It has the teams, schedule, rooms, results and stats. Scorer keeps score in one
            room. <a href={pageUrl(slug, 'director')}>About Director</a>.
          </>
        ),
      },
      {
        question: 'What does Director run on?',
        answer: (
          <>
            One Mac, Windows or Linux computer. Rooms only need a browser. You can also let someone else run
            rounds from a phone.
          </>
        ),
      },
      {
        question: 'Can it use our YellowFruit or SQBS file?',
        answer: (
          <>
            Director imports teams from YellowFruit, SQBS, QBJ and CSV files, and opens a YellowFruit
            tournament that is already under way. It exports SQBS, QBJ and YellowFruit files.
          </>
        ),
      },
      {
        question: 'What if the venue has no internet?',
        answer: (
          <>
            Rooms can connect over the venue’s Wi-Fi. Without any connection, you can carry a result over as a
            file, scan it as a code or type it in.
          </>
        ),
      },
      {
        question: 'How do parents and teams follow along?',
        answer: (
          <>
            The director turns on Live and shares its link. It shows scores during games, the schedule,
            standings and stats, on a phone or a TV. <a href={pageUrl(slug, 'qblive')}>About Live</a>.
          </>
        ),
      },
    ],
  },
  {
    id: 'data',
    kicker: 'Data',
    heading: 'Files and storage',
    questions: [
      {
        question: 'What happens if the tab is closed during a game?',
        answer: (
          <>
            Open Scorer again and the game comes back. Each question is saved on the device as it is scored.
          </>
        ),
      },
      {
        question: 'What if the browser cannot store data?',
        answer: (
          <>
            Scorer tells you. A restricted profile, private browsing or a full disk can prevent it. You can
            keep scoring, but a closed tab would lose the game, so use another device or save a copy during
            the game.
          </>
        ),
      },
      {
        question: 'What format are results in?',
        answer: (
          <>
            QBJ, a file format that other quiz bowl software also uses. Older <code>.qbg</code> files can be
            read for compatibility. <a href={qbjDocsUrl}>Read the profile</a>.
          </>
        ),
      },
      {
        question: 'Where is game data sent?',
        answer: (
          <>
            Games are stored on the device that scored them. There are no accounts and no analytics. A
            connected room sends its game to the tournament’s own computer, sometimes through a mailbox this
            project runs, which cannot read it. If the director turns on Live, scores are public.{' '}
            <a href={pageUrl(slug, 'privacy')}>What is stored and transmitted</a>.
          </>
        ),
      },
    ],
  },
  {
    id: 'project',
    kicker: 'Project',
    heading: 'Licensing and support',
    questions: [
      {
        question: 'What does QBSheet cost?',
        answer: (
          <>
            Nothing. Director, Scorer and Live are free software under the GNU AGPL, version 3 or later. There
            is no paid tier and no per-room charge. <a href={licenseUrl}>Read the license</a>.
          </>
        ),
      },
      {
        question: 'Can we host our own copy?',
        answer: (
          <>
            Yes. Scorer builds into a folder of static files that any web host can serve.{' '}
            <a href={pageUrl(slug, 'self-host')}>Self-hosting guide</a>.
          </>
        ),
      },
      {
        question: 'How are problems reported?',
        answer: (
          <>
            Open an issue on GitHub. <a href={githubUrl}>The repository</a>.
          </>
        ),
      },
    ],
  },
];

/**
 * One group, as a definition list.
 *
 * The same `about-definition-list` the other pages use for term-and-explanation blocks, with the
 * columns removed by `about-faq-list`: a question is a sentence rather than a term, and a sentence in
 * a 120px column wraps to four lines beside a two-line answer.
 */
function QuestionGroup({ group }: { group: IGroup }) {
  return (
    <section className="about-section about-faq" aria-labelledby={`${group.id}-heading`}>
      <div className="about-section-heading about-section-heading-narrow about-reveal">
        <p className="about-kicker">{group.kicker}</p>
        <h2 id={`${group.id}-heading`}>{group.heading}</h2>
      </div>
      <dl className="about-definition-list about-faq-list">
        {group.questions.map((entry) => (
          <div key={entry.question}>
            <dt>{entry.question}</dt>
            <dd>{entry.answer}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

export default function Faq() {
  return (
    <div className="about-page">
      <PageHeader slug={slug} />

      <main>
        <section className="about-hero" aria-labelledby="faq-title">
          <h1 id="faq-title">Frequently asked questions</h1>
          <p className="about-hero-copy">Devices, scoring rules, tournaments, files and licensing.</p>
          <ActionLinks slug={slug} />
        </section>

        {groups.map((group) => (
          <QuestionGroup key={group.id} group={group} />
        ))}

        <section className="about-final" aria-labelledby="faq-cta-heading">
          <h2 id="faq-cta-heading">Open Scorer</h2>
          <p>The guided practice game runs in the browser and does not require a tournament.</p>
          <ActionLinks slug={slug} />
        </section>
      </main>

      <PageFooter slug={slug} />
    </div>
  );
}
