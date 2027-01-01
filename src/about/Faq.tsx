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
  questions: IQuestion[];
}

const groups: IGroup[] = [
  {
    id: 'devices',
    heading: 'Devices and browsers',
    questions: [
      {
        question: 'What has to be installed?',
        answer: (
          <>
            Only Director, on the computer running the tournament. Scorer and Live run in a browser. Scorer
            can also be installed as a web app.
          </>
        ),
      },
      {
        question: 'Does it work on Chromebooks, iPads, and phones?',
        answer: <>Yes. Phones scroll between teams; a tablet or laptop shows both.</>,
      },
      {
        question: 'Which browsers are supported?',
        answer: (
          <>
            Current Chrome, Edge, Safari and Firefox. Scorer’s device check covers storage, downloads and
            offline use.
          </>
        ),
      },
      {
        question: 'Do rooms have to stay online?',
        answer: <>No. Once a game is open it scores offline and syncs on reconnect.</>,
      },
    ],
  },
  {
    id: 'formats',
    heading: 'Formats and scoring',
    questions: [
      {
        question: 'Does it support our format?',
        answer: (
          <>
            Powers, negs, bonuses, bouncebacks, lightning, overtime, timed rounds and lineup size are all
            configurable. Relay rounds, three-team games and individual events aren’t supported.
          </>
        ),
      },
      {
        question: 'Can rules differ between games?',
        answer: (
          <>
            Yes. Scoring rules are set per game. Breaks, the clock and substitution rules are separate
            settings.
          </>
        ),
      },
      {
        question: 'How are protests recorded?',
        answer: (
          <>
            The room flags the question and keeps scoring. Director shows who protested, the question and the
            reason.
          </>
        ),
      },
    ],
  },
  {
    id: 'tournaments',
    heading: 'Running a tournament',
    questions: [
      {
        question: 'What does Director run on?',
        answer: (
          <>
            Mac, Windows or Linux. Rooms only need a browser.{' '}
            <a href={pageUrl(slug, 'director')}>About Director</a>.
          </>
        ),
      },
      {
        question: 'Can it use our YellowFruit or SQBS file?',
        answer: (
          <>
            Yes. Teams import from YellowFruit, SQBS and QBJ files, or paste a list, and a YellowFruit
            tournament can be picked up mid-event. Exports to YellowFruit, SQBS, QBJ and HTML.
          </>
        ),
      },
      {
        question: 'What if the venue has no internet?',
        answer: (
          <>
            Run rooms over local Wi-Fi. With no network at all, results transfer by file, QR code or manual
            entry.
          </>
        ),
      },
    ],
  },
  {
    id: 'data',
    heading: 'Files and storage',
    questions: [
      {
        question: 'What happens if the tab is closed during a game?',
        answer: <>Reopen Scorer and it resumes. Every question is saved on the device.</>,
      },
      {
        question: 'What if the browser can’t store data?',
        answer: (
          <>
            Scorer warns you. Restricted profiles, private browsing and full disks can all block storage.
            Scoring still works, but closing the tab loses the game, so switch devices or save a copy as you
            go.
          </>
        ),
      },
      {
        question: 'What format are results in?',
        answer: (
          <>
            QBJ. Older <code>.qbg</code> files still open. <a href={qbjDocsUrl}>QBJ documentation</a>.
          </>
        ),
      },
      {
        question: 'Where is game data sent?',
        answer: (
          <>
            To the tournament’s computer, directly or through an encrypted mailbox this project runs and can’t
            read. Standalone games stay on the device. If Live is on, scores are public.{' '}
            <a href={pageUrl(slug, 'privacy')}>What is stored and transmitted</a>.
          </>
        ),
      },
    ],
  },
  {
    id: 'project',
    heading: 'Licensing and support',
    questions: [
      {
        question: 'What does QBSheet cost?',
        answer: (
          <>
            Nothing. It’s AGPL-3.0-or-later, with no paid tier. <a href={licenseUrl}>License</a>.
          </>
        ),
      },
      {
        question: 'Can we host our own copy?',
        answer: (
          <>
            Yes. Scorer is a static site. <a href={pageUrl(slug, 'self-host')}>Self-hosting guide</a>.
          </>
        ),
      },
      {
        question: 'Where do I report a bug?',
        answer: (
          <>
            <a href={githubUrl}>Open an issue on GitHub</a>.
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
          <p>There’s a practice game on the first screen.</p>
          <ActionLinks slug={slug} />
        </section>
      </main>

      <PageFooter slug={slug} />
    </div>
  );
}
