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
            Nothing. QBSheet runs in a browser. It can also be installed from the browser as an app, which is
            useful on a device that will be scoring all day, but this is optional.
          </>
        ),
      },
      {
        question: 'Does it work on Chromebooks, iPads, and phones?',
        answer: (
          <>
            Yes. The scoresheet is dense on a phone-sized screen. A physical keyboard makes scoring faster but
            is not required.
          </>
        ),
      },
      {
        question: 'Which browsers are supported?',
        answer: (
          <>
            Current versions of Chrome, Edge, Safari, and Firefox. QBSheet includes a device check that tests
            local storage, file downloads, and service-worker registration on the device that will be used, so
            a room can be verified before the tournament.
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
        question: 'Does QBSheet support our format?',
        answer: (
          <>
            QBSheet defines no format of its own. Tossup values, the available outcomes, whether bonuses are
            used and how they are structured, the number of active players, and overtime all come from the
            tournament&apos;s scoring rules. QBSheet does not infer rules from the name of a rule set.
          </>
        ),
      },
      {
        question: 'Can rules differ between games?',
        answer: (
          <>
            Scoring rules belong to the game, so a game configured with different rules is scored by those
            rules. When the round breaks, whether a clock is shown and when lineups may change are set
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
            Yes, at any point in the round. The scoresheet recalculates from the correction.{' '}
            <a href={pageUrl(slug, 'scoring')}>What scoring a game involves</a>.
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
        question: 'Can QBSheet run a whole tournament?',
        answer: (
          <>
            Yes. The scoresheet scores one room, and QBSheet Director runs the tournament: teams, schedule,
            rooms, results and stats. <a href={pageUrl(slug, 'director')}>About Director</a>.
          </>
        ),
      },
      {
        question: 'What does Director run on?',
        answer: (
          <>
            One Mac, Windows or Linux computer. Rooms only need a browser. Somebody the director chooses can
            also run rounds from a phone.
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
            Rooms can connect over the venue’s Wi-Fi. If they cannot connect at all, a result can be sent as a
            file, scanned as a code or typed in.
          </>
        ),
      },
      {
        question: 'How do parents and teams follow along?',
        answer: (
          <>
            The director turns on QBSheet Live and shares its link. It shows scores during games, the
            schedule, standings and stats, on a phone or a TV.{' '}
            <a href={pageUrl(slug, 'qblive')}>About QBSheet Live</a>.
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
            Reopening QBSheet restores the game. Each accepted question is written to the device as it is
            scored, so the restored game is current as of the last recorded operation.
          </>
        ),
      },
      {
        question: 'What if the browser cannot store data?',
        answer: (
          <>
            QBSheet reports it. A restricted profile, private browsing, or an exhausted storage quota can all
            prevent durable storage. Scoring continues, and the scoresheet states that local recovery is
            unavailable so the room can move to another device or export as it goes.
          </>
        ),
      },
      {
        question: 'What format are results in?',
        answer: (
          <>
            QBJ, the interchange format for quiz bowl game data, which is not specific to QBSheet. Older{' '}
            <code>.qbg</code> files can be read for compatibility. <a href={qbjDocsUrl}>Read the profile</a>.
          </>
        ),
      },
      {
        question: 'Where is game data sent?',
        answer: (
          <>
            Games are stored on the device that scored them. There are no accounts and no analytics. A
            connected room communicates with the tournament’s own computer. If the local network prevents
            that, a mailbox this project runs passes on encrypted messages it cannot read.{' '}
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
            Nothing. The scoresheet, Director and QBSheet Live are free software under the GNU AGPL, version 3
            or later. There is no paid tier and no per-room charge. <a href={licenseUrl}>Read the license</a>.
          </>
        ),
      },
      {
        question: 'Can we host our own copy?',
        answer: (
          <>
            Yes. The build produces a folder of static files that any web host can serve, with no application
            server behind it. <a href={pageUrl(slug, 'self-host')}>Self-hosting guide</a>.
          </>
        ),
      },
      {
        question: 'How are problems reported?',
        answer: (
          <>
            On the issue tracker. During a tournament the room continues scoring from local state and the
            result remains downloadable, so a report can wait until afterwards.{' '}
            <a href={githubUrl}>The repository</a>.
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
          <p className="about-hero-copy">
            Answers about devices and browsers, formats and scoring, running a tournament, files and storage,
            and licensing.
          </p>
          <ActionLinks slug={slug} />
        </section>

        {groups.map((group) => (
          <QuestionGroup key={group.id} group={group} />
        ))}

        <section className="about-final" aria-labelledby="faq-cta-heading">
          <h2 id="faq-cta-heading">Open QBSheet</h2>
          <p>The guided practice game runs in the browser and does not require a tournament.</p>
          <ActionLinks slug={slug} />
        </section>
      </main>

      <PageFooter slug={slug} />
    </div>
  );
}
