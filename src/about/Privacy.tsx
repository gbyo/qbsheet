/**
 * What QBSheet stores and what it transmits.
 *
 * # A description, not a policy
 *
 * Standalone QBSheet transmits nothing: the whole application is a static site. Only a room that has
 * joined a tournament makes network requests, through `packages/link-client`, which talks to Director on
 * the local network or through the mailbox in `apps/mailbox`. This project runs that mailbox, so what it
 * holds and what it can see are stated here. The page describes behaviour and storage rather than
 * stating a policy. Every sentence can be checked against the source, which is what the last section
 * says.
 *
 * # The transmissions are stated, not only the absences
 *
 * A page listing only what does not happen would be incomplete about the one case where data leaves
 * the device. A connected room sends the game, what kind of device and browser it is, and a random
 * identifier for the device. The recipient is named as well: the tournament's own computer, and the
 * mailbox where one is used.
 *
 * The section on web-server requests is deliberately general. Serving a file means a server receives a
 * request for it, and this page cannot describe the log configuration of a host it does not control —
 * a self-hosted copy is somebody else's infrastructure entirely. Stating that and pointing at
 * self-hosting is the accurate answer.
 *
 * # Nothing here is aspirational
 *
 * The absence of analytics is checkable: no telemetry, tag manager, or third-party script appears in
 * this repository, and the webfont is bundled from `@fontsource` rather than requested from a CDN, so
 * a loaded page issues no third-party request. On-device storage is `GameDatabase` and `GameStore`;
 * the retention windows are `completedGameRetentionMs` and `manualGameRetentionMs`, seven and thirty
 * days.
 */
import { ActionLinks, PageFooter, PageHeader, githubUrl, pageUrl } from './PageChrome';

const slug = 'privacy' as const;

const absences = [
  {
    title: 'No accounts',
    body: 'Scorekeepers do not sign in. There are no user records, email addresses, passwords, or profiles, for scorekeepers or for directors.',
  },
  {
    title: 'No analytics',
    body: 'No tracking, telemetry, tag manager, or third-party scripts. A loaded page makes no request to a third-party service, and the webfont is served with the site.',
  },
  {
    title: 'No private game data',
    body: 'Standalone scoring makes no network requests. Rooms can reach Director through a mailbox this project runs, which passes encrypted messages it cannot read. Live pages are public, and are off until a director turns them on.',
  },
  {
    title: 'No cookies',
    body: 'QBSheet sets no cookies and shows no consent banner. What it stores is kept on the device for the room’s own use.',
  },
];

export default function Privacy() {
  return (
    <div className="about-page">
      <PageHeader slug={slug} />

      <main>
        <section className="about-hero" aria-labelledby="privacy-title">
          <h1 id="privacy-title">Privacy</h1>
          <p className="about-hero-copy">
            QBSheet has no user accounts and no analytics. This page describes what the software stores on a
            device, what a connected room transmits, and what is public when a director turns on QBSheet Live.
          </p>
          <ActionLinks slug={slug} />
        </section>

        <div className="about-band">
          <section className="about-section about-assurances" aria-labelledby="absences-heading">
            <div className="about-section-heading about-reveal">
              <h2 id="absences-heading">Data not collected</h2>
            </div>
            <div className="about-assurance-grid about-reveal">
              {absences.map((absence) => (
                <article key={absence.title}>
                  <h3>{absence.title}</h3>
                  <p>{absence.body}</p>
                </article>
              ))}
            </div>
          </section>
        </div>

        <section className="about-section about-storage" aria-labelledby="storage-heading">
          <div className="about-section-heading about-section-heading-narrow">
            <p className="about-kicker">On the device</p>
            <h2 id="storage-heading">Data stored on the device</h2>
            <p>
              The following is stored in the browser of the device that scored the game and is readable only
              by that browser.
            </p>
          </div>
          <dl className="about-definition-list">
            <div>
              <dt>Games in progress</dt>
              <dd>
                Each accepted question, written as it is scored, so that a reload or a closed tab does not
                lose the round.
              </dd>
            </div>
            <div>
              <dt>Completed games</dt>
              <dd>Retained for seven days. Games entered manually are retained for thirty days.</dd>
            </div>
            <div>
              <dt>Settings</dt>
              <dd>
                The keyboard preference, progress through the guided practice game, and the tournament room
                the device joined.
              </dd>
            </div>
            <div>
              <dt>Removal</dt>
              <dd>
                Clearing the browser&apos;s data for the site removes the local copy from that browser. The
                tournament&apos;s computer keeps what rooms sent to it.
              </dd>
            </div>
          </dl>
        </section>

        <section className="about-section about-connected" aria-labelledby="connected-heading">
          <div className="about-section-heading about-section-heading-narrow">
            <p className="about-kicker">Connected rooms</p>
            <h2 id="connected-heading">Data sent by a connected room</h2>
          </div>
          <div className="about-prose">
            <p>
              A room that has joined a tournament communicates with QBSheet Director on the tournament&apos;s
              own computer. That computer is not run by this project, and this project retains no copy of what
              it receives.
            </p>
            <p>
              The room sends the game: the scoresheet as it is filled in, and the completed result. It also
              sends what kind of device and browser it is, and a random identifier for the device, used to
              tell the devices in a tournament apart. Neither is a user account.
            </p>
            <p>
              A game file sent from a joined room also carries the log of the game, the device&apos;s
              identifier, and a signature that Director checks.
            </p>
            <p>
              A room that joined with a door code connects through a mailbox on the internet, until it can
              reach Director directly. This project runs that mailbox, on Cloudflare. What passes through it
              is encrypted with a key that is only in the door code and in Director, so it cannot be read
              there. The mailbox does see network addresses, and when and how much each side sends. It keeps
              the encrypted schedule for each room, and results Director has not collected yet. They are
              erased when the director turns the mailbox off, or 30 days after Director last used it. A
              director can also use their own copy of the mailbox, in their own Cloudflare account, with this
              project&apos;s kept as a spare.
            </p>
            <p>
              Typing a code at qbsheet.com/join sends the code to this project&apos;s mailbox. The mailbox
              knows which encrypted mailbox each code belongs to, not which tournament or room. It passes the
              request to Director and does not store it. Your name and the kind of device and browser are
              encrypted, and are shown to the director. Codes are given up when the director turns the mailbox
              off, or 30 days after Director last used it. The join page also asks the mailbox whether it is
              running, and so does a room that has lost Director.
            </p>
            <p>
              Joining there without a code asks the mailbox which tournaments are run from the network this
              device is on. For that, the mailbox keeps the staff code of each connected Director beside a
              hash of its network address, until Director disconnects or for 14 hours at most. It does not
              keep the address of the device that asks. The director can turn this off.
            </p>
            <p>
              A device that joins with the staff code gets the names on the staff list, the teams, and which
              of them have arrived. It gets schools&apos; contacts and fees only if the director shares them.
              It keeps this in the browser until someone signs out on it.
            </p>
            <p>
              A director can ask for results by Google Form, email or shared folder, and can write a message
              to scorekeepers. Rooms in that tournament receive the form&apos;s link, the email address, the
              folder link and the message, and keep them on the device. Copying a result or sending a file
              uses the device&apos;s own clipboard, email or sharing. Opening a Google Form with the result
              already in it puts the result in that page&apos;s address, so it goes to Google when the form
              opens and stays in the browser&apos;s history. Director also opens the form&apos;s public page
              to see what questions it has. What is put in a form or a folder is held by the service that runs
              it, and includes player names and the score. QBSheet does not see where it goes.
            </p>
            <p>
              A director can also copy a room&apos;s games into a link. It holds the teams, players and rules,
              so anyone who has the link can see them. They are in the part after the #, which browsers do not
              send to this website. Whatever app the link is sent with has a copy.
            </p>
            <p>
              A director can turn on QBSheet Live, a public page. This project runs the service that holds it,
              on its own server, reached through Cloudflare. The page has the tournament&apos;s name, date and
              place, its teams, rooms, schedule, scores and standings, and what the director announces. It has
              players&apos; names and statistics unless the director turns them off, and turning them off
              deletes them from the page. Anyone with the link can read it. Turning Live off deletes what was
              on the page. A page nobody has updated for 90 days is deleted, or a year if the director marked
              its results as final. The service uses network addresses to limit how many pages one network can
              start, and does not store them. A director can use their own copy of the service, in their own
              Cloudflare account, and then this project holds none of it.
            </p>
            <p>A room that is not connected transmits none of this.</p>
          </div>
        </section>

        <section className="about-section about-hosting-note" aria-labelledby="hosting-heading">
          <div className="about-section-heading about-section-heading-narrow">
            <p className="about-kicker">Hosting</p>
            <h2 id="hosting-heading">Requests to the web server</h2>
          </div>
          <div className="about-prose">
            <p>
              Loading a website causes a request to the server hosting it, and web servers commonly log
              requests. This applies to any deployment of QBSheet. The requests occur when the site loads;
              scoring itself transmits nothing.
            </p>
            <p>
              A self-hosted copy places those logs under your own control, because the site is static files on
              a host you choose. <a href={pageUrl(slug, 'self-host')}>Self-hosting guide</a>.
            </p>
          </div>
        </section>

        <section className="about-section about-verify" aria-labelledby="verify-heading">
          <div className="about-section-heading about-section-heading-narrow">
            <p className="about-kicker">Source</p>
            <h2 id="verify-heading">Verifying this page</h2>
          </div>
          <div className="about-prose">
            <p>
              QBSheet is open source. Each statement above describes code that can be read: what is stored,
              what is transmitted, and the few modules that make network requests at all.{' '}
              <a href={githubUrl}>Read the source</a>.
            </p>
            <p>Report anything on this page that the code does not support.</p>
          </div>
        </section>

        <section className="about-final" aria-labelledby="privacy-cta-heading">
          <h2 id="privacy-cta-heading">Other questions</h2>
          <p>
            Devices, formats, files, and licensing are covered in the <a href={pageUrl(slug, 'faq')}>FAQ</a>.
          </p>
          <ActionLinks slug={slug} />
        </section>
      </main>

      <PageFooter slug={slug} />
    </div>
  );
}
